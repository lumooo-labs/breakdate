// Numbers for a client report, from real scans and @breakdate/data. Owner: web-billing-reports.
//
// - Projects: the owner's projects for one client (or all of them).
// - Scans run / projects checked: "done" scans created inside the period.
// - Risks: findings (breaks and changes) in each project's latest done scan up to the period's end,
//   grouped by break date. Dates, titles, sources and confidence come from @breakdate/data now, so
//   a corrected date shows the corrected value.
// - Fixed: fix pull requests merged in the period, from the dashboard's fix_prs table. null (shown
//   as "not tracked") if it cannot be read. Never guessed.
import "server-only";
import { daysBetween, type Finding, type ScanResult } from "@breakdate/core";
import { DATA_AS_OF, getEvent } from "@breakdate/data";
import { and, asc, count, countDistinct, desc, eq, gte, inArray, lt } from "drizzle-orm";
import { getDb } from "@/lib/db";
import { fixPrs, projects, scans } from "@/lib/db/schema";
import { periodBounds, type ReportPeriod } from "./period";
import { summarize } from "./summary";

export interface ReportRisk {
  eventId: string;
  /** ISO date the thing stops working or changes. */
  date: string;
  /** Whole days from today; negative when already past. */
  daysLeft: number;
  /** "OpenAI shuts down gpt-4o" */
  title: string;
  confidence: "official" | "tracker";
  sourceUrl: string | null;
  severity: "breaks" | "changes";
  /** Lines of code affected across the apps. */
  lines: number;
  /** "owner/name" of the apps affected, sorted. */
  apps: string[];
  /** Official replacement, when the vendor names one. */
  replacement: string | null;
}

export interface ReportProject {
  id: string;
  repoFullName: string;
  private: boolean;
  /** ISO date of the latest check up to the period's end, or null. */
  lastCheckedOn: string | null;
  status: "clear" | "at-risk" | "not-checked";
  /** Earliest date among this app's breaking findings. */
  earliestDate: string | null;
  /** Breaking and changing lines in the latest check. */
  lines: number;
}

export interface ReportData {
  today: string;
  dataAsOf: string;
  period: ReportPeriod;
  clientName: string | null;
  projects: ReportProject[];
  projectsChecked: number;
  scansRun: number;
  risks: ReportRisk[];
  fixesMerged: number | null;
  /** Up to 3 upcoming dates, soonest first. */
  nextDates: ReportRisk[];
  summary: string[];
}

export interface BuildReportOptions {
  userId: string;
  /** null: all of the user's projects. */
  clientId: string | null;
  clientName?: string | null;
  period: ReportPeriod;
  today: string;
}

interface EventInfo {
  date: string;
  title: string;
  confidence: "official" | "tracker";
  sourceUrl: string | null;
  replacement: string | null;
}

/** Date, title, source and confidence of a finding's event, from @breakdate/data when it is still listed. */
export function eventInfo(f: Finding): EventInfo {
  const e = getEvent(f.eventId);
  if (e) {
    return {
      date: e.date,
      title: e.title,
      confidence: e.confidence,
      sourceUrl: e.sources[0]?.url ?? null,
      replacement: e.replacements?.[0] ?? null,
    };
  }
  // The event left the dataset after the scan. Keep what the scan recorded, with its link.
  return {
    date: f.date,
    title: f.model ? `${f.model} stops working` : f.message,
    confidence: f.confidence,
    sourceUrl: f.docsUrl ?? null,
    replacement: f.replacement ?? null,
  };
}

function safeDays(today: string, date: string): number {
  try {
    return daysBetween(today, date);
  } catch {
    return 0;
  }
}

/** Group the findings of each app's latest scan into risks by event. Pure; exported for tests. */
export function groupRisks(latest: { repoFullName: string; findings: Finding[] }[], today: string): ReportRisk[] {
  const byEvent = new Map<string, ReportRisk & { appSet: Set<string> }>();
  for (const { repoFullName, findings } of latest) {
    for (const f of findings) {
      if (f.severity !== "breaks" && f.severity !== "changes") continue;
      let r = byEvent.get(f.eventId);
      if (!r) {
        const info = eventInfo(f);
        r = {
          eventId: f.eventId,
          date: info.date,
          daysLeft: safeDays(today, info.date),
          title: info.title,
          confidence: info.confidence,
          sourceUrl: info.sourceUrl,
          severity: f.severity,
          lines: 0,
          apps: [],
          replacement: info.replacement,
          appSet: new Set(),
        };
        byEvent.set(f.eventId, r);
      }
      r.lines += 1;
      r.appSet.add(repoFullName);
      if (f.severity === "breaks") r.severity = "breaks";
    }
  }
  return [...byEvent.values()]
    .map(({ appSet, ...r }) => ({ ...r, apps: [...appSet].sort() }))
    .sort((a, b) => (a.date !== b.date ? (a.date < b.date ? -1 : 1) : a.eventId.localeCompare(b.eventId)));
}

/**
 * Fix pull requests merged in [start, end), from the dashboard's fix_prs table (status "merged";
 * closed_at is set when the merge webhook arrives). null if the table cannot be read, so the report
 * says "not tracked" instead of showing a made-up 0.
 */
export async function countMergedFixPrs(projectIds: string[], start: Date, end: Date): Promise<number | null> {
  if (projectIds.length === 0) return 0;
  try {
    const [row] = await getDb()
      .select({ n: count() })
      .from(fixPrs)
      .where(and(inArray(fixPrs.projectId, projectIds), eq(fixPrs.status, "merged"), gte(fixPrs.closedAt, start), lt(fixPrs.closedAt, end)));
    return row?.n ?? 0;
  } catch {
    return null;
  }
}

export async function buildReport(opts: BuildReportOptions): Promise<ReportData> {
  const { userId, clientId, period, today } = opts;
  const db = getDb();
  const where = clientId === null ? eq(projects.userId, userId) : and(eq(projects.userId, userId), eq(projects.clientId, clientId));
  const projectRows = await db
    .select({ id: projects.id, repoFullName: projects.repoFullName, private: projects.private })
    .from(projects)
    .where(where)
    .orderBy(asc(projects.repoFullName));

  const base = { today, dataAsOf: DATA_AS_OF, period, clientName: opts.clientName ?? null };
  if (projectRows.length === 0) {
    const empty = { ...base, projects: [], projectsChecked: 0, scansRun: 0, risks: [], fixesMerged: null, nextDates: [] };
    return { ...empty, summary: summarize(empty) };
  }

  const ids = projectRows.map((p) => p.id);
  const { start, end } = periodBounds(period);
  const inPeriod = and(inArray(scans.projectId, ids), eq(scans.status, "done"), gte(scans.createdAt, start), lt(scans.createdAt, end));

  const [[counts], latestRows, fixesMerged] = await Promise.all([
    db.select({ runs: count(), checked: countDistinct(scans.projectId) }).from(scans).where(inPeriod),
    db
      .selectDistinctOn([scans.projectId], { projectId: scans.projectId, createdAt: scans.createdAt, result: scans.result })
      .from(scans)
      .where(and(inArray(scans.projectId, ids), eq(scans.status, "done"), lt(scans.createdAt, end)))
      .orderBy(scans.projectId, desc(scans.createdAt)),
    countMergedFixPrs(ids, start, end),
  ]);

  const latestByProject = new Map(latestRows.map((r) => [r.projectId, r]));
  const latest: { repoFullName: string; findings: Finding[] }[] = [];
  const reportProjects: ReportProject[] = projectRows.map((p) => {
    const scan = latestByProject.get(p.id);
    if (!scan) return { id: p.id, repoFullName: p.repoFullName, private: p.private, lastCheckedOn: null, status: "not-checked", earliestDate: null, lines: 0 };
    const result = scan.result as ScanResult | null;
    const findings = (result?.findings ?? []).filter((f) => f.severity === "breaks" || f.severity === "changes");
    latest.push({ repoFullName: p.repoFullName, findings });
    const breakingDates = findings.filter((f) => f.severity === "breaks").map((f) => eventInfo(f).date).sort();
    return {
      id: p.id,
      repoFullName: p.repoFullName,
      private: p.private,
      lastCheckedOn: scan.createdAt.toISOString().slice(0, 10),
      status: findings.length > 0 ? "at-risk" : "clear",
      earliestDate: breakingDates[0] ?? null,
      lines: findings.length,
    };
  });

  const risks = groupRisks(latest, today);
  const data: Omit<ReportData, "summary"> = {
    ...base,
    projects: reportProjects,
    projectsChecked: counts?.checked ?? 0,
    scansRun: counts?.runs ?? 0,
    risks,
    fixesMerged,
    nextDates: risks.filter((r) => r.daysLeft >= 0).slice(0, 3),
  };
  return { ...data, summary: summarize(data) };
}
