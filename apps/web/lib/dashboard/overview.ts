// Read models for the dashboard pages. Owner: web-dashboard.
// Every query is scoped to the user id passed in.
import "server-only";
import { daysBetween } from "@breakdate/core";
import { DATA_AS_OF } from "@breakdate/data";
import { and, desc, eq, inArray } from "drizzle-orm";
import { getDb } from "@/lib/db";
import { clients, fixPrs, projects, scans, type AccessStatus, type FixPr, type Project, type Scan } from "@/lib/db/schema";
import { getProjectWatchStatus, type LimitCheck } from "@/lib/billing/limits";
import { accessStatuses } from "./access";
import { RUNNING_TIMEOUT_MS } from "./scan";

export type ProjectState = "no-access" | "not-scanned" | "scanning" | "error" | "breaks" | "changes" | "safe";

export interface ProjectRow {
  project: Project;
  clientName: string | null;
  /** Newest scan of any status. */
  latest: Scan | null;
  /** Newest finished scan: the numbers shown come from it. */
  lastDone: Scan | null;
  state: ProjectState;
  openFixPrs: number;
  /** Outcome of the last check of the owner's access (lib/dashboard/access.ts). Null: not checked yet. */
  access: AccessStatus | null;
  /**
   * Why the plan pauses this project (over the project limit after a downgrade, or a private repo no
   * plan covers), from lib/billing/limits.ts getProjectWatchStatus. Null: the plan covers it.
   */
  pausedReason: string | null;
}

export interface ClientGroup {
  /** Null for projects without a client. */
  clientName: string | null;
  rows: ProjectRow[];
}

/**
 * What to show for a project, from its newest scans. Pure.
 * A private repo without the app, or whose owner failed the last access check, is "no-access"
 * (paused). A public repo can still be scanned through the public API, so it shows its scan state
 * (it cannot get fix pull requests then).
 */
export function projectState(
  project: Pick<Project, "installationId" | "private">,
  latest: Scan | null,
  lastDone: Scan | null,
  now: Date = new Date(),
  access: AccessStatus | null = null,
): ProjectState {
  if (latest && (latest.status === "running" || latest.status === "queued") && now.getTime() - latest.createdAt.getTime() < RUNNING_TIMEOUT_MS) {
    return "scanning";
  }
  if (!project.installationId && project.private) return "no-access";
  if (project.private && access !== null && access !== "ok") return "no-access";
  if (!latest) return "not-scanned";
  if (latest.status === "error") return "error";
  if (!lastDone) return "not-scanned";
  if (lastDone.breakingCount > 0) return "breaks";
  if ((lastDone.result?.findings.length ?? 0) > 0) return "changes";
  return "safe";
}

async function latestScans(projectIds: string[], onlyDone: boolean): Promise<Map<string, Scan>> {
  if (projectIds.length === 0) return new Map();
  const where = onlyDone ? and(inArray(scans.projectId, projectIds), eq(scans.status, "done")) : inArray(scans.projectId, projectIds);
  const rows = await getDb()
    .selectDistinctOn([scans.projectId])
    .from(scans)
    .where(where)
    .orderBy(scans.projectId, desc(scans.createdAt));
  return new Map(rows.filter((r) => r.projectId).map((r) => [r.projectId!, r]));
}

/** Every project of the user with its newest scans and open fix pull requests. */
export async function listProjectRows(userId: string, now: Date = new Date()): Promise<ProjectRow[]> {
  const db = getDb();
  const rows = await db
    .select({ project: projects, clientName: clients.name })
    .from(projects)
    .leftJoin(clients, and(eq(clients.id, projects.clientId), eq(clients.userId, userId)))
    .where(eq(projects.userId, userId))
    .orderBy(projects.repoFullName);
  const ids = rows.map((r) => r.project.id);
  const [latest, done, prs, access] = await Promise.all([
    latestScans(ids, false),
    latestScans(ids, true),
    ids.length
      ? db
          .select({ projectId: fixPrs.projectId })
          .from(fixPrs)
          .where(and(inArray(fixPrs.projectId, ids), eq(fixPrs.status, "open")))
      : Promise.resolve([] as { projectId: string }[]),
    accessStatuses(ids),
  ]);
  const watch = ids.length ? await getProjectWatchStatus(userId, now) : new Map<string, LimitCheck>();
  const openByProject = new Map<string, number>();
  for (const p of prs) openByProject.set(p.projectId, (openByProject.get(p.projectId) ?? 0) + 1);
  return rows.map(({ project, clientName }) => {
    const l = latest.get(project.id) ?? null;
    const d = done.get(project.id) ?? null;
    const a = access.get(project.id) ?? null;
    const w = watch.get(project.id);
    return {
      project,
      clientName,
      latest: l,
      lastDone: d,
      state: projectState(project, l, d, now, a),
      openFixPrs: openByProject.get(project.id) ?? 0,
      access: a,
      pausedReason: w && !w.ok ? (w.reason ?? "Paused: over your plan.") : null,
    };
  });
}

/** Group rows by client name (A to Z), projects without a client last. Inside a group: earliest break first. */
export function groupByClient(rows: ProjectRow[]): ClientGroup[] {
  const map = new Map<string | null, ProjectRow[]>();
  for (const r of rows) {
    const key = r.clientName ?? null;
    const list = map.get(key) ?? [];
    list.push(r);
    map.set(key, list);
  }
  const byDate = (a: ProjectRow, b: ProjectRow) => {
    const da = a.lastDone?.earliestDate ?? "9999-12-31";
    const db = b.lastDone?.earliestDate ?? "9999-12-31";
    return da === db ? a.project.repoFullName.localeCompare(b.project.repoFullName) : da < db ? -1 : 1;
  };
  const groups = [...map.entries()].map(([clientName, list]) => ({ clientName, rows: list.sort(byDate) }));
  return groups.sort((a, b) => (a.clientName === null ? 1 : b.clientName === null ? -1 : a.clientName.localeCompare(b.clientName)));
}

export interface Earliest {
  date: string;
  /** Every event that breaks on that date across the projects, in first-seen order. */
  eventIds: string[];
  projects: number;
}

/** The earliest break date across all projects, the events behind it, and how many projects break on it. */
export function earliestAcross(rows: ProjectRow[]): Earliest | null {
  let best: Earliest | null = null;
  for (const r of rows) {
    const date = r.lastDone?.earliestDate;
    if (!date) continue;
    const eventId = r.lastDone?.result?.earliest?.eventId ?? null;
    if (!best || date < best.date) best = { date, eventIds: eventId ? [eventId] : [], projects: 1 };
    else if (date === best.date) {
      best.projects++;
      if (eventId && !best.eventIds.includes(eventId)) best.eventIds.push(eventId);
    }
  }
  return best;
}

/**
 * Projects that count against the plan, as lib/billing/limits.ts counts them: every project on a
 * plan with private repos, public repos only on Free (a Fix-now private repo does not use a slot).
 */
export function projectsUsed(rows: Pick<ProjectRow, "project">[], plan: { privateRepos: boolean }): number {
  return plan.privateRepos ? rows.length : rows.filter((r) => !r.project.private).length;
}

/** Days from today to the date, or null if either is not an ISO date. */
export function safeDaysLeft(today: string, date: string | null | undefined): number | null {
  if (!date) return null;
  try {
    return daysBetween(today, date);
  } catch {
    return null;
  }
}

/** True when a scan used an older copy of the dataset than this server has. */
export function scannedWithOldData(scan: Pick<Scan, "dataAsOf"> | null): boolean {
  return Boolean(scan?.dataAsOf && scan.dataAsOf !== DATA_AS_OF);
}

export interface ProjectDetail {
  row: ProjectRow;
  fixPrs: FixPr[];
}

/** One project of this user with its scans and fix pull requests, or null. */
export async function getProjectDetail(userId: string, projectId: string, now: Date = new Date()): Promise<ProjectDetail | null> {
  const db = getDb();
  const [found] = await db
    .select({ project: projects, clientName: clients.name })
    .from(projects)
    .leftJoin(clients, and(eq(clients.id, projects.clientId), eq(clients.userId, userId)))
    .where(and(eq(projects.id, projectId), eq(projects.userId, userId)))
    .limit(1);
  if (!found) return null;
  const [latest, done, prs, access, watch] = await Promise.all([
    latestScans([found.project.id], false),
    latestScans([found.project.id], true),
    db.select().from(fixPrs).where(eq(fixPrs.projectId, found.project.id)).orderBy(desc(fixPrs.createdAt)).limit(20),
    accessStatuses([found.project.id]),
    getProjectWatchStatus(userId, now),
  ]);
  const w = watch.get(found.project.id);
  const pausedReason = w && !w.ok ? (w.reason ?? "Paused: over your plan.") : null;
  const l = latest.get(found.project.id) ?? null;
  const d = done.get(found.project.id) ?? null;
  const openFixPrs = prs.filter((p) => p.status === "open").length;
  const a = access.get(found.project.id) ?? null;
  return {
    row: { project: found.project, clientName: found.clientName, latest: l, lastDone: d, state: projectState(found.project, l, d, now, a), openFixPrs, access: a, pausedReason },
    fixPrs: prs,
  };
}
