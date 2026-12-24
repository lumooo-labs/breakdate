// Database reads and writes for the public checker. Owner: web-checker.
import "server-only";
import { and, desc, eq, gte, isNull, lt, or, sql } from "drizzle-orm";
import type { ManualStep, ScanResult } from "@breakdate/core";
import { getDb } from "@/lib/db";
import {
  checkerRepos,
  checkerScanDetails,
  scans,
  type CheckerArchiveStats,
  type CheckerLookup,
  type CheckerRepo,
  type CheckerScanDetails,
  type Scan,
} from "@/lib/db/schema";

export async function getRepoRow(key: string): Promise<CheckerRepo | null> {
  const [row] = await getDb().select().from(checkerRepos).where(eq(checkerRepos.key, key)).limit(1);
  return row ?? null;
}

/** Remember a lookup result for each key (the typed name and, after a rename, the new name). */
export async function saveLookup(
  keys: readonly string[],
  values: { fullName: string; lookup: CheckerLookup; lookupMessage?: string | null; defaultBranch?: string | null; headSha?: string | null; at: Date },
): Promise<void> {
  const set = {
    fullName: values.fullName,
    lookup: values.lookup,
    lookupMessage: values.lookupMessage ?? null,
    resolvedAt: values.at,
    updatedAt: values.at,
    ...(values.lookup === "ok" ? { defaultBranch: values.defaultBranch ?? null, headSha: values.headSha ?? null } : {}),
  };
  for (const key of new Set(keys)) {
    await getDb()
      .insert(checkerRepos)
      .values({ key, ...set })
      .onConflictDoUpdate({ target: checkerRepos.key, set });
  }
}

/** A finished public scan of this commit with the current dataset, created at or after `since`. */
export async function findCachedScan(fullName: string, sha: string, dataAsOf: string, since: Date): Promise<Scan | null> {
  const [row] = await getDb()
    .select()
    .from(scans)
    .where(
      and(
        isNull(scans.projectId),
        eq(scans.repoFullName, fullName),
        eq(scans.commitSha, sha),
        eq(scans.status, "done"),
        eq(scans.dataAsOf, dataAsOf),
        gte(scans.createdAt, since),
      ),
    )
    .orderBy(desc(scans.createdAt))
    .limit(1);
  return row ?? null;
}

export async function getScanDetails(scanId: string): Promise<CheckerScanDetails | null> {
  const [row] = await getDb().select().from(checkerScanDetails).where(eq(checkerScanDetails.scanId, scanId)).limit(1);
  return row ?? null;
}

/**
 * Newest finished public scan for a lowercase "owner/name" key. Only repos with a checker_repos row
 * (every check writes one) are looked up, so made-up names cost one primary-key read and nothing more.
 * If the row's latest scan is gone (deleted, so latest_scan_id was set to null), the newest other
 * public scan of the repo is used.
 */
export async function latestScanForKey(key: string): Promise<Scan | null> {
  const db = getDb();
  const repo = await getRepoRow(key);
  if (!repo) return null;
  if (repo.latestScanId) {
    const [row] = await db
      .select()
      .from(scans)
      .where(and(eq(scans.id, repo.latestScanId), isNull(scans.projectId), eq(scans.status, "done")))
      .limit(1);
    if (row) return row;
  }
  const [row] = await db
    .select()
    .from(scans)
    .where(and(isNull(scans.projectId), eq(scans.status, "done"), sql`lower(${scans.repoFullName}) = ${key}`))
    .orderBy(desc(scans.createdAt))
    .limit(1);
  return row ?? null;
}

export interface SaveScanInput {
  keys: readonly string[];
  fullName: string;
  commitSha: string;
  defaultBranch: string;
  dataAsOf: string;
  result: ScanResult;
  breakingCount: number;
  fixableCount: number;
  totalFindings: number;
  fix: { diff: string; diffTruncated: boolean; edits: number; filesChanged: number; manual: ManualStep[]; manualTotal: number } | null;
  archive: CheckerArchiveStats;
  at: Date;
}

/** Store a finished public scan, its details, and point the repo rows at it. */
export async function saveScan(input: SaveScanInput): Promise<{ scan: Scan; details: CheckerScanDetails }> {
  return getDb().transaction(async (tx) => {
    const [scan] = await tx
      .insert(scans)
      .values({
        projectId: null,
        repoFullName: input.fullName,
        commitSha: input.commitSha,
        status: "done",
        filesScanned: input.result.filesScanned,
        earliestDate: input.result.earliest?.date ?? null,
        breakingCount: input.breakingCount,
        fixableCount: input.fixableCount,
        result: input.result,
        dataAsOf: input.dataAsOf,
        createdAt: input.at,
      })
      .returning();
    if (!scan) throw new Error("insert into scans returned no row");
    const [details] = await tx
      .insert(checkerScanDetails)
      .values({
        scanId: scan.id,
        defaultBranch: input.defaultBranch,
        diff: input.fix?.diff ?? "",
        diffTruncated: input.fix?.diffTruncated ?? false,
        edits: input.fix?.edits ?? 0,
        filesChanged: input.fix?.filesChanged ?? 0,
        manual: input.fix?.manual ?? [],
        manualTotal: input.fix?.manualTotal ?? 0,
        totalFindings: input.totalFindings,
        archive: input.archive,
        createdAt: input.at,
      })
      .returning();
    if (!details) throw new Error("insert into checker_scan_details returned no row");
    for (const key of new Set(input.keys)) {
      await tx
        .insert(checkerRepos)
        .values({ key, fullName: input.fullName, defaultBranch: input.defaultBranch, headSha: input.commitSha, latestScanId: scan.id, updatedAt: input.at })
        .onConflictDoUpdate({ target: checkerRepos.key, set: { fullName: input.fullName, latestScanId: scan.id, updatedAt: input.at } });
    }
    return { scan, details };
  });
}

/** Remember that this commit is too large, so it is not downloaded again for a day. */
export async function saveTooLarge(keys: readonly string[], fullName: string, sha: string, message: string, at: Date): Promise<void> {
  const set = { tooLargeSha: sha, tooLargeAt: at, tooLargeMessage: message, updatedAt: at };
  for (const key of new Set(keys)) {
    await getDb()
      .insert(checkerRepos)
      .values({ key, fullName, ...set })
      .onConflictDoUpdate({ target: checkerRepos.key, set });
  }
}

/**
 * Claim the right to refresh this repo from a badge request. True for at most one caller per
 * `everySeconds` per repo, across all server instances (one atomic update). Only repos that already
 * have a checker_repos row can be claimed: a badge request never adds a row.
 */
export async function claimBadgeRefresh(key: string, now: Date, everySeconds: number): Promise<boolean> {
  const cutoff = new Date(now.getTime() - everySeconds * 1000);
  const rows = await getDb()
    .update(checkerRepos)
    .set({ badgeRefreshAt: now })
    .where(and(eq(checkerRepos.key, key), or(isNull(checkerRepos.badgeRefreshAt), lt(checkerRepos.badgeRefreshAt, cutoff))))
    .returning({ key: checkerRepos.key });
  return rows.length > 0;
}
