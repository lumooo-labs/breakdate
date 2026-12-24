// The daily alerts job behind GET /api/cron/alerts. Owner: web-alerts.
//
// Each run:
// 1. Housekeeping: deletes addresses never confirmed after 30 days, stale pending watches and
//    email_log rows older than 400 days.
// 2. Repo watches: for each watched repo, takes the newest public scan (getLatestPublicScan) and
//    scans again with checkPublicRepo when it is 7 or more days old. Then, per watch, sends the
//    countdown email for the 30, 7 or 1 day threshold of the earliest break date, or an email when
//    the check found new breaking lines. One email per watch per run at most.
// 3. Mondays (and up to 2 days late, to finish a big list): the weekly Switch List digest to every
//    general watch that has not had this week's edition.
//
// Safe to run twice: thresholds and digests are recorded on the watch, and the email_log unique
// index stops a second send even when two runs overlap. Batches are capped per run; leftovers go
// out on the next run ("more": true in the summary).
import "server-only";
import { daysBetween, type ScanResult } from "@breakdate/core";
import { and, asc, eq, isNull, lt, or } from "drizzle-orm";
import { checkPublicRepo, getLatestPublicScan } from "@/lib/checker";
import { getDb } from "@/lib/db";
import { alertSubscribers, alertWatches, emailLog, type AlertWatch } from "@/lib/db/schema";
import { emailConfigured } from "@/lib/email/send";
import { digestEmail } from "@/lib/email/templates/digest";
import { repoAlertEmail } from "@/lib/email/templates/repo-alert";
import { count } from "@/lib/metrics";
import { deliverAlert, type DeliverResult } from "./deliver";
import { buildDigest, mondayOf } from "./digest";
import { newKeys, summarizeScan, type ScanSummary } from "./scan-summary";
import { dueThreshold, markThresholdSent } from "./thresholds";
import { checkUrl } from "./urls";

export const RESCAN_AFTER_DAYS = 7;
/**
 * Passed to checkPublicRepo with origin "cron", which skips per-IP limits and uses the checker's
 * own hourly caps for scheduled jobs. The "IP" is only hashed into a rate-limit key; it is kept so
 * that a checker without the cron origin still gives this job its own bucket.
 */
export const CRON_CHECK_CLIENT = "cron:alerts";
export const DIGEST_GRACE_DAYS = 2;
export const UNCONFIRMED_RETENTION_DAYS = 30;
/** email_log rows (and the unsubscribe token hashes in them) are deleted after about 13 months. */
export const EMAIL_LOG_RETENTION_DAYS = 400;

const DAY = 86_400_000;

export interface AlertsCronOptions {
  /** The current time. Default: now. */
  now?: Date;
  /** Most repos looked at per run. Default 200. */
  maxRepos?: number;
  /** Most checkPublicRepo calls per run. Default 20. */
  maxRescans?: number;
  /** Most emails per run. Default 1000. */
  maxEmails?: number;
  /** Stop starting new work after this long. Default 240 s (the route allows 300 s). */
  timeBudgetMs?: number;
  /** Pause after each email, to stay under the provider's rate limit (Resend: 10 requests a second). Default 150 ms. */
  sendDelayMs?: number;
}

export interface AlertsCronSummary {
  ok: true;
  today: string;
  skipped?: "email-not-configured";
  repos: number;
  rescans: number;
  rescanFailures: number;
  /** Repos with no usable scan (not found, private, too large, or the checker failed). */
  unreadable: number;
  countdown: number;
  newFindings: number;
  digests: number;
  /** Emails that did not go out (refused, or to retry next run). */
  failed: number;
  /** Unconfirmed addresses deleted. */
  pruned: number;
  /** True when limits stopped the run early. The next run picks up the rest. */
  more: boolean;
}

interface UsableScan {
  id: string;
  result: ScanResult;
  createdAt: Date;
  commitSha: string | null;
}

interface Ctx {
  now: Date;
  today: string;
  summary: AlertsCronSummary;
  emailsLeft: number;
  rescansLeft: number;
  stopped: boolean;
  started: number;
  timeBudgetMs: number;
  sendDelayMs: number;
}

const sleep = (ms: number) => (ms > 0 ? new Promise<void>((r) => setTimeout(r, ms)) : Promise.resolve());

function outOfTime(ctx: Ctx, share = 1): boolean {
  return performance.now() - ctx.started > ctx.timeBudgetMs * share;
}

function canSend(ctx: Ctx): boolean {
  if (ctx.stopped || ctx.emailsLeft <= 0 || outOfTime(ctx)) {
    ctx.summary.more = true;
    return false;
  }
  return true;
}

/** After a send attempt: count it, pause, and stop the run if the provider is rate limiting. */
async function afterAttempt(ctx: Ctx, result: DeliverResult): Promise<void> {
  if (result === "done-before" || result === "busy") return;
  ctx.emailsLeft -= 1;
  if (result === "sent") await count("alert_sent");
  else ctx.summary.failed += 1;
  if (result === "rate-limited") {
    ctx.stopped = true;
    ctx.summary.more = true;
  }
  await sleep(ctx.sendDelayMs);
}

function usable(scan: unknown): UsableScan | null {
  if (!scan || typeof scan !== "object") return null;
  const s = scan as { id?: unknown; result?: unknown; createdAt?: unknown; commitSha?: unknown; status?: unknown };
  if (typeof s.id !== "string" || !s.result || typeof s.result !== "object") return null;
  if (s.status !== undefined && s.status !== "done") return null;
  const createdAt = s.createdAt instanceof Date ? s.createdAt : new Date(String(s.createdAt));
  if (Number.isNaN(createdAt.getTime())) return null;
  return { id: s.id, result: s.result as ScanResult, createdAt, commitSha: typeof s.commitSha === "string" ? s.commitSha : null };
}

/** The newest usable scan, rescanning when it is missing or 7 or more days old and the budget allows. */
async function freshScan(repo: string, ctx: Ctx): Promise<UsableScan | null> {
  let current: UsableScan | null = null;
  try {
    current = usable(await getLatestPublicScan(repo));
  } catch {
    current = null;
  }
  const stale = !current || ctx.now.getTime() - current.createdAt.getTime() >= RESCAN_AFTER_DAYS * DAY;
  if (stale && ctx.rescansLeft > 0 && !outOfTime(ctx, 0.6)) {
    ctx.rescansLeft -= 1;
    ctx.summary.rescans += 1;
    try {
      const res = await checkPublicRepo(repo, { force: true, ip: CRON_CHECK_CLIENT, origin: "cron" });
      if (res.ok) current = { id: res.scanId, result: res.result, createdAt: ctx.now, commitSha: res.commitSha };
      else ctx.summary.rescanFailures += 1;
    } catch {
      ctx.summary.rescanFailures += 1;
    }
  }
  return current;
}

async function evaluateWatch(watch: AlertWatch, to: string, scan: UsableScan, s: ScanSummary, ctx: Ctx): Promise<void> {
  const db = getDb();
  const repo = watch.repoFullName ?? "";
  const scanChanged = watch.lastScanId !== scan.id;
  const baseline = watch.findingKeys === null || scanChanged ? { findingKeys: s.keys, lastScanId: scan.id } : {};
  const fresh = watch.findingKeys !== null && scanChanged ? newKeys(watch.findingKeys, s.keys) : [];
  const due = s.earliest ? dueThreshold(s.earliest.date, s.earliest.daysLeft, watch.sentThresholds) : null;
  const update = (set: Partial<typeof alertWatches.$inferInsert>) =>
    db
      .update(alertWatches)
      .set({ lastEvaluatedAt: ctx.now, updatedAt: ctx.now, ...set })
      .where(eq(alertWatches.id, watch.id));

  if (!due && fresh.length === 0) {
    await update(baseline);
    return;
  }
  // Out of budget: keep the old baseline so new findings are still new next run.
  if (!canSend(ctx)) return;

  const kind = due ? "countdown" : "new-findings";
  const result = await deliverAlert({
    subscriberId: watch.subscriberId,
    watchId: watch.id,
    to,
    kind,
    dedupeKey: due ? `t:${due.key}` : `n:${scan.id}`,
    now: ctx.now,
    build: ({ unsubscribeUrl }) =>
      repoAlertEmail({
        repo,
        today: ctx.today,
        reason: kind,
        earliest: s.earliest,
        newLines: fresh.length,
        groups: s.groups,
        checkedOn: scan.createdAt.toISOString().slice(0, 10),
        commitSha: scan.commitSha,
        checkUrl: checkUrl(repo),
        unsubscribeUrl,
      }),
  });
  await afterAttempt(ctx, result);

  if (result === "sent" || result === "done-before" || result === "rejected") {
    if (result === "sent") {
      if (due) ctx.summary.countdown += 1;
      else ctx.summary.newFindings += 1;
    }
    await update({
      findingKeys: s.keys,
      lastScanId: scan.id,
      ...(due && s.earliest ? { sentThresholds: markThresholdSent(watch.sentThresholds, s.earliest.date, due.threshold, ctx.today) } : {}),
      ...(result === "sent" ? { lastAlertAt: ctx.now } : {}),
    });
  } else if (result === "retry" || result === "rate-limited") {
    await update({});
  }
}

async function runRepoWatches(ctx: Ctx, maxRepos: number): Promise<void> {
  const db = getDb();
  const rows = await db
    .select({ watch: alertWatches, email: alertSubscribers.email })
    .from(alertWatches)
    .innerJoin(alertSubscribers, eq(alertWatches.subscriberId, alertSubscribers.id))
    .where(
      and(
        eq(alertWatches.kind, "repo"),
        eq(alertWatches.status, "active"),
        eq(alertSubscribers.confirmed, true),
        isNull(alertSubscribers.unsubscribedAt),
      ),
    );

  const groups = new Map<string, { repo: string; oldest: number; items: typeof rows }>();
  for (const row of rows) {
    const repo = row.watch.repoFullName;
    if (!repo) continue;
    const key = repo.toLowerCase();
    const seen = row.watch.lastEvaluatedAt?.getTime() ?? 0;
    const g = groups.get(key);
    if (g) {
      g.items.push(row);
      g.oldest = Math.min(g.oldest, seen);
    } else {
      groups.set(key, { repo, oldest: seen, items: [row] });
    }
  }
  // Repos looked at longest ago go first, so a capped run still reaches everyone in turn.
  const ordered = [...groups.values()].sort((a, b) => a.oldest - b.oldest || a.repo.localeCompare(b.repo));
  if (ordered.length > maxRepos) ctx.summary.more = true;

  for (const g of ordered.slice(0, maxRepos)) {
    if (ctx.stopped || outOfTime(ctx)) {
      ctx.summary.more = true;
      break;
    }
    ctx.summary.repos += 1;
    const scan = await freshScan(g.repo, ctx);
    if (!scan) {
      ctx.summary.unreadable += 1;
      for (const { watch } of g.items) {
        await db.update(alertWatches).set({ lastEvaluatedAt: ctx.now }).where(eq(alertWatches.id, watch.id));
      }
      continue;
    }
    const s = summarizeScan(scan.result, ctx.today);
    for (const { watch, email } of g.items) await evaluateWatch(watch, email, scan, s, ctx);
  }
}

async function runDigest(ctx: Ctx): Promise<void> {
  const monday = mondayOf(ctx.today);
  if (daysBetween(monday, ctx.today) > DIGEST_GRACE_DAYS || ctx.stopped) return;
  const db = getDb();
  const rows = await db
    .select({ watch: alertWatches, email: alertSubscribers.email })
    .from(alertWatches)
    .innerJoin(alertSubscribers, eq(alertWatches.subscriberId, alertSubscribers.id))
    .where(
      and(
        eq(alertWatches.kind, "general"),
        eq(alertWatches.status, "active"),
        eq(alertSubscribers.confirmed, true),
        isNull(alertSubscribers.unsubscribedAt),
        or(isNull(alertWatches.lastDigestOn), lt(alertWatches.lastDigestOn, monday)),
      ),
    )
    .orderBy(asc(alertWatches.createdAt))
    .limit(Math.max(1, ctx.emailsLeft + 1));
  if (rows.length === 0) return;

  const digest = buildDigest(ctx.today);
  for (const { watch, email } of rows) {
    if (!canSend(ctx)) break;
    const result = await deliverAlert({
      subscriberId: watch.subscriberId,
      watchId: watch.id,
      to: email,
      kind: "digest",
      dedupeKey: `d:${monday}`,
      now: ctx.now,
      build: ({ unsubscribeUrl }) => digestEmail(digest, unsubscribeUrl),
    });
    await afterAttempt(ctx, result);
    if (result === "sent") ctx.summary.digests += 1;
    if (result === "sent" || result === "done-before" || result === "rejected") {
      await db.update(alertWatches).set({ lastDigestOn: monday, updatedAt: ctx.now }).where(eq(alertWatches.id, watch.id));
    }
  }
}

/**
 * Deletes addresses never confirmed after 30 days, pending watches whose link expired 30 days ago,
 * and email_log rows older than 400 days. Old rows are no longer needed to stop repeats: their
 * break dates, weeks and scans are long past.
 */
export async function pruneAlerts(now: Date): Promise<number> {
  const db = getDb();
  const cutoff = new Date(now.getTime() - UNCONFIRMED_RETENTION_DAYS * DAY);
  const gone = await db
    .delete(alertSubscribers)
    .where(and(eq(alertSubscribers.confirmed, false), lt(alertSubscribers.createdAt, cutoff)))
    .returning({ id: alertSubscribers.id });
  await db.delete(alertWatches).where(and(eq(alertWatches.status, "pending"), lt(alertWatches.confirmExpiresAt, cutoff)));
  await db.delete(emailLog).where(lt(emailLog.createdAt, new Date(now.getTime() - EMAIL_LOG_RETENTION_DAYS * DAY)));
  // Confirm links of active watches are no longer needed once they expire.
  await db
    .update(alertWatches)
    .set({ confirmTokenHash: null })
    .where(and(eq(alertWatches.status, "active"), lt(alertWatches.confirmExpiresAt, now)));
  return gone.length;
}

export async function runAlertsCron(opts: AlertsCronOptions = {}): Promise<AlertsCronSummary> {
  const now = opts.now ?? new Date();
  const today = now.toISOString().slice(0, 10);
  const summary: AlertsCronSummary = {
    ok: true,
    today,
    repos: 0,
    rescans: 0,
    rescanFailures: 0,
    unreadable: 0,
    countdown: 0,
    newFindings: 0,
    digests: 0,
    failed: 0,
    pruned: 0,
    more: false,
  };
  // Without email there is nothing to do: no rescans, no records of alerts that were never sent.
  if (!emailConfigured()) return { ...summary, skipped: "email-not-configured" };

  const ctx: Ctx = {
    now,
    today,
    summary,
    emailsLeft: opts.maxEmails ?? 1000,
    rescansLeft: opts.maxRescans ?? 20,
    stopped: false,
    started: performance.now(),
    timeBudgetMs: opts.timeBudgetMs ?? 240_000,
    sendDelayMs: opts.sendDelayMs ?? 150,
  };
  summary.pruned = await pruneAlerts(now);
  await runRepoWatches(ctx, opts.maxRepos ?? 200);
  await runDigest(ctx);
  return summary;
}
