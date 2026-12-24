// Owner funnel for /app/admin: daily counts from metrics_daily. Owner: web-dashboard.
// Counts only, no personal data (counting, not tracking).
import "server-only";
import { sql } from "drizzle-orm";
import { getDb } from "@/lib/db";
import { fixPrs, projects, users, type MetricDaily } from "@/lib/db/schema";
import { getMetrics } from "@/lib/metrics";

export const FUNNEL_COLUMNS = [
  { key: "checks", label: "Checks", events: ["check_run", "check_cached"] },
  { key: "badges", label: "Badges", events: ["badge_served"] },
  { key: "signups", label: "Sign-ups", events: ["signup"] },
  { key: "alerts", label: "Alerts confirmed", events: ["alert_confirmed"] },
  { key: "projects", label: "Projects added", events: ["project_added"] },
  { key: "previews", label: "Private checks", events: ["repo_preview"] },
  { key: "fixprs", label: "Fix PRs", events: ["fix_pr_opened"] },
  { key: "checkouts", label: "Checkouts started", events: ["checkout_started"] },
  { key: "paid", label: "Checkouts paid", events: ["checkout_completed"] },
] as const;

export type FunnelKey = (typeof FUNNEL_COLUMNS)[number]["key"];

export interface FunnelRow {
  day: string;
  values: Record<FunnelKey, number>;
}

/** "YYYY-MM-DD" n days before an ISO day. */
export function shiftDay(day: string, deltaDays: number): string {
  const t = Date.parse(`${day}T00:00:00Z`) + deltaDays * 86_400_000;
  return new Date(t).toISOString().slice(0, 10);
}

const empty = (): Record<FunnelKey, number> =>
  Object.fromEntries(FUNNEL_COLUMNS.map((c) => [c.key, 0])) as Record<FunnelKey, number>;

/** One row per day, newest first, for `days` days ending today. Missing days are zeros. Pure. */
export function buildFunnel(metrics: Pick<MetricDaily, "day" | "event" | "count">[], today: string, days = 30): { rows: FunnelRow[]; totals: Record<FunnelKey, number> } {
  const byDay = new Map<string, Record<FunnelKey, number>>();
  for (let i = 0; i < days; i++) byDay.set(shiftDay(today, -i), empty());
  const columnOf = new Map<string, FunnelKey>();
  for (const c of FUNNEL_COLUMNS) for (const e of c.events) columnOf.set(e, c.key);
  const totals = empty();
  for (const m of metrics) {
    const key = columnOf.get(m.event);
    const row = byDay.get(m.day);
    if (!key || !row) continue;
    row[key] += m.count;
    totals[key] += m.count;
  }
  return { rows: [...byDay.entries()].map(([day, values]) => ({ day, values })), totals };
}

export async function getFunnel(today: string, days = 30) {
  const metrics = await getMetrics({ from: shiftDay(today, -(days - 1)), to: today });
  return buildFunnel(metrics, today, days);
}

/** Totals from the dashboard's own tables. */
export async function getTotals(): Promise<{ users: number; projects: number; fixPrsOpen: number; fixPrsMerged: number }> {
  const db = getDb();
  const [u] = await db.select({ n: sql<number>`count(*)::int` }).from(users);
  const [p] = await db.select({ n: sql<number>`count(*)::int` }).from(projects);
  const [f] = await db
    .select({
      open: sql<number>`count(*) filter (where ${fixPrs.status} = 'open')::int`,
      merged: sql<number>`count(*) filter (where ${fixPrs.status} = 'merged')::int`,
    })
    .from(fixPrs);
  return { users: u?.n ?? 0, projects: p?.n ?? 0, fixPrsOpen: f?.open ?? 0, fixPrsMerged: f?.merged ?? 0 };
}

/**
 * Paying customers right now, if the billing area exports countPayingCustomers() from
 * lib/billing/limits.ts. Null when it does not (yet) or when it fails.
 */
export async function payingCustomers(): Promise<number | null> {
  try {
    const billing = (await import("@/lib/billing/limits")) as Record<string, unknown>;
    const fn = billing.countPayingCustomers;
    if (typeof fn !== "function") return null;
    const n = await (fn as () => Promise<unknown>)();
    return typeof n === "number" && Number.isFinite(n) ? n : null;
  } catch {
    return null;
  }
}
