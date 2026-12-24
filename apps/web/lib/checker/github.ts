// GitHub access for the public checker. Owner: web-checker.
//
// - Repo lookups go to https://api.github.com only (with the token from lib/github/public-token.ts, else unauthenticated).
// - Code comes from https://codeload.github.com/OWNER/REPO/tar.gz/SHA only. That request never carries
//   a token, so a private repo can never be downloaded even if the token could read it.
// - Redirects are followed by hand and only on the same host. Anything else is refused.
// - Every request has a timeout. The tarball stream is cut off at 50 MB (lib/repo-files.ts reads it
//   chunk by chunk and cancels the stream past the limit). Unpacking stops at 150 MB, and a repo with
//   more than 64 MB of text is "too large" for the web (CHECK_LIMITS).
import "server-only";
import { DEFAULT_EXTRACT_LIMITS, extractRepoArchive, RepoArchiveError, type ExtractResult } from "@/lib/repo-files";
import { CHECK_LIMITS, USER_AGENT } from "./config";
import { isValidName, isValidOwner, parseRepoInput, type RepoRef } from "./repo-name";

export type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;

export type CheckFailureReason = "invalid" | "not-found" | "private" | "too-large" | "rate-limited" | "error";

export interface CheckFailure {
  ok: false;
  reason: CheckFailureReason;
  /** Plain English, safe to show. Never contains a token or a stack trace. */
  message: string;
  /** Set for "rate-limited": when to try again. */
  retryAfterSeconds?: number;
}

export interface ResolvedRepo {
  ok: true;
  /** As GitHub spells it now (follows renames). */
  ref: RepoRef;
  defaultBranch: string;
  /** 40-character commit SHA of the default branch. */
  sha: string;
}

export interface DownloadedRepo {
  ok: true;
  archive: ExtractResult;
}

export const GITHUB_API_ORIGIN = "https://api.github.com";
export const CODELOAD_ORIGIN = "https://codeload.github.com";
export const SHA_PATTERN = /^[0-9a-f]{40}$/;

const fail = (reason: CheckFailureReason, message: string, retryAfterSeconds?: number): CheckFailure => ({
  ok: false,
  reason,
  message,
  ...(retryAfterSeconds !== undefined ? { retryAfterSeconds } : {}),
});

const LOCAL = "Run npx breakdate check in your project instead. It works offline.";

/** "in 45 seconds", "in 1 minute", "in 12 minutes", "in 2 hours". */
export function waitText(seconds: number): string {
  const s = Math.max(1, Math.ceil(seconds));
  if (s < 60) return s === 1 ? "in 1 second" : `in ${s} seconds`;
  const m = Math.ceil(s / 60);
  if (m < 60) return m === 1 ? "in 1 minute" : `in ${m} minutes`;
  const h = Math.ceil(m / 60);
  return h === 1 ? "in 1 hour" : `in ${h} hours`;
}

/** The only URL code is ever downloaded from. Throws if any part is not valid. */
export function codeloadUrl(owner: string, name: string, sha: string): string {
  if (!isValidOwner(owner) || !isValidName(name) || !SHA_PATTERN.test(sha)) {
    throw new Error("codeloadUrl: invalid owner, name or commit SHA.");
  }
  return `${CODELOAD_ORIGIN}/${owner}/${name}/tar.gz/${sha}`;
}

function withTimeout(ms: number, outer?: AbortSignal): AbortSignal {
  const t = AbortSignal.timeout(ms);
  return outer ? AbortSignal.any([t, outer]) : t;
}

function isAbort(err: unknown): boolean {
  const name = (err as { name?: string } | null)?.name;
  return name === "AbortError" || name === "TimeoutError";
}

async function discard(res: Response): Promise<void> {
  try {
    await res.body?.cancel();
  } catch {
    // ignore
  }
}

/**
 * fetch() that follows at most CHECK_LIMITS.maxRedirects redirects, and only while they stay on
 * `origin`. Returns the final response, or a failure for a redirect to anywhere else.
 */
async function fetchOnOrigin(fetchFn: FetchLike, url: string, init: RequestInit, origin: string): Promise<Response | CheckFailure> {
  let current = url;
  for (let hop = 0; hop <= CHECK_LIMITS.maxRedirects; hop++) {
    if (new URL(current).origin !== origin) return fail("error", "GitHub sent us to another site. The checker does not follow that.");
    const res = await fetchFn(current, { ...init, redirect: "manual", cache: "no-store" });
    // Belt and braces: if a fetch implementation followed a redirect anyway, check where it ended.
    if (res.url && new URL(res.url).origin !== origin) {
      await discard(res);
      return fail("error", "GitHub sent us to another site. The checker does not follow that.");
    }
    if (res.type === "opaqueredirect" || res.status === 0) {
      return fail("error", "GitHub answered with a redirect the checker cannot follow.");
    }
    if (res.status >= 300 && res.status < 400) {
      const location = res.headers.get("location");
      await discard(res);
      if (!location) return fail("error", "GitHub answered with a redirect but no address.");
      let next: URL;
      try {
        next = new URL(location, current);
      } catch {
        return fail("error", "GitHub answered with a redirect the checker cannot follow.");
      }
      if (next.origin !== origin) return fail("error", "GitHub sent us to another site. The checker does not follow that.");
      current = next.toString();
      continue;
    }
    return res;
  }
  return fail("error", "GitHub redirected too many times.");
}

/** A failure if GitHub says we hit a rate limit (primary or secondary), else null. */
function rateLimited(res: Response, nowMs: number): CheckFailure | null {
  if (res.status !== 403 && res.status !== 429) return null;
  const retryAfter = Number(res.headers.get("retry-after"));
  const remaining = res.headers.get("x-ratelimit-remaining");
  const reset = Number(res.headers.get("x-ratelimit-reset"));
  let seconds: number | null = null;
  if (Number.isFinite(retryAfter) && retryAfter > 0) seconds = retryAfter;
  else if (remaining === "0" && Number.isFinite(reset) && reset > 0) seconds = Math.max(1, Math.ceil(reset - nowMs / 1000));
  else if (res.status === 429 || remaining === "0") seconds = 60;
  if (seconds === null) return null;
  seconds = Math.min(seconds, 24 * 3600);
  return fail(
    "rate-limited",
    `GitHub's limit on repo lookups from this site is used up. Try again ${waitText(seconds)}, or run npx breakdate check in your project.`,
    seconds,
  );
}

/** A CheckFailure, not a Response (a Response with status 4xx also has ok === false). */
export const isFailure = (x: unknown): x is CheckFailure =>
  typeof x === "object" && x !== null && !(x instanceof Response) && "reason" in x && (x as CheckFailure).ok === false;

let warnedBadToken = false;

interface ApiOptions {
  fetch: FetchLike;
  token?: string;
  signal?: AbortSignal;
  nowMs: number;
}

/** GET a GitHub REST API path. Retries once without the token if GitHub rejects the token. */
async function apiGet(path: string, opts: ApiOptions, accept = "application/vnd.github+json"): Promise<Response | CheckFailure> {
  const attempt = (token?: string) =>
    fetchOnOrigin(
      opts.fetch,
      GITHUB_API_ORIGIN + path,
      {
        method: "GET",
        headers: {
          Accept: accept,
          "User-Agent": USER_AGENT,
          "X-GitHub-Api-Version": "2022-11-28",
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
        signal: withTimeout(CHECK_LIMITS.apiTimeoutMs, opts.signal),
      },
      GITHUB_API_ORIGIN,
    );
  try {
    let res = await attempt(opts.token);
    if (!isFailure(res) && res.status === 401 && opts.token) {
      await discard(res);
      if (!warnedBadToken) {
        warnedBadToken = true;
        console.warn("[breakdate] checker: GitHub rejected the public lookup token. Falling back to unauthenticated lookups.");
      }
      res = await attempt(undefined);
    }
    return res;
  } catch (err) {
    if (isAbort(err)) return fail("error", "GitHub took too long to answer. Try again in a minute.");
    return fail("error", "We could not reach GitHub. Try again in a minute.");
  }
}


async function readJson(res: Response): Promise<unknown> {
  try {
    return await res.json();
  } catch {
    return null;
  }
}

/**
 * Ask GitHub for a public repo's default branch and its head commit. Two API calls.
 * Private, missing, empty and rate-limited repos come back as failures with a plain reason.
 */
export async function resolveRepo(repo: RepoRef, opts: ApiOptions): Promise<ResolvedRepo | CheckFailure> {
  const notFound = fail(
    "not-found",
    `We found no public repo at github.com/${repo.fullName}. Check the spelling. A private repo looks the same to us as a missing one.`,
  );

  const res = await apiGet(`/repos/${repo.owner}/${repo.name}`, opts);
  if (isFailure(res)) return res;
  const limited = rateLimited(res, opts.nowMs);
  if (limited) {
    await discard(res);
    return limited;
  }
  if (res.status === 404 || res.status === 451) {
    await discard(res);
    return notFound;
  }
  if (!res.ok) {
    await discard(res);
    return fail("error", `GitHub did not answer as expected (status ${res.status}). Try again in a minute.`);
  }
  const info = (await readJson(res)) as {
    full_name?: unknown;
    private?: unknown;
    visibility?: unknown;
    default_branch?: unknown;
    disabled?: unknown;
  } | null;
  if (!info || typeof info !== "object") return fail("error", "GitHub sent an answer we could not read. Try again in a minute.");
  if (info.private === true || (typeof info.visibility === "string" && info.visibility !== "public")) {
    return fail("private", `github.com/${repo.fullName} is private. The web checker reads public repos only. ${LOCAL}`);
  }
  const canonical = typeof info.full_name === "string" ? parseRepoInput(info.full_name) : null;
  if (!canonical) return fail("error", "GitHub sent a repo name we could not read. Try again in a minute.");
  const branch = info.default_branch;
  // eslint-disable-next-line no-control-regex
  if (typeof branch !== "string" || branch.length === 0 || branch.length > 255 || /[\u0000-\u001f\u007f]/.test(branch)) {
    return fail("error", "GitHub did not say which branch is the default. Try again in a minute.");
  }
  if (info.disabled === true) return fail("not-found", `github.com/${canonical.fullName} is disabled on GitHub.`);

  const commits = await apiGet(`/repos/${canonical.owner}/${canonical.name}/commits?sha=${encodeURIComponent(branch)}&per_page=1`, opts);
  if (isFailure(commits)) return commits;
  const limited2 = rateLimited(commits, opts.nowMs);
  if (limited2) {
    await discard(commits);
    return limited2;
  }
  if (commits.status === 409) {
    await discard(commits);
    return fail("not-found", `github.com/${canonical.fullName} has no commits yet, so there is nothing to check.`);
  }
  if (commits.status === 404) {
    await discard(commits);
    return notFound;
  }
  if (!commits.ok) {
    await discard(commits);
    return fail("error", `GitHub did not answer as expected (status ${commits.status}). Try again in a minute.`);
  }
  const list = await readJson(commits);
  const sha = Array.isArray(list) ? (list[0] as { sha?: unknown } | undefined)?.sha : undefined;
  if (typeof sha !== "string" || !SHA_PATTERN.test(sha.toLowerCase())) {
    return fail("error", "GitHub did not say which commit is the latest. Try again in a minute.");
  }
  return { ok: true, ref: canonical, defaultBranch: branch, sha: sha.toLowerCase() };
}

const fmt = (n: number) => n.toLocaleString("en-US");

/** The limits in words, for the "too large" message and the /check page. */
export function limitsText(): string {
  const mb = (b: number) => `${Math.round(b / (1024 * 1024))} MB`;
  return `${mb(CHECK_LIMITS.downloadBytes)} download, ${mb(CHECK_LIMITS.unpackedBytes)} unpacked, ${mb(CHECK_LIMITS.textBytes)} of text and ${fmt(
    DEFAULT_EXTRACT_LIMITS.maxFiles,
  )} files`;
}

/** Characters of text in the files, summed. */
export function textSize(files: readonly { content: string }[]): number {
  let n = 0;
  for (const f of files) n += f.content.length;
  return n;
}

const tooLarge = () => fail("too-large", `This repo is too large to check on the web. The checker stops at a ${limitsText()}. ${LOCAL}`);

export interface DownloadOptions {
  fetch: FetchLike;
  signal?: AbortSignal;
  /** Tests only: a smaller download cap. */
  maxBytes?: number;
  /** Tests only: a smaller cap on the text handed to the scanner. */
  maxTextBytes?: number;
  /** Tests only: a shorter timeout. */
  timeoutMs?: number;
}

/**
 * Download one commit of a public repo from codeload.github.com and unpack its text files in memory.
 * No token is sent. The body is read as a stream and cut off past the size cap.
 */
export async function downloadRepo(repo: RepoRef, sha: string, opts: DownloadOptions): Promise<DownloadedRepo | CheckFailure> {
  let url: string;
  try {
    url = codeloadUrl(repo.owner, repo.name, sha);
  } catch {
    return fail("invalid", "That is not a repo and commit the checker can download.");
  }
  const maxBytes = opts.maxBytes ?? CHECK_LIMITS.downloadBytes;
  const signal = withTimeout(opts.timeoutMs ?? CHECK_LIMITS.downloadTimeoutMs, opts.signal);
  const slow = () => fail("error", `GitHub took too long to send the code. Try again in a minute. ${LOCAL}`);
  let res: Response | CheckFailure;
  try {
    res = await fetchOnOrigin(
      opts.fetch,
      url,
      { method: "GET", headers: { Accept: "application/x-gzip, application/gzip, application/octet-stream", "User-Agent": USER_AGENT }, signal },
      CODELOAD_ORIGIN,
    );
  } catch (err) {
    return isAbort(err) ? slow() : fail("error", "We could not reach GitHub to download the code. Try again in a minute.");
  }
  if (isFailure(res)) return res;
  if (res.status === 404) {
    await discard(res);
    return fail("not-found", `GitHub has no public download for github.com/${repo.fullName} at this commit. The repo may have turned private.`);
  }
  if (!res.ok || !res.body) {
    await discard(res);
    return fail("error", `GitHub did not send the code (status ${res.status}). Try again in a minute.`);
  }
  const declared = Number(res.headers.get("content-length"));
  if (Number.isFinite(declared) && declared > maxBytes) {
    await discard(res);
    return tooLarge();
  }
  let archive: ExtractResult;
  try {
    archive = await extractRepoArchive(res.body, { maxCompressedBytes: maxBytes, maxUncompressedBytes: CHECK_LIMITS.unpackedBytes });
  } catch (err) {
    if (err instanceof RepoArchiveError) {
      if (err.code === "too-large" || err.code === "too-many-files") return tooLarge();
      return fail("error", "GitHub sent a download we could not unpack. Try again in a minute.");
    }
    if (isAbort(err) || signal.aborted) return slow();
    return fail("error", "The download from GitHub stopped part way. Try again in a minute.");
  }
  if (archive.commitSha && archive.commitSha !== sha) {
    return fail("error", "The download did not match the commit we asked for. Try again in a minute.");
  }
  if (textSize(archive.files) > (opts.maxTextBytes ?? CHECK_LIMITS.textBytes)) return tooLarge();
  return { ok: true, archive };
}
