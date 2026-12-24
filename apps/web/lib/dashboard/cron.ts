// Weekly rescans in batches, then the day's project email alerts. Owner: web-dashboard.
//
// The route runs every hour. Each run picks projects not scanned for 6 days and scans them one at
// a time, stopping at the batch size or the time budget. So each project is rescanned about every
// 6 days, and the load spreads over the week instead of piling up on one day.
//
// Fair order, so many projects from one account (or many free accounts) cannot push others out:
// 1. accounts with a live Care or Agency subscription first,
// 2. then round robin across accounts: every account's oldest due project before anyone's second,
// 3. at most MAX_PER_USER projects per account per run, oldest scan first (never scanned first).
// Each project is claimed (last_scan_at set) before it is scanned, so two overlapping runs never
// scan the same project, and a repo that cannot finish inside the function's time limit is not
// picked first again on every run.
import "server-only";
import { and, asc, desc, eq, isNotNull, isNull, lt, lte, or, sql } from "drizzle-orm";
import { ACTIVE_STATUSES } from "@/lib/billing/limits";
import { getDb } from "@/lib/db";
import { projects, subscriptions } from "@/lib/db/schema";
import { sendProjectAlerts, type ProjectAlertsSummary } from "./alerts";
import { scanProject, type ScanDeps } from "./scan";

export const RESCAN_AFTER_MS = 6 * 86_400_000;
/** Most projects of one account scanned in one run. */
export const MAX_PER_USER = 5;

export interface CronOptions {
  batchSize?: number;
  /** Stop starting new scans after this long. */
  budgetMs?: number;
  now?: () => Date;
  deps?: ScanDeps;
  /** Run the project email alerts after the scans. Default true. */
  alerts?: boolean;
}

export interface CronResult {
  scanned: number;
  failed: number;
  /** Projects still due after this run. */
  remaining: number;
  alerts?: ProjectAlertsSummary;
}

function dueWhere(now: Date) {
  const cutoff = new Date(now.getTime() - RESCAN_AFTER_MS);
  return and(
    // A private repo without the app cannot be read. A public one can, through the public API.
    or(isNotNull(projects.installationId), sql`${projects.private} = false`),
    or(isNull(projects.lastScanAt), lt(projects.lastScanAt, cutoff)),
  );
}

/** The projects to scan in this run, in the fair order described at the top. */
export async function pickDueProjects(now: Date, batchSize: number, perUser = MAX_PER_USER): Promise<string[]> {
  const db = getDb();
  const ranked = db
    .select({
      id: projects.id,
      lastScanAt: projects.lastScanAt,
      createdAt: projects.createdAt,
      rn: sql<number>`row_number() over (partition by ${projects.userId} order by ${projects.lastScanAt} asc nulls first, ${projects.createdAt} asc)`.as("rn"),
      // Written with explicit table names: drizzle leaves columns unqualified inside a subquery,
      // which would turn this into "user_id" = "user_id" (always true).
      paying: sql<boolean>`exists (select 1 from ${subscriptions} as s where s.user_id = ${sql.raw('"projects"."user_id"')} and s.status in (${sql.join(
        ACTIVE_STATUSES.map((v) => sql`${v}`),
        sql`, `,
      )}))`.as("paying"),
    })
    .from(projects)
    .where(dueWhere(now))
    .as("ranked");
  const rows = await db
    .select({ id: ranked.id })
    .from(ranked)
    .where(lte(ranked.rn, perUser))
    .orderBy(desc(ranked.paying), asc(ranked.rn), sql`${ranked.lastScanAt} asc nulls first`, asc(ranked.createdAt))
    .limit(batchSize);
  return rows.map((r) => r.id);
}

/** Set last_scan_at if the project is still due. False when another run took it first. */
async function claim(projectId: string, now: Date): Promise<boolean> {
  const rows = await getDb()
    .update(projects)
    .set({ lastScanAt: now })
    .where(and(eq(projects.id, projectId), dueWhere(now)))
    .returning({ id: projects.id });
  return rows.length > 0;
}

export async function scanDueProjects(opts: CronOptions = {}): Promise<CronResult> {
  const now = opts.now ?? (() => new Date());
  const started = Date.now();
  const batchSize = opts.batchSize ?? 25;
  const budgetMs = opts.budgetMs ?? 240_000;
  const db = getDb();
  const due = await pickDueProjects(now(), batchSize);
  let scanned = 0;
  let failed = 0;
  for (const id of due) {
    if (Date.now() - started > budgetMs) break;
    if (!(await claim(id, now()))) continue;
    const result = await scanProject(id, { ...opts.deps, now });
    if (result.status === "done") scanned++;
    else failed++;
  }
  const [left] = await db.select({ n: sql<number>`count(*)::int` }).from(projects).where(dueWhere(now()));
  const out: CronResult = { scanned, failed, remaining: left?.n ?? 0 };
  if (opts.alerts !== false) out.alerts = await sendProjectAlerts({ now: now() });
  return out;
}
