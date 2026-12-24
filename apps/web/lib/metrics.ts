// Counting, not tracking. Owner: web-scaffold.
// count("check_run") adds 1 to today's row in metrics_daily. No user ids, IPs or repo names.
// It never throws: a counting failure must not break a request.
import "server-only";
import { and, asc, gte, lte, sql } from "drizzle-orm";
import { describeDbError, getDb } from "@/lib/db";
import { metricsDaily, type MetricDaily } from "@/lib/db/schema";

/** Event names in use. Add new ones here (ask web-scaffold) or pass any name matching EVENT_NAME. */
export const METRIC_EVENTS = [
  "check_run",
  "check_cached",
  "badge_served",
  "signup",
  "signin",
  "project_added",
  "scan_run",
  "fix_pr_opened",
  "alert_subscribed",
  "alert_confirmed",
  "alert_confirm_capped",
  "alert_sent",
  "alert_unsubscribed",
  "checkout_started",
  "checkout_completed",
  "payment_failed",
  "reservation_paid",
  "report_viewed",
] as const;

export type KnownMetricEvent = (typeof METRIC_EVENTS)[number];
// The (string & {}) keeps editor suggestions for known names while allowing new ones.
export type MetricEvent = KnownMetricEvent | (string & {});

/** Lowercase letters, digits, "_", "." and "-", starting with a letter, at most 64 characters. */
export const EVENT_NAME = /^[a-z][a-z0-9_.-]{0,63}$/;

/** UTC calendar day, "YYYY-MM-DD". */
export function utcDay(date: Date = new Date()): string {
  return date.toISOString().slice(0, 10);
}

let warned = false;

/** Add `by` (default 1) to today's count for `event`. Never throws. */
export async function count(event: MetricEvent, by = 1, opts: { day?: string } = {}): Promise<void> {
  if (!EVENT_NAME.test(event) || !Number.isInteger(by) || by < 1) {
    if (process.env.NODE_ENV !== "production") console.warn(`[breakdate] metrics: ignored bad event name or amount`);
    return;
  }
  const day = opts.day ?? utcDay();
  try {
    await getDb()
      .insert(metricsDaily)
      .values({ day, event, count: by })
      .onConflictDoUpdate({
        target: [metricsDaily.day, metricsDaily.event],
        set: { count: sql`${metricsDaily.count} + ${by}` },
      });
  } catch (err) {
    if (!warned) {
      warned = true;
      console.warn("[breakdate] metrics: could not count event:", describeDbError(err));
    }
  }
}

/** Rows between two UTC days, inclusive, oldest first. */
export async function getMetrics(range: { from: string; to: string }): Promise<MetricDaily[]> {
  return getDb()
    .select()
    .from(metricsDaily)
    .where(and(gte(metricsDaily.day, range.from), lte(metricsDaily.day, range.to)))
    .orderBy(asc(metricsDaily.day), asc(metricsDaily.event));
}
