// Read a dashboard project's repo from GitHub: metadata, the default branch head, and its files.
// Owner: web-dashboard. Read-only: nothing here writes to GitHub.
//
// openProjectRepo() is the one way in. Before the installation token touches a repo it checks,
// with the owner's own token, that they can still open it (lib/dashboard/access.ts), and it
// decides "private or public" from GitHub's answer right now, never from the stored flag, before
// anything is downloaded. The repo is followed by its numeric id: a renamed repo is fine, a
// different repo under the old name is refused.
import "server-only";
import type { VirtualFile } from "@breakdate/core";
import { eq } from "drizzle-orm";
import { canUsePrivateRepo, canWatchProject } from "@/lib/billing/limits";
import { getDb } from "@/lib/db";
import { projects, type Project } from "@/lib/db/schema";
import { createGitHubClient, encodePath, repoPath, GitHubApiError, type GitHubClient } from "@/lib/github/client";
import { getInstallationToken } from "@/lib/github/installation";
import { getPublicReadToken } from "@/lib/github/public-token";
import type { GhRef, GhRepo } from "@/lib/github/types";
import { DEFAULT_EXTRACT_LIMITS, extractRepoArchive, RepoArchiveError } from "@/lib/repo-files";
import { verifyProjectAccess, type AccessDeps } from "./access";

export interface RepoDeps extends AccessDeps {
  /** Installation token source. Default: the GitHub App (lib/github/installation.ts). */
  installationToken?: (installationId: number) => Promise<string>;
  fetch?: typeof fetch;
  /** The current time, for plan checks. Default: now. */
  now?: () => Date;
}

export type RepoAccessCode = "no-app-access" | "github" | "too-large" | "access-lost" | "signin-again" | "plan-private" | "plan-limit" | "repo-replaced";

export class RepoAccessError extends Error {
  constructor(
    public readonly code: RepoAccessCode,
    message: string,
  ) {
    super(message);
    this.name = "RepoAccessError";
  }
}

/** A client for this project: the installation token, or no token for a public repo without the app. */
export async function clientForProject(project: Pick<Project, "installationId" | "private">, deps: RepoDeps = {}): Promise<GitHubClient> {
  if (project.installationId) {
    const token = await (deps.installationToken ?? getInstallationToken)(project.installationId);
    return createGitHubClient(token, { fetch: deps.fetch });
  }
  if (project.private) throw new RepoAccessError("no-app-access", "A private repo needs the GitHub App.");
  const publicToken = await getPublicReadToken();
  return createGitHubClient(publicToken ?? null, { fetch: deps.fetch });
}

export interface RepoHead {
  repoId: number;
  fullName: string;
  private: boolean;
  defaultBranch: string;
  headSha: string;
}

/** The repo's current name, visibility, default branch and the commit at its head. */
export async function getRepoHead(client: GitHubClient, fullName: string): Promise<RepoHead> {
  const repo = await client.request<GhRepo>("GET", repoPath(fullName));
  const branch = repo.default_branch;
  if (typeof repo.id !== "number" || typeof repo.full_name !== "string" || typeof branch !== "string" || !branch) {
    throw new RepoAccessError("github", "GitHub sent an unexpected repo response.");
  }
  const ref = await client.request<GhRef>("GET", `${repoPath(repo.full_name)}/git/ref/heads/${encodePath(branch)}`);
  const sha = ref?.object?.sha;
  if (typeof sha !== "string" || !/^[0-9a-f]{40}$/.test(sha)) throw new RepoAccessError("github", "GitHub sent an unexpected ref response.");
  return { repoId: repo.id, fullName: repo.full_name, private: Boolean(repo.private), defaultBranch: branch, headSha: sha };
}

export interface RepoSnapshot {
  files: VirtualFile[];
  totalFiles: number;
  commitSha: string;
}

/** Download the tarball for one commit and unpack its text files in memory. */
export async function downloadRepo(client: GitHubClient, fullName: string, sha: string): Promise<RepoSnapshot> {
  const res = await client.download(`${repoPath(fullName)}/tarball/${encodeURIComponent(sha)}`);
  const declared = Number(res.headers.get("content-length") ?? "0");
  if (declared > DEFAULT_EXTRACT_LIMITS.maxCompressedBytes) {
    await res.body?.cancel().catch(() => {});
    throw new RepoAccessError("too-large", "The repo archive is too large.");
  }
  if (!res.body) throw new RepoAccessError("github", "GitHub sent an empty archive.");
  try {
    const out = await extractRepoArchive(res.body);
    return { files: out.files, totalFiles: out.totalFiles, commitSha: out.commitSha ?? sha };
  } catch (err) {
    if (err instanceof RepoArchiveError) {
      if (err.code === "bad-archive") throw new RepoAccessError("github", "GitHub sent an archive Breakdate could not read.");
      throw new RepoAccessError("too-large", err.message);
    }
    throw err;
  }
}

export interface OpenedRepo {
  client: GitHubClient;
  head: RepoHead;
  /** "installation": the app's token, after the owner's access check. "public": no app, public repo only. */
  via: "installation" | "public";
}

const REPO_MESSAGES: Record<RepoAccessCode, string> = {
  "too-large": "This repo is larger than Breakdate can scan (50 MB compressed, 200 MB unpacked or 20,000 files).",
  "no-app-access": "Breakdate's GitHub App cannot reach this repo. Add it to the installation again.",
  github: "GitHub did not answer as expected. Try again later.",
  "access-lost":
    "GitHub no longer lists this repo for your account, so Breakdate paused it: no scans and no fix pull requests. If you should still have access, refresh your GitHub access, then scan again.",
  "signin-again": "GitHub needs you to sign in again before Breakdate can check that you can still open this repo. Scans are paused until then.",
  "plan-private": "Private repos need the Care or Agency plan, or an active Fix-now pass for this repo. Scans of this repo are paused.",
  "plan-limit": "Your plan watches fewer projects than you have, so checks of this one are paused. Remove another project or upgrade.",
  "repo-replaced": "The repo now at this name is not the one you added. Remove this project and add the repo again.",
};

/** Private repos need Care, Agency or a Fix-now pass for that repo. Stores the live visibility. */
async function requirePlanIfPrivate(project: Pick<Project, "id" | "userId" | "private">, live: { private: boolean; fullName: string }, now: Date): Promise<void> {
  if (live.private !== project.private) {
    await getDb().update(projects).set({ private: live.private }).where(eq(projects.id, project.id));
  }
  if (live.private && !(await canUsePrivateRepo(project.userId, live.fullName, now))) {
    throw new RepoAccessError("plan-private", REPO_MESSAGES["plan-private"]);
  }
}

/**
 * A project over the plan's project limit (a cancelled or downgraded plan) is paused: no scans, no
 * fix pull requests. Checked after the private-repo check, which stores the live visibility first.
 */
async function requireWatch(project: Pick<Project, "id" | "userId">, now: Date): Promise<void> {
  const watch = await canWatchProject(project.userId, project.id, now);
  if (!watch.ok) throw new RepoAccessError("plan-limit", watch.reason ?? REPO_MESSAGES["plan-limit"]);
}

function sameRepoId(project: Pick<Project, "repoId">, head: RepoHead): void {
  if (project.repoId !== null && head.repoId !== project.repoId) throw new RepoAccessError("repo-replaced", REPO_MESSAGES["repo-replaced"]);
}

/**
 * Open the project's repo for reading: access check, live plan check, then the head commit.
 * `needApp`: the caller writes (fix pull requests) or shows a diff, so only the installation path
 * will do. Without it, a public repo whose owner lost access through the app is still scanned
 * through GitHub's public API, since anyone can read it there.
 * Throws RepoAccessError (or GitHubApiError) with a code describeRepoError() turns into a message.
 */
export async function openProjectRepo(
  project: Pick<Project, "id" | "userId" | "installationId" | "repoId" | "repoFullName" | "private">,
  deps: RepoDeps = {},
  opts: { needApp?: boolean } = {},
): Promise<OpenedRepo> {
  const now = (deps.now ?? (() => new Date()))();
  if (project.installationId) {
    const access = await verifyProjectAccess(project, deps);
    if (access.ok) {
      // GitHub's answer from the user's list, before the installation token is used at all.
      await requirePlanIfPrivate(project, access.repo, now);
      const client = await clientForProject(project, deps);
      const head = await getRepoHead(client, access.repo.fullName);
      sameRepoId(project, head);
      await requirePlanIfPrivate({ ...project, private: access.repo.private }, head, now);
      await requireWatch(project, now);
      return { client, head, via: "installation" };
    }
    if (opts.needApp || project.private) {
      const code = access.status === "signin-again" ? "signin-again" : "access-lost";
      throw new RepoAccessError(code, REPO_MESSAGES[code]);
    }
    // A public repo: fall through to the public API, which needs no access of the person.
  } else if (opts.needApp || project.private) {
    throw new RepoAccessError("no-app-access", REPO_MESSAGES["no-app-access"]);
  }
  const client = await clientForProject({ installationId: null, private: false }, deps);
  const head = await getRepoHead(client, project.repoFullName);
  sameRepoId(project, head);
  if (head.private) {
    // Only public repos are read without the app, whatever token the server has for public reads.
    await getDb().update(projects).set({ private: true }).where(eq(projects.id, project.id));
    throw new RepoAccessError("no-app-access", REPO_MESSAGES["no-app-access"]);
  }
  await requireWatch(project, now);
  return { client, head, via: "public" };
}

/** Map any error from the steps above to a short code and a message that is safe to show. */
export function describeRepoError(err: unknown): { code: RepoAccessCode | "app-not-configured"; message: string } {
  if (err instanceof RepoAccessError) {
    // The plan-limit reason names the plan and its limit (lib/billing/limits.ts), so it is shown as is.
    return { code: err.code, message: err.code === "plan-limit" ? err.message : (REPO_MESSAGES[err.code] ?? err.message) };
  }
  if (err instanceof GitHubApiError) {
    if (err.status === 401 || err.status === 403 || err.status === 404) return { code: "no-app-access", message: REPO_MESSAGES["no-app-access"] };
    return { code: "github", message: REPO_MESSAGES.github };
  }
  if (err instanceof Error && err.name === "EnvError") {
    return { code: "app-not-configured", message: "The Breakdate GitHub App is not set up on this server." };
  }
  return { code: "github", message: "The scan stopped with an unexpected error. Try again later." };
}
