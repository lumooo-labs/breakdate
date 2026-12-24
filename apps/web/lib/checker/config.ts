// Limits for the public checker. Owner: web-checker. Reasons are in the comments; the numbers
// are our own choices (see the web-checker decisions), not facts about GitHub.

const MB = 1024 * 1024;

export const CHECK_LIMITS = {
  /** Largest tarball we download. The stream is cut off past this. */
  downloadBytes: 50 * MB,
  /**
   * Largest archive after gunzip. Lower than the shared 200 MB default in lib/repo-files.ts: the
   * whole tar sits in memory while it is unpacked. In 86 public AI repos sampled on 22 Dec 2026
   * (the 20 largest of 821 plus every 12th), 1 of the 66 picked at random was larger.
   */
  unpackedBytes: 150 * MB,
  /**
   * Most text handed to the scanner, summed over all files (UTF-16 code units, about bytes for
   * ASCII). Larger repos are "too large" here. 2 of the 66 random repos above had more; 30 MB would
   * have turned away 5.
   */
  textBytes: 64 * MB,
  /** Each GitHub REST API call. */
  apiTimeoutMs: 10_000,
  /** The whole tarball download, including reading the body. Pages and the API allow 60 s in all. */
  downloadTimeoutMs: 30_000,
  /** Redirects we follow, and only on the same host. */
  maxRedirects: 2,

  /** scan(), planFixes() and the diff together. A slower scan is stopped and counts as "too large". */
  scanTimeoutMs: 20_000,
  /** Heap for the scan worker thread. A scan that needs more is stopped and counts as "too large". */
  scanMemoryMb: 512,
  /** Checks (download, unpack, scan) running at once in one server process. Others wait. */
  maxConcurrentChecks: 2,
  /** How long a check waits for a free slot before the checker says it is busy. */
  checkQueueWaitMs: 8_000,

  /** Reuse a GitHub lookup (default branch and head commit) for this long. Saves API calls on page views. */
  resolveCacheSeconds: 600,
  /** A finished scan of the same commit is reused if it is younger than this and from today (UTC). */
  scanCacheHours: 24,

  /** GitHub lookups per client IP per hour (each costs up to two GitHub API calls). */
  perIpLookupsPerHour: 60,
  /**
   * GitHub lookups for everyone together per hour. With the badge and cron caps below this stays
   * under the token's 5,000 calls an hour: (2,000 + 120 + 300) lookups x 2 calls = 4,840.
   */
  allLookupsPerHour: 2000,
  /** Fresh checks (download and scan) per client IP per hour. */
  perIpScansPerHour: 20,
  /** Fresh checks for everyone together per hour (web, API and badge refreshes). */
  allScansPerHour: 300,

  /** Background refreshes started by badge requests, for everyone together, per hour. */
  badgeRefreshesPerHour: 120,
  /** Background refreshes started by badge requests, per repo owner, per hour. */
  badgeRefreshesPerOwnerPerHour: 10,
  /** A badge starts a background refresh at most this often per repo. */
  badgeRefreshEverySeconds: 3600,
  /** A badge refresh that found the repo gone or private is not tried again for this long. */
  badgeFailedLookupCacheSeconds: 86_400,
  /** A badge shows a scan up to this old; older ones count as "not checked". */
  badgeMaxScanAgeDays: 30,
  /** A badge asks for a refresh when its scan is older than this. */
  badgeStaleHours: 24,

  /** GitHub lookups by scheduled jobs (origin "cron", e.g. the alerts cron) per hour. Their own bucket. */
  cronLookupsPerHour: 300,
  /** Fresh checks by scheduled jobs per hour. Their own bucket, so they never use up the public one. */
  cronScansPerHour: 300,

  /** Findings stored per public scan. */
  maxStoredFindings: 5000,
  /** Findings stored per event, so every event still shows when a repo has thousands of findings. */
  maxStoredFindingsPerEvent: 100,
  /** Stored fix preview diff, in characters. */
  maxDiffChars: 256 * 1024,
  /** Stored manual steps. */
  maxManualSteps: 500,
};

/** Sent to GitHub with every request (GitHub asks for a User-Agent). */
export const USER_AGENT = "breakdate-web-checker";
