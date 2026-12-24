// Tests only: a fake api.github.com behind a fetch function, for the dashboard. Owner: web-dashboard.
// Imported by *.test.ts files in this area; nothing in the app imports it.
// It records every call (method, path, body, token) so tests can check the order of Git Data API
// calls and that nothing ever targets the default branch.
import { githubTarball } from "@/test/helpers/tar";

export const HEAD_SHA = "1111111111111111111111111111111111111111";
export const NEW_COMMIT_SHA = "2222222222222222222222222222222222222222";

export interface FakeRepo {
  id: number;
  fullName: string;
  private?: boolean;
  defaultBranch?: string;
  headSha?: string;
  files: Record<string, string>;
  /** Git modes by path. Default "100644". Use "120000" for a symlink. */
  modes?: Record<string, string>;
  /** Branches that already exist (a POST /git/refs for them answers 422). */
  branches?: string[];
  archived?: boolean;
}

export interface FakeInstallation {
  id: number;
  login: string;
  type?: "User" | "Organization";
  /** Repo ids the user token can see in this installation. */
  repoIds: number[];
}

export interface FakeCall {
  method: string;
  path: string;
  body?: Record<string, unknown>;
  token: string | null;
}

export interface FakeOptions {
  repos?: FakeRepo[];
  /**
   * The installations GET /user/installations lists for the user token, and the repos the user
   * token can see in each. Left out: GET /user/installations lists none, and the user token sees
   * every repo in any installation id (for tests that are not about access).
   */
  installations?: FakeInstallation[];
  /** The token GET /user/... calls must carry. */
  userToken?: string;
  /** Answer every POST /pulls with this status. */
  pullsStatus?: number;
  /** Answer GET /user/installations with this status. */
  installationsStatus?: number;
}

function toBody(bytes: Uint8Array): ArrayBuffer {
  return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
}

export function fakeGitHub(opts: FakeOptions = {}) {
  const repos = opts.repos ?? [];
  const installs = opts.installations ?? [];
  const calls: FakeCall[] = [];
  const byName = new Map(repos.map((r) => [r.fullName.toLowerCase(), r]));
  const trees = new Map<string, { repo: FakeRepo; dir: string }>();
  let blobN = 0;
  let pullN = 41;

  const json = (data: unknown, status = 200) => Response.json(data, { status });
  const notFound = () => json({ message: "Not Found" }, 404);

  function treeSha(repo: FakeRepo, dir: string): string {
    const sha = `tree-${repo.id}-${dir === "" ? "root" : dir.replace(/[^a-z0-9]/gi, "_")}`;
    trees.set(sha, { repo, dir });
    return sha;
  }

  function treeEntries(repo: FakeRepo, dir: string) {
    const prefix = dir ? `${dir}/` : "";
    const seen = new Map<string, { path: string; mode: string; type: string; sha: string }>();
    for (const path of Object.keys(repo.files)) {
      if (!path.startsWith(prefix)) continue;
      const rest = path.slice(prefix.length);
      const [name, ...more] = rest.split("/");
      if (!name || seen.has(name)) continue;
      if (more.length) seen.set(name, { path: name, mode: "040000", type: "tree", sha: treeSha(repo, prefix + name) });
      else seen.set(name, { path: name, mode: repo.modes?.[path] ?? "100644", type: "blob", sha: `blob-${path}` });
    }
    return [...seen.values()];
  }

  const fetch = async (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
    const url = new URL(String(input instanceof Request ? input.url : input));
    const method = (init?.method ?? "GET").toUpperCase();
    const headers = (init?.headers ?? {}) as Record<string, string>;
    const auth = headers.Authorization ?? headers.authorization ?? null;
    const token = auth?.startsWith("Bearer ") ? auth.slice(7) : null;
    const body = typeof init?.body === "string" ? (JSON.parse(init.body) as Record<string, unknown>) : undefined;
    const path = decodeURIComponent(url.pathname);
    calls.push({ method, path: url.pathname + url.search, body, token });
    if (url.origin !== "https://api.github.com") return new Response("unexpected host", { status: 599 });

    // User-token endpoints.
    if (path === "/user/installations" && method === "GET") {
      if (opts.installationsStatus) return json({ message: "nope" }, opts.installationsStatus);
      if (!token || token !== (opts.userToken ?? "ghu_user")) return json({ message: "Bad credentials" }, 401);
      return json({
        total_count: installs.length,
        installations: installs.map((i) => ({ id: i.id, account: { login: i.login, id: i.id * 10, type: i.type ?? "User" }, suspended_at: null })),
      });
    }
    const userRepos = /^\/user\/installations\/(\d+)\/repositories$/.exec(path);
    if (userRepos && method === "GET") {
      if (!token || token !== (opts.userToken ?? "ghu_user")) return json({ message: "Bad credentials" }, 401);
      const inst = opts.installations ? installs.find((i) => i.id === Number(userRepos[1])) : { repoIds: repos.map((r) => r.id) };
      if (!inst) return notFound();
      const list = repos.filter((r) => inst.repoIds.includes(r.id));
      return json({
        total_count: list.length,
        repositories: list.map((r) => ({ id: r.id, full_name: r.fullName, private: Boolean(r.private), default_branch: r.defaultBranch ?? "main", archived: Boolean(r.archived) })),
      });
    }

    const m = /^\/repos\/([^/]+)\/([^/]+)(\/.*)?$/.exec(path);
    if (!m) return json({ message: "unexpected path" }, 599);
    const repo = byName.get(`${m[1]}/${m[2]}`.toLowerCase());
    if (!repo || (repo.private && !token)) return notFound();
    const rest = m[3] ?? "";
    const branch = repo.defaultBranch ?? "main";
    const head = repo.headSha ?? HEAD_SHA;

    if (rest === "" && method === "GET") {
      return json({ id: repo.id, full_name: repo.fullName, private: Boolean(repo.private), default_branch: branch });
    }
    if (rest === `/git/ref/heads/${branch}` && method === "GET") return json({ ref: `refs/heads/${branch}`, object: { sha: head, type: "commit" } });
    if (rest === `/tarball/${head}` && method === "GET") {
      const top = `${repo.fullName.replace("/", "-")}-${head.slice(0, 7)}`;
      return new Response(toBody(githubTarball(repo.files, { top, sha: head })), { headers: { "content-type": "application/x-gzip" } });
    }
    if (rest === `/git/commits/${head}` && method === "GET") return json({ sha: head, tree: { sha: treeSha(repo, "") } });
    const tree = /^\/git\/trees\/(.+)$/.exec(rest);
    if (tree && method === "GET") {
      const t = trees.get(tree[1]!);
      if (!t || t.repo !== repo) return notFound();
      return json({ sha: tree[1], tree: treeEntries(repo, t.dir), truncated: false });
    }
    if (rest === "/git/blobs" && method === "POST") return json({ sha: `newblob-${++blobN}` }, 201);
    if (rest === "/git/trees" && method === "POST") return json({ sha: "newtree-1" }, 201);
    if (rest === "/git/commits" && method === "POST") return json({ sha: NEW_COMMIT_SHA }, 201);
    if (rest === "/git/refs" && method === "POST") {
      const ref = String(body?.ref ?? "");
      const name = ref.replace(/^refs\/heads\//, "");
      if (name === branch || (repo.branches ?? []).includes(name)) return json({ message: "Reference already exists" }, 422);
      repo.branches = [...(repo.branches ?? []), name];
      return json({ ref, object: { sha: body?.sha } }, 201);
    }
    if (rest === "/pulls" && method === "POST") {
      if (opts.pullsStatus) return json({ message: "Resource not accessible by integration" }, opts.pullsStatus);
      const number = ++pullN;
      return json({ number, html_url: `https://github.com/${repo.fullName}/pull/${number}` }, 201);
    }
    return json({ message: "unexpected call" }, 599);
  };

  return {
    fetch,
    calls,
    /** "METHOD /path" for every call, in order, without query strings. */
    log: () => calls.map((c) => `${c.method} ${c.path.split("?")[0]}`),
    writes: () => calls.filter((c) => c.method !== "GET"),
  };
}
