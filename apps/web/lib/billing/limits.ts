// Plan limits, enforced on the server. Owner: web-billing-reports.
//
// - Free: up to 3 public repos. No private repos, no client reports.
// - Care: 10 projects, private repos included, Breakdate-branded client reports.
// - Agency: 50 projects, private repos included, white-label client reports.
// - Fix-now ($19 once): one private repo for 30 days, on top of whatever plan the user has.
//   A pass may name its repo at checkout or later; an unnamed pass covers the first private repo
//   the user adds (call attachFixNowRepo from lib/billing/fixnow.ts when adding it). The pass is
//   locked to its repo on first use, so it never moves on to a second repo.
// - Limits hold after a downgrade too: getProjectWatchStatus and canWatchProject say which
//   projects the current plan covers (oldest first). Scans and fix pull requests run only on those.
//
// The plan comes from the subscriptions table, which the Stripe webhook writes (and the Checkout
// return page, with the same code).
import "server-only";
import { and, asc, count, countDistinct, desc, eq, gt, inArray, isNull, sql } from "drizzle-orm";
import { getDb } from "@/lib/db";
import { projects, purchases, subscriptions, type Purchase, type Subscription } from "@/lib/db/schema";
import { PLANS, type Plan, type PlanId } from "@/lib/site";

export { PLANS };
export type { Plan, PlanId };

/**
 * Stripe statuses that keep the plan on. past_due stays on while Stripe retries the card; Stripe
 * then moves the subscription to canceled or unpaid, which turns it off.
 */
export const ACTIVE_STATUSES = ["active", "trialing", "past_due"] as const;

export function isActiveStatus(status: string): boolean {
  return (ACTIVE_STATUSES as readonly string[]).includes(status);
}

/** Case-insensitive "owner/name" comparison (GitHub names are case-insensitive). */
export function sameRepo(a: string | null | undefined, b: string | null | undefined): boolean {
  return Boolean(a && b && a.toLowerCase() === b.toLowerCase());
}

/** The user's live Care or Agency subscription, Agency first, or null. */
export async function getActiveSubscription(userId: string): Promise<Subscription | null> {
  const rows = await getDb()
    .select()
    .from(subscriptions)
    .where(and(eq(subscriptions.userId, userId), inArray(subscriptions.status, [...ACTIVE_STATUSES])))
    .orderBy(sql`case when ${subscriptions.plan} = 'agency' then 0 else 1 end`, desc(subscriptions.updatedAt))
    .limit(1);
  return rows[0] ?? null;
}

/** Fix-now passes that are paid and not yet expired, soonest to end first. */
export async function getActiveFixNowPasses(userId: string, now: Date = new Date()): Promise<Purchase[]> {
  return getDb()
    .select()
    .from(purchases)
    .where(
      and(
        eq(purchases.userId, userId),
        eq(purchases.kind, "fixnow"),
        eq(purchases.status, "paid"),
        gt(purchases.expiresAt, now),
      ),
    )
    .orderBy(asc(purchases.expiresAt));
}

/** The user's current plan: Agency, Care or Free. Fix-now passes are extras, not a plan. */
export async function getPlan(userId: string): Promise<Plan> {
  const sub = await getActiveSubscription(userId);
  return sub ? PLANS[sub.plan] : PLANS.free;
}

export interface Entitlements {
  plan: Plan;
  subscription: Subscription | null;
  fixNowPasses: Purchase[];
  /** Most projects counted against the plan. Free counts public repos only. */
  projectLimit: number;
  privateRepos: boolean;
  clientReports: Plan["clientReports"];
  whiteLabel: boolean;
}

export async function getEntitlements(userId: string, now: Date = new Date()): Promise<Entitlements> {
  const [subscription, fixNowPasses] = await Promise.all([getActiveSubscription(userId), getActiveFixNowPasses(userId, now)]);
  const plan = subscription ? PLANS[subscription.plan] : PLANS.free;
  return {
    plan,
    subscription,
    fixNowPasses,
    projectLimit: plan.projects,
    privateRepos: plan.privateRepos,
    clientReports: plan.clientReports,
    whiteLabel: plan.clientReports === "white-label",
  };
}

export interface ProjectUsage {
  total: number;
  public: number;
  private: number;
}

export async function getProjectUsage(userId: string): Promise<ProjectUsage> {
  const rows = await getDb()
    .select({ private: projects.private, n: count() })
    .from(projects)
    .where(eq(projects.userId, userId))
    .groupBy(projects.private);
  const priv = rows.find((r) => r.private)?.n ?? 0;
  const pub = rows.find((r) => !r.private)?.n ?? 0;
  return { total: priv + pub, public: pub, private: priv };
}

export interface LimitCheck {
  ok: boolean;
  /** Plain-English reason to show inline when ok is false. */
  reason?: string;
  /**
   * Set when a Fix-now pass makes this private repo allowed. If the pass has no repo yet, call
   * attachFixNowRepo(userId, fixNowPurchaseId, repoFullName) after adding the project.
   */
  fixNowPurchaseId?: string;
}

/**
 * Can this user add one more project? Pass repoFullName for private repos so a Fix-now pass can
 * be matched to it.
 */
export async function canAddProject(
  userId: string,
  project: { private: boolean; repoFullName?: string },
  now: Date = new Date(),
): Promise<LimitCheck> {
  const ent = await getEntitlements(userId, now);
  const { plan } = ent;

  if (project.private && !plan.privateRepos) {
    const passes = ent.fixNowPasses;
    const match = project.repoFullName ? passes.find((p) => sameRepo(p.repoFullName, project.repoFullName)) : undefined;
    const open = passes.find((p) => !p.repoFullName);
    const pass = match ?? open;
    if (pass) return { ok: true, fixNowPurchaseId: pass.id };
    if (passes.length > 0) {
      const named = passes.map((p) => p.repoFullName).filter(Boolean).join(", ");
      return { ok: false, reason: `Your Fix-now pass covers ${named}. A pass covers one private repo. Buy another pass or pick Care.` };
    }
    return { ok: false, reason: `Private repos need Care, Agency or a Fix-now pass. The ${plan.name} plan covers public repos only.` };
  }

  const usage = await getProjectUsage(userId);
  // Free counts public repos only, so a Fix-now private repo does not use up one of the 3.
  const used = plan.privateRepos ? usage.total : usage.public;
  if (used >= plan.projects) {
    const what = plan.privateRepos ? "projects" : "public repos";
    return { ok: false, reason: `The ${plan.name} plan watches up to ${plan.projects} ${what}. Remove one or upgrade.` };
  }
  return { ok: true };
}

/**
 * Does the plan or an active Fix-now pass cover this private repo? Read only: use it for display.
 * Before a scan or fix pull request call canUsePrivateRepo instead, which also locks the pass.
 */
export async function isPrivateRepoCovered(userId: string, repoFullName: string, now: Date = new Date()): Promise<boolean> {
  const ent = await getEntitlements(userId, now);
  return ent.privateRepos || ent.fixNowPasses.some((p) => sameRepo(p.repoFullName, repoFullName));
}

/**
 * May this private repo be scanned and fixed now? True on Care and Agency, or while a Fix-now
 * pass for this repo is active. Call it right before a scan or fix pull request of a private repo:
 * when a Fix-now pass is what allows it, the pass is locked to this repo for good (first use).
 */
export async function canUsePrivateRepo(userId: string, repoFullName: string, now: Date = new Date()): Promise<boolean> {
  const ent = await getEntitlements(userId, now);
  if (ent.privateRepos) return true;
  const pass = ent.fixNowPasses.find((p) => sameRepo(p.repoFullName, repoFullName));
  if (!pass) return false;
  if (pass.lockedAt) return true;
  const locked = await getDb()
    .update(purchases)
    .set({ lockedAt: now })
    .where(
      and(
        eq(purchases.id, pass.id),
        isNull(purchases.lockedAt),
        sql`lower(${purchases.repoFullName}) = lower(${repoFullName})`,
      ),
    )
    .returning({ id: purchases.id });
  if (locked.length > 0) return true;
  // A parallel request locked or renamed the pass in the meantime: trust what is stored now.
  const [current] = await getDb().select({ repoFullName: purchases.repoFullName }).from(purchases).where(eq(purchases.id, pass.id)).limit(1);
  return sameRepo(current?.repoFullName, repoFullName);
}

const PRIVATE_PAUSED =
  "Private repos need Care, Agency or an active Fix-now pass for this repo, so checks of this repo are paused.";

function overLimitReason(plan: Plan): string {
  const what = plan.privateRepos ? "projects" : "public repos";
  return `The ${plan.name} plan watches up to ${plan.projects} ${what}, so checks of this one are paused. Remove another project or upgrade.`;
}

/**
 * Which of the user's projects the current plan covers. Checks and fix pull requests run only on
 * covered projects, so a plan that ends or shrinks stops the extra projects too.
 * - A private repo without Care or Agency: covered while an active Fix-now pass names it.
 * - Every other project counts against the plan's limit, oldest first (Free counts public repos
 *   only). Projects past the limit are paused until the user removes others or upgrades.
 * Keys are project ids. Read only.
 */
export async function getProjectWatchStatus(userId: string, now: Date = new Date()): Promise<Map<string, LimitCheck>> {
  const [ent, rows] = await Promise.all([
    getEntitlements(userId, now),
    getDb()
      .select({ id: projects.id, private: projects.private, repoFullName: projects.repoFullName })
      .from(projects)
      .where(eq(projects.userId, userId))
      .orderBy(asc(projects.createdAt), asc(projects.id)),
  ]);
  const out = new Map<string, LimitCheck>();
  let counted = 0;
  for (const p of rows) {
    if (p.private && !ent.privateRepos) {
      const covered = ent.fixNowPasses.some((pass) => sameRepo(pass.repoFullName, p.repoFullName));
      out.set(p.id, covered ? { ok: true } : { ok: false, reason: PRIVATE_PAUSED });
      continue;
    }
    counted += 1;
    out.set(p.id, counted <= ent.projectLimit ? { ok: true } : { ok: false, reason: overLimitReason(ent.plan) });
  }
  return out;
}

/**
 * May this project be scanned, and get a fix pull request, under the user's current plan? Check it
 * before every scan (Scan now and the weekly cron) and before preparing or opening a fix. For a
 * private repo also call canUsePrivateRepo, which locks a Fix-now pass on first use.
 */
export async function canWatchProject(userId: string, projectId: string, now: Date = new Date()): Promise<LimitCheck> {
  const status = (await getProjectWatchStatus(userId, now)).get(projectId);
  return status ?? { ok: false, reason: "Project not found." };
}

/** Client reports are on Care (Breakdate-branded) and Agency (white-label). */
export async function canUseClientReports(userId: string): Promise<boolean> {
  return (await getPlan(userId)).clientReports !== "none";
}

/** White-label client reports are on the Agency plan only. */
export async function canUseWhiteLabel(userId: string): Promise<boolean> {
  return (await getPlan(userId)).clientReports === "white-label";
}

/** People with a Care or Agency subscription that is on right now (for the admin counts page). */
export async function countPayingCustomers(): Promise<number> {
  const [row] = await getDb()
    .select({ n: countDistinct(subscriptions.userId) })
    .from(subscriptions)
    .where(inArray(subscriptions.status, [...ACTIVE_STATUSES]));
  return row?.n ?? 0;
}

/** Fix-now passes that are paid and not expired, across all users. */
export async function countActiveFixNowPasses(now: Date = new Date()): Promise<number> {
  const [row] = await getDb()
    .select({ n: count() })
    .from(purchases)
    .where(and(eq(purchases.kind, "fixnow"), eq(purchases.status, "paid"), gt(purchases.expiresAt, now)));
  return row?.n ?? 0;
}
