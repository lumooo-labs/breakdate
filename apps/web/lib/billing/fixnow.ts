// Fix-now passes: one private repo for 30 days. Owner: web-billing-reports.
//
// A pass names its repo at checkout, on the billing page, or when the first private repo is added.
// It is locked to that repo the first time it is used:
// - when the repo is added to the dashboard (attachFixNowRepo, called by the dashboard), or
// - when a scan or fix pull request runs for it (canUsePrivateRepo in ./limits).
// After that the repo cannot change, and removing the project does not free it. Before the first
// use the owner may still fix a typo on the billing page (chooseFixNowRepo).
import "server-only";
import { and, eq, isNull, or, sql } from "drizzle-orm";
import { getDb } from "@/lib/db";
import { projects, purchases, type Purchase } from "@/lib/db/schema";
import { PLANS } from "@/lib/site";
import { getActiveFixNowPasses, sameRepo } from "./limits";
import { parseRepoFullName } from "./repo";

/** How long a Fix-now pass lasts. */
export const FIXNOW_DAYS = PLANS.fixnow.days ?? 30;

export function fixNowExpiry(paidAt: Date): Date {
  return new Date(paidAt.getTime() + FIXNOW_DAYS * 86_400_000);
}

export interface AttachResult {
  ok: boolean;
  reason?: string;
  repoFullName?: string;
  /** True when the pass is now tied to repoFullName for good. */
  locked?: boolean;
}

/** Inline message when someone tries to move a pass that was already used. */
export function lockedPassReason(repoFullName: string | null): string {
  return `This pass was used for ${repoFullName ?? "another repo"}, so it stays with that repo. A pass covers one private repo. Buy another pass or pick Care.`;
}

/**
 * Name the private repo an active Fix-now pass covers, and lock the pass to it. The dashboard
 * calls this when it adds the repo as a project. Fails if the pass is already locked to another repo.
 */
export async function attachFixNowRepo(userId: string, purchaseId: string, repoInput: string, now: Date = new Date()): Promise<AttachResult> {
  return setPassRepo(userId, purchaseId, repoInput, { lock: true, now });
}

/**
 * Pick or change the repo of a pass that has not been used yet, without locking it (the billing
 * page). Refused once the pass is locked, or while a project for its current repo exists.
 */
export async function chooseFixNowRepo(userId: string, purchaseId: string, repoInput: string, now: Date = new Date()): Promise<AttachResult> {
  return setPassRepo(userId, purchaseId, repoInput, { lock: false, now });
}

async function hasProjectFor(userId: string, repoFullName: string): Promise<boolean> {
  const [row] = await getDb()
    .select({ id: projects.id })
    .from(projects)
    .where(and(eq(projects.userId, userId), sql`lower(${projects.repoFullName}) = lower(${repoFullName})`))
    .limit(1);
  return Boolean(row);
}

async function setPassRepo(
  userId: string,
  purchaseId: string,
  repoInput: string,
  opts: { lock: boolean; now: Date },
): Promise<AttachResult> {
  const repo = parseRepoFullName(repoInput);
  if (!repo) return { ok: false, reason: "Enter the repo as owner/name, for example acme/shop." };

  const passes = await getActiveFixNowPasses(userId, opts.now);
  const pass: Purchase | undefined = passes.find((p) => p.id === purchaseId);
  if (!pass) return { ok: false, reason: "This Fix-now pass has ended or is not yours." };

  const same = sameRepo(pass.repoFullName, repo);
  if (!same) {
    if (pass.lockedAt) return { ok: false, reason: lockedPassReason(pass.repoFullName) };
    if (passes.some((p) => p.id !== pass.id && sameRepo(p.repoFullName, repo))) {
      return { ok: false, reason: `Another active pass already covers ${repo}.` };
    }
    if (pass.repoFullName && (await hasProjectFor(userId, pass.repoFullName))) {
      return { ok: false, reason: `This pass covers ${pass.repoFullName}, which is in your dashboard. A pass covers one private repo.` };
    }
  }
  if (same && (pass.lockedAt || !opts.lock)) {
    return { ok: true, repoFullName: pass.repoFullName!, locked: Boolean(pass.lockedAt) };
  }

  // The where clause makes this safe against a parallel request that locked the pass meanwhile:
  // a locked pass is only ever written again with its own repo.
  const rows = await getDb()
    .update(purchases)
    .set({ repoFullName: same ? pass.repoFullName : repo, ...(opts.lock ? { lockedAt: opts.now } : {}) })
    .where(
      and(
        eq(purchases.id, pass.id),
        eq(purchases.userId, userId),
        or(isNull(purchases.lockedAt), sql`lower(${purchases.repoFullName}) = lower(${repo})`),
      ),
    )
    .returning({ repoFullName: purchases.repoFullName, lockedAt: purchases.lockedAt });
  const row = rows[0];
  if (!row) return { ok: false, reason: lockedPassReason(pass.repoFullName) };
  return { ok: true, repoFullName: row.repoFullName ?? repo, locked: row.lockedAt !== null };
}
