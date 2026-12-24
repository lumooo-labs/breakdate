// A small GitHub REST client on fetch. Owner: web-dashboard.
//
// Why not Octokit for every call: the dashboard makes few, simple calls, tests mock `fetch` directly,
// and the tarball download must stream into lib/repo-files.ts with its own size limits.
// Installation tokens still come from @octokit/app (lib/github/installation.ts).
//
// Errors never include the token. GitHubApiError carries the status, the path and GitHub's short
// message (trimmed), which is safe to log but not shown to users as is.
import { USER_AGENT } from "@/lib/auth/oauth";

export const GITHUB_API = "https://api.github.com";
export const API_VERSION = "2022-11-28";

export class GitHubApiError extends Error {
  constructor(
    public readonly status: number,
    public readonly method: string,
    public readonly path: string,
    public readonly githubMessage?: string,
  ) {
    super(`GitHub ${method} ${path} answered ${status}${githubMessage ? `: ${githubMessage}` : ""}`);
    this.name = "GitHubApiError";
  }
}

export interface GitHubClientOptions {
  /** Defaults to the global fetch at call time (tests stub it with vi.stubGlobal). */
  fetch?: typeof fetch;
  baseUrl?: string;
}

export interface GitHubClient {
  /** JSON request. Throws GitHubApiError on a non-2xx answer. */
  request<T>(method: "GET" | "POST" | "PATCH" | "DELETE", path: string, body?: unknown): Promise<T>;
  /** Raw GET that follows redirects (tarballs). Throws GitHubApiError on a non-2xx answer. */
  download(path: string): Promise<Response>;
}

const OWNER_REPO = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})\/[A-Za-z0-9._-]{1,100}$/;

/** True for "owner/name" as GitHub allows it. */
export function isRepoFullName(value: string): boolean {
  return OWNER_REPO.test(value) && !value.endsWith("/.") && !value.endsWith("/..");
}

/** "/repos/owner/name" with each part encoded. Throws on anything that is not owner/name. */
export function repoPath(fullName: string): string {
  if (!isRepoFullName(fullName)) throw new Error("Not a GitHub owner/name.");
  const [owner, name] = fullName.split("/") as [string, string];
  return `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(name)}`;
}

/** Encode a git ref or file path segment by segment, keeping the slashes. */
export function encodePath(value: string): string {
  return value.split("/").map(encodeURIComponent).join("/");
}

async function githubMessage(res: Response): Promise<string | undefined> {
  try {
    const data = (await res.json()) as { message?: unknown };
    return typeof data.message === "string" ? data.message.replace(/[^\w .,:'()/-]/g, "").slice(0, 160) : undefined;
  } catch {
    return undefined;
  }
}

export function createGitHubClient(token: string | null, opts: GitHubClientOptions = {}): GitHubClient {
  const base = opts.baseUrl ?? GITHUB_API;
  const headers = (extra: Record<string, string> = {}): Record<string, string> => ({
    Accept: "application/vnd.github+json",
    "X-GitHub-Api-Version": API_VERSION,
    "User-Agent": USER_AGENT,
    ...(token ? { Authorization: `Bearer ${token}` } : {}),
    ...extra,
  });
  const doFetch = (url: string, init: RequestInit) => (opts.fetch ?? globalThis.fetch)(url, { cache: "no-store", ...init });

  return {
    async request<T>(method: "GET" | "POST" | "PATCH" | "DELETE", path: string, body?: unknown): Promise<T> {
      const res = await doFetch(base + path, {
        method,
        headers: headers(body === undefined ? {} : { "Content-Type": "application/json" }),
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      });
      if (!res.ok) throw new GitHubApiError(res.status, method, path, await githubMessage(res));
      if (res.status === 204) return undefined as T;
      return (await res.json()) as T;
    },
    async download(path: string): Promise<Response> {
      const res = await doFetch(base + path, { method: "GET", headers: headers(), redirect: "follow" });
      if (!res.ok) throw new GitHubApiError(res.status, "GET", path, await githubMessage(res));
      return res;
    },
  };
}

/**
 * GET every page of a list endpoint that wraps its items in `key` (e.g. "installations").
 * Stops after maxPages pages of 100.
 */
export async function getAllPages<T>(client: GitHubClient, path: string, key: string, maxPages = 10): Promise<T[]> {
  const out: T[] = [];
  const sep = path.includes("?") ? "&" : "?";
  for (let page = 1; page <= maxPages; page++) {
    const data = await client.request<Record<string, unknown>>("GET", `${path}${sep}per_page=100&page=${page}`);
    const items = Array.isArray(data[key]) ? (data[key] as T[]) : [];
    out.push(...items);
    const total = typeof data.total_count === "number" ? data.total_count : undefined;
    if (items.length < 100 || (total !== undefined && out.length >= total)) break;
  }
  return out;
}
