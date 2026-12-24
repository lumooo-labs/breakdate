// Create a new branch with changed files through the Git Data API, then open a pull request.
// Owner: web-dashboard.
//
// Safety rules, enforced here and covered by tests:
// - Only new refs are created (POST /git/refs). No ref is ever updated (no PATCH), so an existing
//   branch, and above all the default branch, is never moved.
// - The branch name must start with "breakdate/" and must differ from the base branch.
// - Only regular files (mode 100644 or 100755) are changed, and their mode is kept. Links and
//   submodules are refused.
import { GitHubApiError, repoPath, type GitHubClient } from "./client";
import type { GhCommit, GhPull, GhTree, GhTreeEntry } from "./types";

export class GitDataError extends Error {
  constructor(
    public readonly code: "unsafe-branch" | "unsupported-file" | "branch-taken" | "github",
    message: string,
  ) {
    super(message);
    this.name = "GitDataError";
  }
}

export interface ChangedFile {
  path: string;
  /** New full content, as text. Written back as UTF-8 bytes. */
  content: string;
}

export interface FixBranchInput {
  repoFullName: string;
  baseBranch: string;
  baseSha: string;
  /** Wanted branch name, e.g. "breakdate/fix-2026-12-22". "-2", "-3" ... are tried if it exists. */
  branch: string;
  files: ChangedFile[];
  commitMessage: string;
  title: string;
  body: string;
}

export interface FixBranchResult {
  branch: string;
  commitSha: string;
  number: number;
  url: string;
}

const REGULAR_MODES = new Set(["100644", "100755"]);
const MAX_BRANCH_TRIES = 9;

/** A branch name Breakdate may create: "breakdate/..." with safe characters only. */
export function isSafeFixBranch(branch: string, baseBranch: string): boolean {
  return (
    /^breakdate\/[a-z0-9][a-z0-9._-]{0,80}$/.test(branch) &&
    !branch.includes("..") &&
    !branch.endsWith(".lock") &&
    branch !== baseBranch &&
    `refs/heads/${branch}` !== baseBranch
  );
}

/** Mode of each path in the tree, by walking only the folders on those paths. */
export async function fileModes(client: GitHubClient, repo: string, rootTree: string, paths: string[]): Promise<Map<string, string>> {
  const trees = new Map<string, Promise<GhTree>>();
  const getTree = (sha: string) => {
    let t = trees.get(sha);
    if (!t) {
      t = client.request<GhTree>("GET", `${repoPath(repo)}/git/trees/${encodeURIComponent(sha)}`);
      trees.set(sha, t);
    }
    return t;
  };
  const out = new Map<string, string>();
  for (const path of paths) {
    const parts = path.split("/");
    let treeSha = rootTree;
    let entry: GhTreeEntry | undefined;
    for (let i = 0; i < parts.length; i++) {
      const tree = await getTree(treeSha);
      entry = tree.tree.find((e) => e.path === parts[i]);
      if (!entry) throw new GitDataError("unsupported-file", `Not found in the tree: ${path}`);
      if (i < parts.length - 1) {
        if (entry.type !== "tree") throw new GitDataError("unsupported-file", `Not a folder: ${parts.slice(0, i + 1).join("/")}`);
        treeSha = entry.sha;
      }
    }
    if (!entry || entry.type !== "blob" || !REGULAR_MODES.has(entry.mode)) {
      throw new GitDataError("unsupported-file", `Not a regular file: ${path}`);
    }
    out.set(path, entry.mode);
  }
  return out;
}

/**
 * Blobs, tree, commit, a new branch ref and a pull request, in that order.
 * The commit's only parent is baseSha, and the pull request targets baseBranch.
 */
export async function createFixPullRequest(client: GitHubClient, input: FixBranchInput): Promise<FixBranchResult> {
  const repo = repoPath(input.repoFullName);
  if (input.files.length === 0) throw new GitDataError("github", "No files to change.");
  if (!/^[0-9a-f]{40}$/.test(input.baseSha)) throw new GitDataError("github", "Bad base commit.");
  if (!isSafeFixBranch(input.branch, input.baseBranch)) throw new GitDataError("unsafe-branch", "Refusing an unsafe branch name.");

  const base = await client.request<GhCommit>("GET", `${repo}/git/commits/${input.baseSha}`);
  const rootTree = base?.tree?.sha;
  if (typeof rootTree !== "string") throw new GitDataError("github", "GitHub sent an unexpected commit.");
  const modes = await fileModes(client, input.repoFullName, rootTree, input.files.map((f) => f.path));

  const entries: { path: string; mode: string; type: "blob"; sha: string }[] = [];
  for (const file of input.files) {
    const blob = await client.request<{ sha: string }>("POST", `${repo}/git/blobs`, {
      content: Buffer.from(file.content, "utf8").toString("base64"),
      encoding: "base64",
    });
    entries.push({ path: file.path, mode: modes.get(file.path)!, type: "blob", sha: blob.sha });
  }
  const tree = await client.request<{ sha: string }>("POST", `${repo}/git/trees`, { base_tree: rootTree, tree: entries });
  const commit = await client.request<{ sha: string }>("POST", `${repo}/git/commits`, {
    message: input.commitMessage,
    tree: tree.sha,
    parents: [input.baseSha],
  });

  let branch = "";
  for (let n = 1; n <= MAX_BRANCH_TRIES && !branch; n++) {
    const candidate = n === 1 ? input.branch : `${input.branch}-${n}`;
    if (!isSafeFixBranch(candidate, input.baseBranch)) throw new GitDataError("unsafe-branch", "Refusing an unsafe branch name.");
    try {
      await client.request("POST", `${repo}/git/refs`, { ref: `refs/heads/${candidate}`, sha: commit.sha });
      branch = candidate;
    } catch (err) {
      // 422 "Reference already exists": try the next name. Anything else stops.
      if (!(err instanceof GitHubApiError && err.status === 422)) throw err;
    }
  }
  if (!branch) throw new GitDataError("branch-taken", "Every fix branch name for today is taken.");

  const pull = await client.request<GhPull>("POST", `${repo}/pulls`, {
    title: input.title,
    head: branch,
    base: input.baseBranch,
    body: input.body,
  });
  if (typeof pull?.number !== "number" || typeof pull.html_url !== "string") throw new GitDataError("github", "GitHub sent an unexpected pull request.");
  return { branch, commitSha: commit.sha, number: pull.number, url: pull.html_url };
}
