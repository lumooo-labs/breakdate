// Public repo checker. Owner: web-checker.
//
// checkPublicRepo("owner/name" or a github.com URL):
//   1. Validates the name strictly (lib/checker/repo-name.ts).
//   2. Asks GitHub for the default branch and head commit (api.github.com, with the token
//      from lib/github/public-token.ts if there is one).
//      The answer is reused for 10 minutes, so page views do not spend GitHub API calls.
//   3. Reuses a finished scan of the same commit and dataset from today (UTC) unless opts.force.
//      Same day only, because finding messages carry day counts ("(23 days)").
//   4. Otherwise waits for one of a few check slots per process (lib/checker/isolate.ts), downloads
//      https://codeload.github.com/OWNER/REPO/tar.gz/SHA (no token, no redirects to other hosts, 50 MB
//      streaming cap, timeout), unpacks text files in memory (lib/repo-files.ts, 150 MB unpacked and
//      64 MB of text at most), runs scan() and planFixes() from @breakdate/core in a worker thread
//      with a heap limit and a 20 s timeout, stores a `scans` row (projectId null) and a
//      `checker_scan_details` row, and returns them.
// checkFromCache() gives the answer only when the database has it (a lookup from the last few minutes
// and today's scan of that commit), else null. The result page uses it to skip the loading screen.
// Rate limits (lib/rate-limit.ts, hashed IPs) apply to GitHub lookups and to fresh checks, per IP and
// for everyone together. Badge refreshes and scheduled jobs have their own buckets. A badge request
// never starts the first check of a repo. Never reads private repos. Never sends code anywhere.
// Never throws.
import "server-only";
import type { ManualStep, ScanResult } from "@breakdate/core";
import { DATA_AS_OF } from "@breakdate/data";
import { describeDbError, isMissingTableError } from "@/lib/db";
import type { CheckerArchiveStats, CheckerRepo, CheckerScanDetails, Scan } from "@/lib/db/schema";
import { getPublicReadToken } from "@/lib/github/public-token";
import { count } from "@/lib/metrics";
import { rateLimit } from "@/lib/rate-limit";
import { CHECK_LIMITS } from "./config";
import { downloadRepo, isFailure, resolveRepo, type CheckFailure, type CheckFailureReason, type FetchLike } from "./github";
import { acquireCheckSlot, runScanIsolated } from "./isolate";
import { parseRepoInput, type RepoRef } from "./repo-name";
import { findCachedScan, getRepoRow, getScanDetails, latestScanForKey, saveLookup, saveScan, saveTooLarge } from "./store";

export type { CheckFailure, CheckFailureReason, FetchLike } from "./github";
export { parseRepoInput, parseRepoParams, checkPath, badgePath, type RepoRef } from "./repo-name";

export interface CheckFix {
  /** Unified diff of the safe edits. May be cut short (diffTruncated). */
  diff: string;
  diffTruncated: boolean;
  edits: number;
  filesChanged: number;
  manual: ManualStep[];
  /** Manual steps before the stored list was capped. */
  manualTotal: number;
}

export interface CheckSuccess {
  ok: true;
  scanId: string;
  /** "Owner/Name" as GitHub spells it. */
  repo: string;
  commitSha: string;
  result: ScanResult;
  cached?: boolean;
  /** ISO timestamp of the scan. */
  scannedAt: string;
  /** UTC day the scan ran; day counts inside finding messages are relative to it. */
  scanDay: string;
  dataAsOf: string | null;
  defaultBranch: string | null;
  fix: CheckFix | null;
  archive: CheckerArchiveStats | null;
  /** Findings before the stored list was capped (result.findings may hold fewer). */
  totalFindings: number;
  /** Findings with severity "breaks", counted before the cap. */
  breakingCount: number;
  /** Findings with a safe fix, counted before the cap. */
  fixableCount: number;
}

export type CheckResult = CheckSuccess | CheckFailure;

export interface CheckOptions {
  /** Scan again even if a cached result exists for this commit. */
  force?: boolean;
  /** Ask GitHub for the latest commit even if we asked a few minutes ago. */
  fresh?: boolean;
  /** Client IP from clientIp() for per-IP limits. Hashed by lib/rate-limit, never stored. */
  ip?: string;
  /**
   * Who is asking. "badge": a background refresh from a badge request; skips per-IP limits (requests
   * come from GitHub's image proxy), has its own hourly caps (in all and per owner) and only refreshes
   * a repo that already has a stored check. "cron": a scheduled job; no per-IP limits, its own caps.
   */
  origin?: "web" | "api" | "badge" | "cron";
  signal?: AbortSignal;
  /** Tests: replace fetch and the clock. */
  fetch?: FetchLike;
  now?: Date;
  /** Tests: a smaller download cap. */
  maxDownloadBytes?: number;
}

/** Shown for a badge refresh of a repo that nobody has checked on the site. */
export const NOT_CHECKED_MESSAGE = "This repo has not been checked yet. Check it on the site first.";

export const INVALID_REPO_MESSAGE =
  "That is not a GitHub repo name. Use owner/name, for example lumooo-labs/breakdate, or paste a github.com link.";
const GENERIC_ERROR = "Something went wrong while checking. Try again in a minute.";
const LOCAL = "or run npx breakdate check in your project";

const fail = (reason: CheckFailureReason, message: string, retryAfterSeconds?: number): CheckFailure => ({
  ok: false,
  reason,
  message,
  ...(retryAfterSeconds !== undefined ? { retryAfterSeconds } : {}),
});

const utcDay = (d: Date) => d.toISOString().slice(0, 10);

/** Shown when the migrations were never applied to this server's database. */
const DB_NOT_SET_UP = "This server's database is not set up yet.";

/** Errors from the database driver carry a code or a cause; their messages can hold SQL, so log describeDbError instead. */
function isDbError(err: Error): boolean {
  return "code" in err || "cause" in err || err.name === "EnvError";
}

/** Run a database step that may fail without failing the check (cache reads, bookkeeping). */
async function soft<T>(fn: () => Promise<T>): Promise<T | null> {
  try {
    return await fn();
  } catch (err) {
    console.warn("[breakdate] checker: database step failed:", describeDbError(err));
    return null;
  }
}

function success(scanRow: Scan, details: CheckerScanDetails | null, cached: boolean): CheckSuccess | null {
  if (scanRow.status !== "done" || !scanRow.result || !scanRow.commitSha) return null;
  return {
    ok: true,
    scanId: scanRow.id,
    repo: scanRow.repoFullName,
    commitSha: scanRow.commitSha,
    result: scanRow.result,
    cached,
    scannedAt: scanRow.createdAt.toISOString(),
    scanDay: utcDay(scanRow.createdAt),
    dataAsOf: scanRow.dataAsOf,
    defaultBranch: details?.defaultBranch ?? null,
    fix: details
      ? {
          diff: details.diff,
          diffTruncated: details.diffTruncated,
          edits: details.edits,
          filesChanged: details.filesChanged,
          manual: details.manual,
          manualTotal: details.manualTotal,
        }
      : null,
    archive: details?.archive ?? null,
    totalFindings: details?.totalFindings ?? scanRow.result.findings.length,
    breakingCount: scanRow.breakingCount,
    fixableCount: scanRow.fixableCount,
  };
}

async function cachedSuccess(scanRow: Scan): Promise<CheckSuccess | null> {
  const details = await soft(() => getScanDetails(scanRow.id));
  const out = success(scanRow, details, true);
  if (out) await count("check_cached");
  return out;
}

async function limited(bucket: string, ip: string, limit: number, nowMs: number, message: (wait: number) => string): Promise<CheckFailure | null> {
  const rl = await rateLimit({ bucket, ip, limit, windowSeconds: 3600, now: nowMs });
  return rl.ok ? null : fail("rate-limited", message(rl.retryAfterSeconds), rl.retryAfterSeconds);
}

function minutes(seconds: number): string {
  const m = Math.max(1, Math.ceil(seconds / 60));
  return m === 1 ? "1 minute" : `${m} minutes`;
}

async function lookupLimits(origin: CheckOptions["origin"], ip: string, ref: RepoRef, nowMs: number): Promise<CheckFailure | null> {
  if (origin === "badge") {
    // Per owner first, so one owner's repos cannot use up the shared badge budget.
    return (
      (await limited(
        "checker-badge-owner",
        ref.owner.toLowerCase(),
        CHECK_LIMITS.badgeRefreshesPerOwnerPerHour,
        nowMs,
        (s) => `Badge refreshes for ${ref.owner} are paused for ${minutes(s)}.`,
      )) ?? (await limited("checker-badge-all", "all", CHECK_LIMITS.badgeRefreshesPerHour, nowMs, (s) => `Badge refreshes are paused for ${minutes(s)}.`))
    );
  }
  if (origin === "cron") {
    return limited("checker-cron-lookup", "all", CHECK_LIMITS.cronLookupsPerHour, nowMs, (s) => `Scheduled lookups are paused for ${minutes(s)}.`);
  }
  return (
    (await limited(
      "checker-lookup",
      ip,
      CHECK_LIMITS.perIpLookupsPerHour,
      nowMs,
      (s) => `You have looked up ${CHECK_LIMITS.perIpLookupsPerHour} repos this hour. Try again in ${minutes(s)}, ${LOCAL}.`,
    )) ??
    (await limited(
      "checker-lookup-all",
      "all",
      CHECK_LIMITS.allLookupsPerHour,
      nowMs,
      (s) => `The checker has used its GitHub lookups for this hour. Try again in ${minutes(s)}, ${LOCAL}.`,
    ))
  );
}

async function scanLimits(origin: CheckOptions["origin"], ip: string, nowMs: number): Promise<CheckFailure | null> {
  if (origin === "cron") {
    return limited("checker-cron-scan", "all", CHECK_LIMITS.cronScansPerHour, nowMs, (s) => `Scheduled checks are paused for ${minutes(s)}.`);
  }
  const perIp =
    origin === "badge"
      ? null
      : await limited(
          "checker-scan",
          ip,
          CHECK_LIMITS.perIpScansPerHour,
          nowMs,
          (s) => `You have run ${CHECK_LIMITS.perIpScansPerHour} new checks this hour. Try again in ${minutes(s)}, ${LOCAL}.`,
        );
  return (
    perIp ??
    (await limited(
      "checker-scan-all",
      "all",
      CHECK_LIMITS.allScansPerHour,
      nowMs,
      (s) => `The checker has run its ${CHECK_LIMITS.allScansPerHour} new checks for this hour. Try again in ${minutes(s)}, ${LOCAL}.`,
    ))
  );
}

interface Resolved {
  ref: RepoRef;
  sha: string;
  defaultBranch: string;
}

/** Same UTC day and younger than scanCacheHours. The first is always the stricter of the two. */
function cacheSinceFor(now: Date): Date {
  return new Date(Math.max(Date.parse(`${utcDay(now)}T00:00:00.000Z`), now.getTime() - CHECK_LIMITS.scanCacheHours * 3600_000));
}

/** This commit was found too large in the last day, so a new download would fail the same way. */
function tooLargeFresh(row: Pick<CheckerRepo, "tooLargeSha" | "tooLargeAt">, sha: string, nowMs: number): boolean {
  return row.tooLargeSha === sha && row.tooLargeAt !== null && nowMs - row.tooLargeAt.getTime() < 24 * 3600_000;
}

/**
 * Step 1 of a check, database only: a GitHub lookup from the last few minutes (resolveCacheSeconds).
 * Gives the answer when that lookup failed, when today's scan of its commit is stored, or when the
 * commit is known to be too large. Gives the resolved commit when it still needs a scan, and null when
 * there is no recent lookup.
 */
async function fromRecentLookup(
  ref: RepoRef,
  row: CheckerRepo | null,
  now: Date,
): Promise<{ answer: CheckResult } | { resolved: Resolved } | null> {
  const nowMs = now.getTime();
  if (!row?.resolvedAt || nowMs - row.resolvedAt.getTime() >= CHECK_LIMITS.resolveCacheSeconds * 1000) return null;
  if (row.lookup !== "ok") {
    const fallback =
      row.lookup === "private" ? "This repo is private. The web checker reads public repos only." : `We found no public repo at github.com/${ref.fullName}.`;
    return { answer: fail(row.lookup, row.lookupMessage ?? fallback) };
  }
  const canonical = parseRepoInput(row.fullName);
  const sha = row.headSha;
  if (!sha || !row.defaultBranch || !canonical) return null;
  const hit = await soft(() => findCachedScan(canonical.fullName, sha, DATA_AS_OF, cacheSinceFor(now)));
  const out = hit ? await cachedSuccess(hit) : null;
  if (out) return { answer: out };
  if (tooLargeFresh(row, sha, nowMs)) return { answer: fail("too-large", row.tooLargeMessage ?? "This repo is too large to check on the web.") };
  return { resolved: { ref: canonical, sha, defaultBranch: row.defaultBranch } };
}

const inflight = new Map<string, Promise<CheckResult>>();

const BUSY_MESSAGE = `The checker is busy with other repos right now. Try again in a minute, ${LOCAL}.`;

async function scanAndStore(input: RepoRef, resolved: Resolved, opts: CheckOptions, now: Date, fetchFn: FetchLike): Promise<CheckResult> {
  const release = await acquireCheckSlot();
  if (!release) return fail("rate-limited", BUSY_MESSAGE, 60);
  try {
    return await downloadScanAndStore(input, resolved, opts, now, fetchFn);
  } finally {
    release();
  }
}

async function downloadScanAndStore(input: RepoRef, resolved: Resolved, opts: CheckOptions, now: Date, fetchFn: FetchLike): Promise<CheckResult> {
  const keys = [input.key, resolved.ref.key];
  const tooLarge = async (message: string) => {
    await soft(() => saveTooLarge(keys, resolved.ref.fullName, resolved.sha, message, now));
    return fail("too-large", message);
  };
  const dl = await downloadRepo(resolved.ref, resolved.sha, { fetch: fetchFn, signal: opts.signal, maxBytes: opts.maxDownloadBytes });
  if (!dl.ok) return dl.reason === "too-large" ? tooLarge(dl.message) : dl;
  const today = utcDay(now);
  const files = dl.archive.files;
  const job = await runScanIsolated({
    files,
    today,
    limits: {
      maxDiffChars: CHECK_LIMITS.maxDiffChars,
      maxManualSteps: CHECK_LIMITS.maxManualSteps,
      maxStoredFindings: CHECK_LIMITS.maxStoredFindings,
      maxStoredFindingsPerEvent: CHECK_LIMITS.maxStoredFindingsPerEvent,
    },
  });
  if (!job.ok) {
    if (job.kind === "timeout") {
      return tooLarge(
        `This repo took longer than ${Math.round(CHECK_LIMITS.scanTimeoutMs / 1000)} seconds to scan, so the web checker stopped. Run npx breakdate check in your project instead. It has no time limit.`,
      );
    }
    if (job.kind === "memory") {
      return tooLarge("This repo needs more memory to scan than the web checker allows. Run npx breakdate check in your project instead.");
    }
    console.warn("[breakdate] checker: scan failed:", job.message ?? "unknown error");
    return fail("error", GENERIC_ERROR);
  }
  const { result, fix, breakingCount, fixableCount, totalFindings } = job.output;
  const archive: CheckerArchiveStats = {
    totalFiles: dl.archive.totalFiles,
    textFiles: files.length,
    skipped: { ...dl.archive.skipped },
    compressedBytes: dl.archive.compressedBytes,
  };
  let saved: Awaited<ReturnType<typeof saveScan>>;
  try {
    saved = await saveScan({
      keys,
      fullName: resolved.ref.fullName,
      commitSha: resolved.sha,
      defaultBranch: resolved.defaultBranch,
      dataAsOf: DATA_AS_OF,
      result,
      breakingCount,
      fixableCount,
      totalFindings,
      fix,
      archive,
      at: now,
    });
  } catch (err) {
    console.warn("[breakdate] checker: could not save the scan:", describeDbError(err));
    if (isMissingTableError(err)) return fail("error", DB_NOT_SET_UP);
    return fail("error", "We checked the repo but could not save the result. Try again in a minute.");
  }
  await count("check_run");
  return success(saved.scan, saved.details, false) ?? fail("error", GENERIC_ERROR);
}

async function run(input: string, opts: CheckOptions): Promise<CheckResult> {
  const ref = parseRepoInput(input);
  if (!ref) return fail("invalid", INVALID_REPO_MESSAGE);
  const now = opts.now ?? new Date();
  const nowMs = now.getTime();
  const cacheSince = cacheSinceFor(now);
  const fetchFn: FetchLike = opts.fetch ?? ((url, init) => fetch(url, init));
  const ip = opts.ip ?? "unknown";

  let resolved: Resolved | null = null;
  const known = await soft(() => getRepoRow(ref.key));

  // 0. A badge only refreshes a repo someone has checked, and leaves a repo that is gone or private
  //    alone for a day. So made-up names in badge URLs cost no GitHub call and no budget.
  if (opts.origin === "badge") {
    if (!known?.latestScanId) return fail("not-found", NOT_CHECKED_MESSAGE);
    if (known.lookup !== "ok" && known.resolvedAt && nowMs - known.resolvedAt.getTime() < CHECK_LIMITS.badgeFailedLookupCacheSeconds * 1000) {
      return fail(known.lookup, known.lookupMessage ?? NOT_CHECKED_MESSAGE);
    }
  }

  // 1. A lookup from the last few minutes saves two GitHub API calls.
  if (!opts.fresh && !opts.force) {
    const recent = await fromRecentLookup(ref, known, now);
    if (recent && "answer" in recent) return recent.answer;
    if (recent) resolved = recent.resolved;
  }

  // 2. Ask GitHub.
  if (!resolved) {
    const stop = await lookupLimits(opts.origin, ip, ref, nowMs);
    if (stop) return stop;
    const r = await resolveRepo(ref, { fetch: fetchFn, token: await getPublicReadToken(), signal: opts.signal, nowMs });
    if (isFailure(r)) {
      if (r.reason === "not-found" || r.reason === "private") {
        await soft(() => saveLookup([ref.key], { fullName: ref.fullName, lookup: r.reason as "not-found" | "private", lookupMessage: r.message, at: now }));
      }
      return r;
    }
    resolved = { ref: r.ref, sha: r.sha, defaultBranch: r.defaultBranch };
    await soft(() =>
      saveLookup([ref.key, r.ref.key], { fullName: r.ref.fullName, lookup: "ok", defaultBranch: r.defaultBranch, headSha: r.sha, at: now }),
    );
    if (!opts.force) {
      const hit = await soft(() => findCachedScan(r.ref.fullName, r.sha, DATA_AS_OF, cacheSince));
      const out = hit ? await cachedSuccess(hit) : null;
      if (out) return out;
      const row = await soft(() => getRepoRow(r.ref.key));
      if (row && tooLargeFresh(row, r.sha, nowMs)) return fail("too-large", row.tooLargeMessage ?? "This repo is too large to check on the web.");
    }
  }

  // 3. A fresh check: download and scan. Joining one already running costs no rate-limit slot.
  const key = `${resolved.ref.key}@${resolved.sha}`;
  const running = inflight.get(key);
  if (running) return running;
  const stop = await scanLimits(opts.origin, ip, nowMs);
  if (stop) return stop;
  const again = inflight.get(key);
  if (again) return again;
  const task = scanAndStore(ref, resolved, opts, now, fetchFn);
  inflight.set(key, task);
  try {
    return await task;
  } finally {
    inflight.delete(key);
  }
}

/** Check a public GitHub repo. Never throws: failures come back as { ok: false }. */
export async function checkPublicRepo(repo: string, opts: CheckOptions = {}): Promise<CheckResult> {
  try {
    return await run(repo, opts);
  } catch (err) {
    console.warn("[breakdate] checker: check failed:", err instanceof Error && !isDbError(err) ? err.message : describeDbError(err));
    return fail("error", isMissingTableError(err) ? DB_NOT_SET_UP : GENERIC_ERROR);
  }
}

/**
 * What checkPublicRepo would answer from the database alone, without ?fresh: today's stored scan of
 * the commit a lookup from the last few minutes found, or a remembered "not found", "private" or
 * "too large". Null when a check would have to ask GitHub or scan. Never calls GitHub, never counts
 * toward a rate limit, never throws.
 */
export async function checkFromCache(repo: string, opts: Pick<CheckOptions, "now"> = {}): Promise<CheckResult | null> {
  try {
    const ref = parseRepoInput(repo);
    if (!ref) return null;
    const now = opts.now ?? new Date();
    const recent = await fromRecentLookup(ref, await soft(() => getRepoRow(ref.key)), now);
    return recent && "answer" in recent ? recent.answer : null;
  } catch (err) {
    console.warn("[breakdate] checker: cache read failed:", describeDbError(err));
    return null;
  }
}

/** The newest finished public scan for "owner/name" (any case), or null. Database only, no GitHub calls. */
export async function getLatestPublicScan(repo: string): Promise<Scan | null> {
  const ref = parseRepoInput(repo);
  if (!ref) return null;
  return latestScanForKey(ref.key);
}

/** The newest finished public scan as a CheckSuccess (with fix preview and archive stats), or null. */
export async function getLatestPublicCheck(repo: string): Promise<CheckSuccess | null> {
  const scanRow = await getLatestPublicScan(repo);
  if (!scanRow) return null;
  const details = await soft(() => getScanDetails(scanRow.id));
  return success(scanRow, details, true);
}
