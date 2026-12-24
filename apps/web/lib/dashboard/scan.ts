// Scanning a dashboard project. Owner: web-dashboard.
//
// scanProject(id): open the repo with openProjectRepo (the owner's access is checked with their own
// token first, and a private repo needs a plan by GitHub's answer right now), download the tarball
// for the default branch head, unpack it in memory (lib/repo-files.ts), run scan() from
// @breakdate/core with today's UTC date, store the `scans` row and update the project. Never
// writes to GitHub. Used by Scan now, the first scan after adding, and the weekly rescan alike.
import "server-only";
import { scan, type ScanResult } from "@breakdate/core";
import { DATA_AS_OF } from "@breakdate/data";
import { and, desc, eq, gt } from "drizzle-orm";
import { randomUUID } from "node:crypto";
import { capFindings } from "@/lib/checker/scan-job.mjs";
import { getDb } from "@/lib/db";
import { projects, scans, type Project, type Scan } from "@/lib/db/schema";
import { count, utcDay } from "@/lib/metrics";
import { releaseLease, tryLease } from "./locks";
import { describeRepoError, downloadRepo, openProjectRepo, type RepoDeps } from "./repo";

export interface ScanDeps extends RepoDeps {
  /** ISO date treated as today. Default: the current UTC day. */
  today?: string;
  now?: () => Date;
}

/** Stored findings per scan row, as the public checker stores them (lib/checker/scan-job.mjs capFindings). */
export const MAX_STORED_FINDINGS = 5000;
export const MAX_STORED_PER_EVENT = 100;

/** A scan still "running" after this long is treated as dead, and a new one may start. */
export const RUNNING_TIMEOUT_MS = 10 * 60 * 1000;

/**
 * Counts stored on the scan row, from a core ScanResult. fixableCount covers breaking findings only: the
 * dashboard shows it next to breakingCount, so it must never be the larger one.
 */
export function summarize(result: ScanResult): { breakingCount: number; fixableCount: number; earliestDate: string | null } {
  let breakingCount = 0;
  let fixableCount = 0;
  for (const f of result.findings) {
    if (f.severity !== "breaks") continue;
    breakingCount++;
    if (f.fixable) fixableCount++;
  }
  return { breakingCount, fixableCount, earliestDate: result.earliest?.date ?? null };
}

function missing(): Scan {
  return {
    id: randomUUID(),
    projectId: null,
    repoFullName: "",
    commitSha: null,
    status: "error",
    filesScanned: 0,
    earliestDate: null,
    breakingCount: 0,
    fixableCount: 0,
    result: null,
    dataAsOf: null,
    error: "Project not found.",
    createdAt: new Date(),
  };
}

/** Scan one project now and return the stored row. A missing project returns an unsaved error row. */
export async function scanProject(projectId: string, deps: ScanDeps = {}): Promise<Scan> {
  const db = getDb();
  const now = deps.now ?? (() => new Date());
  const [project] = await db.select().from(projects).where(eq(projects.id, projectId)).limit(1);
  if (!project) return missing();

  // One scan at a time per project: a lease, so two requests at the same moment cannot both start.
  const leaseKey = `scan:${project.id}`;
  const lease = await tryLease(leaseKey, RUNNING_TIMEOUT_MS / 1000);
  const freshRunning = async () => {
    const [running] = await db
      .select()
      .from(scans)
      .where(and(eq(scans.projectId, project.id), eq(scans.status, "running"), gt(scans.createdAt, new Date(now().getTime() - RUNNING_TIMEOUT_MS))))
      .orderBy(desc(scans.createdAt))
      .limit(1);
    return running ?? null;
  };
  if (!lease) {
    return (await freshRunning()) ?? { ...missing(), projectId: project.id, repoFullName: project.repoFullName, status: "running", error: null };
  }

  try {
    // A running row with no lease comes from a server that started it before leases existed.
    const running = await freshRunning();
    if (running) return running;
    return await runScan(project, deps, now);
  } finally {
    await releaseLease(leaseKey, lease).catch(() => {});
  }
}

async function runScan(project: Project, deps: ScanDeps, now: () => Date): Promise<Scan> {
  const db = getDb();
  const [row] = await db
    .insert(scans)
    .values({ projectId: project.id, repoFullName: project.repoFullName, status: "running", dataAsOf: DATA_AS_OF })
    .returning();
  if (!row) throw new Error("Could not store the scan.");
  // Claim the project for this week before the slow part: if this run is killed mid-scan (a repo
  // that takes longer than the function may run), the weekly job does not pick it first again
  // every hour.
  await db.update(projects).set({ lastScanAt: now() }).where(eq(projects.id, project.id));

  try {
    const { client, head } = await openProjectRepo(project, { ...deps, now });
    const snapshot = await downloadRepo(client, head.fullName, head.headSha);
    const today = deps.today ?? utcDay(now());
    const full = scan(snapshot.files, { today });
    // Counts come from the whole scan; the stored list is capped (every event keeps its earliest
    // lines), so one repo with thousands of model IDs cannot store a huge JSON row.
    const counts = summarize(full);
    const result: ScanResult = { ...full, findings: capFindings(full.findings, MAX_STORED_FINDINGS, MAX_STORED_PER_EVENT) };
    const [saved] = await db
      .update(scans)
      .set({
        status: "done",
        repoFullName: head.fullName,
        commitSha: head.headSha,
        filesScanned: result.filesScanned,
        result,
        ...counts,
        error: null,
      })
      .where(eq(scans.id, row.id))
      .returning();
    const update = projectUpdate(project, head, now());
    try {
      await db.update(projects).set(update).where(eq(projects.id, project.id));
    } catch {
      // The new name is already another project of this user: keep the old name.
      const { repoFullName: _skip, ...rest } = update;
      void _skip;
      await db.update(projects).set(rest).where(eq(projects.id, project.id));
    }
    await count("scan_run");
    return saved ?? row;
  } catch (err) {
    const { message } = describeRepoError(err);
    if (!(err instanceof Error) || (err.name !== "RepoAccessError" && err.name !== "GitHubApiError")) {
      console.error("[breakdate] scan failed:", err instanceof Error ? err.name : "unknown error");
    }
    const [saved] = await db.update(scans).set({ status: "error", error: message }).where(eq(scans.id, row.id)).returning();
    await db.update(projects).set({ lastScanAt: now() }).where(eq(projects.id, project.id));
    return saved ?? { ...row, status: "error", error: message };
  }
}

function projectUpdate(project: Project, head: { repoId: number; fullName: string; private: boolean; defaultBranch: string }, at: Date) {
  // lastScanAt was already set when the scan started; setting it again marks when it finished.
  return {
    lastScanAt: at,
    defaultBranch: head.defaultBranch,
    repoId: project.repoId ?? head.repoId,
    // Follow a rename, and a change of visibility, as GitHub reports them.
    repoFullName: head.fullName,
    private: head.private,
  };
}
