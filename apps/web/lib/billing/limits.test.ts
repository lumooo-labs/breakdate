import { describe, expect, it } from "vitest";
import { projects } from "@/lib/db/schema";
import { useTestDb } from "@/test/helpers/db";
import { attachFixNowRepo } from "./fixnow";
import { foundingSeatsLeft, foundingSeatsTaken, reservationCount } from "./founding";
import {
  canAddProject,
  canUseClientReports,
  countActiveFixNowPasses,
  countPayingCustomers,
  canUsePrivateRepo,
  canUseWhiteLabel,
  getEntitlements,
  getPlan,
} from "./limits";
import { parseRepoFullName } from "./repo";
import { giveFixNow, giveSubscription, makeUser } from "./test-helpers";

const t = useTestDb();

async function addProjects(userId: string, n: number, isPrivate = false, prefix = "acme/app") {
  for (let i = 0; i < n; i++) {
    await t.db.insert(projects).values({ userId, repoFullName: `${prefix}-${isPrivate ? "p" : "o"}${i}`, private: isPrivate });
  }
}

describe("free plan", () => {
  it("allows 3 public repos and no private repos", async () => {
    const user = await makeUser(t.db);
    expect((await getPlan(user.id)).id).toBe("free");
    await addProjects(user.id, 2);
    expect(await canAddProject(user.id, { private: false })).toEqual({ ok: true });
    await addProjects(user.id, 1, false, "acme/more");
    const full = await canAddProject(user.id, { private: false });
    expect(full.ok).toBe(false);
    expect(full.reason).toContain("up to 3 public repos");
    const priv = await canAddProject(user.id, { private: true, repoFullName: "acme/secret" });
    expect(priv.ok).toBe(false);
    expect(priv.reason).toContain("Fix-now");
  });

  it("has no client reports and no white-label", async () => {
    const user = await makeUser(t.db);
    expect(await canUseClientReports(user.id)).toBe(false);
    expect(await canUseWhiteLabel(user.id)).toBe(false);
  });
});

describe("care and agency", () => {
  it("care: 10 projects including private, branded reports, no white-label", async () => {
    const user = await makeUser(t.db);
    await giveSubscription(t.db, user.id, { plan: "care" });
    expect((await getPlan(user.id)).id).toBe("care");
    await addProjects(user.id, 6);
    await addProjects(user.id, 3, true);
    expect(await canAddProject(user.id, { private: true, repoFullName: "acme/x" })).toEqual({ ok: true });
    await addProjects(user.id, 1, true, "acme/last");
    const full = await canAddProject(user.id, { private: false });
    expect(full).toMatchObject({ ok: false });
    expect(full.reason).toContain("up to 10 projects");
    expect(await canUseClientReports(user.id)).toBe(true);
    expect(await canUseWhiteLabel(user.id)).toBe(false);
  });

  it("agency: 50 projects and white-label", async () => {
    const user = await makeUser(t.db);
    await giveSubscription(t.db, user.id, { plan: "agency" });
    await addProjects(user.id, 49, true);
    expect((await canAddProject(user.id, { private: true })).ok).toBe(true);
    await addProjects(user.id, 1, false, "acme/fifty");
    expect((await canAddProject(user.id, { private: false })).ok).toBe(false);
    expect(await canUseWhiteLabel(user.id)).toBe(true);
    const ent = await getEntitlements(user.id);
    expect(ent).toMatchObject({ projectLimit: 50, privateRepos: true, whiteLabel: true, clientReports: "white-label" });
  });

  it("past_due keeps the plan while Stripe retries; canceled and unpaid fall back to free", async () => {
    const user = await makeUser(t.db);
    const sub = await giveSubscription(t.db, user.id, { plan: "agency", status: "past_due" });
    expect((await getPlan(user.id)).id).toBe("agency");
    for (const status of ["canceled", "unpaid", "incomplete_expired", "paused"]) {
      const { subscriptions } = await import("@/lib/db/schema");
      const { eq } = await import("drizzle-orm");
      await t.db.update(subscriptions).set({ status }).where(eq(subscriptions.id, sub.id));
      expect((await getPlan(user.id)).id).toBe("free");
    }
  });

  it("picks agency when a user has both", async () => {
    const user = await makeUser(t.db);
    await giveSubscription(t.db, user.id, { plan: "care" });
    await giveSubscription(t.db, user.id, { plan: "agency" });
    expect((await getPlan(user.id)).id).toBe("agency");
  });
});

describe("fix-now passes", () => {
  const now = new Date("2026-12-22T12:00:00Z");

  it("an active pass allows its one private repo, and it does not use a free public slot", async () => {
    const user = await makeUser(t.db);
    const pass = await giveFixNow(t.db, user.id, { paidAt: new Date("2026-12-20T00:00:00Z"), repoFullName: "Acme/Shop" });
    const ok = await canAddProject(user.id, { private: true, repoFullName: "acme/shop" }, now);
    expect(ok).toEqual({ ok: true, fixNowPurchaseId: pass.id });
    const other = await canAddProject(user.id, { private: true, repoFullName: "acme/other" }, now);
    expect(other.ok).toBe(false);
    expect(other.reason).toContain("Acme/Shop");
    expect(await canUsePrivateRepo(user.id, "acme/shop", now)).toBe(true);
    expect(await canUsePrivateRepo(user.id, "acme/other", now)).toBe(false);

    await t.db.insert(projects).values({ userId: user.id, repoFullName: "Acme/Shop", private: true });
    await addProjects(user.id, 2);
    expect((await canAddProject(user.id, { private: false }, now)).ok).toBe(true);
  });

  it("expires after 30 days", async () => {
    const user = await makeUser(t.db);
    await giveFixNow(t.db, user.id, { paidAt: new Date("2026-11-20T00:00:00Z"), repoFullName: "acme/shop" });
    // Paid 20 Nov, so the pass ended on 20 Dec.
    expect((await canAddProject(user.id, { private: true, repoFullName: "acme/shop" }, now)).ok).toBe(false);
    expect(await canUsePrivateRepo(user.id, "acme/shop", now)).toBe(false);
    const day29 = new Date("2026-12-19T23:59:00Z");
    expect(await canUsePrivateRepo(user.id, "acme/shop", day29)).toBe(true);
  });

  it("a refunded pass allows nothing", async () => {
    const user = await makeUser(t.db);
    await giveFixNow(t.db, user.id, { paidAt: new Date("2026-12-20T00:00:00Z"), repoFullName: "acme/shop", status: "refunded" });
    expect(await canUsePrivateRepo(user.id, "acme/shop", now)).toBe(false);
  });

  it("an unnamed pass covers the first private repo, then is attached to it", async () => {
    const user = await makeUser(t.db);
    const pass = await giveFixNow(t.db, user.id, { paidAt: new Date("2026-12-21T00:00:00Z") });
    const check = await canAddProject(user.id, { private: true, repoFullName: "acme/shop" }, now);
    expect(check).toEqual({ ok: true, fixNowPurchaseId: pass.id });
    expect(await attachFixNowRepo(user.id, pass.id, "https://github.com/acme/shop", now)).toEqual({ ok: true, repoFullName: "acme/shop", locked: true });
    expect((await canAddProject(user.id, { private: true, repoFullName: "acme/other" }, now)).ok).toBe(false);
  });

  it("can be renamed until its repo is in the dashboard", async () => {
    const user = await makeUser(t.db);
    const pass = await giveFixNow(t.db, user.id, { paidAt: new Date("2026-12-21T00:00:00Z"), repoFullName: "acme/typo" });
    expect((await attachFixNowRepo(user.id, pass.id, "acme/shop", now)).ok).toBe(true);
    await t.db.insert(projects).values({ userId: user.id, repoFullName: "acme/shop", private: true });
    const locked = await attachFixNowRepo(user.id, pass.id, "acme/other", now);
    expect(locked.ok).toBe(false);
    expect(locked.reason).toContain("acme/shop");
    expect((await attachFixNowRepo(user.id, pass.id, "not a repo", now)).ok).toBe(false);
  });

  it("another user's pass cannot be attached", async () => {
    const owner = await makeUser(t.db, "owner");
    const other = await makeUser(t.db, "other");
    const pass = await giveFixNow(t.db, owner.id, { paidAt: new Date("2026-12-21T00:00:00Z") });
    expect((await attachFixNowRepo(other.id, pass.id, "acme/shop", now)).ok).toBe(false);
  });

  it("is pointless on Care: private repos are already covered", async () => {
    const user = await makeUser(t.db);
    await giveSubscription(t.db, user.id, { plan: "care" });
    expect(await canAddProject(user.id, { private: true, repoFullName: "acme/x" }, now)).toEqual({ ok: true });
  });
});

describe("founding seats", () => {
  it("is 50 minus every subscription that ever went live on the founding price: cancelling keeps the seat taken (CH-12)", async () => {
    expect(await foundingSeatsLeft()).toBe(50);
    const a = await makeUser(t.db, "a");
    const b = await makeUser(t.db, "b");
    const c = await makeUser(t.db, "c");
    const d = await makeUser(t.db, "d");
    const claimed = new Date("2026-12-01T00:00:00Z");
    await giveSubscription(t.db, a.id, { founding: true, status: "active", foundingClaimedAt: claimed });
    await giveSubscription(t.db, b.id, { founding: true, status: "past_due", foundingClaimedAt: claimed });
    // c cancelled the founding plan, then came back at the normal price: still one seat.
    await giveSubscription(t.db, c.id, { founding: true, status: "canceled", foundingClaimedAt: claimed });
    await giveSubscription(t.db, c.id, { founding: false, status: "active" });
    // d moved to Agency: no longer on the founding price, but the seat stays taken.
    await giveSubscription(t.db, d.id, { plan: "agency", founding: false, status: "active", foundingClaimedAt: claimed });
    expect(await foundingSeatsTaken()).toBe(4);
    expect(await foundingSeatsLeft()).toBe(46);
  });

  it("a founding subscription that never went live holds no seat", async () => {
    const a = await makeUser(t.db, "a");
    await giveSubscription(t.db, a.id, { founding: true, status: "incomplete_expired" });
    expect(await foundingSeatsLeft()).toBe(50);
  });

  it("never goes below zero", async () => {
    for (let i = 0; i < 52; i++) {
      const u = await makeUser(t.db, `f${i}`);
      await giveSubscription(t.db, u.id, { founding: true });
    }
    expect(await foundingSeatsLeft()).toBe(0);
  });
});

describe("parseRepoFullName", () => {
  it("accepts owner/name and github links, rejects the rest", () => {
    expect(parseRepoFullName("acme/shop")).toBe("acme/shop");
    expect(parseRepoFullName(" https://github.com/Acme/shop.git/ ")).toBe("Acme/shop");
    for (const bad of ["", "acme", "acme/shop/extra", "-acme/shop", "acme/..", "acme/sh op", "https://gitlab.com/a/b", 5]) {
      expect(parseRepoFullName(bad)).toBeNull();
    }
  });
});

describe("counts for the admin and licence-keys pages", () => {
  it("counts paying customers, active Fix-now passes and unrefunded reservations", async () => {
    const a = await makeUser(t.db, "a");
    const b = await makeUser(t.db, "b");
    await giveSubscription(t.db, a.id, { status: "active" });
    await giveSubscription(t.db, a.id, { status: "past_due", plan: "agency" });
    await giveSubscription(t.db, b.id, { status: "canceled" });
    expect(await countPayingCustomers()).toBe(1);
    await giveFixNow(t.db, b.id, { paidAt: new Date() });
    await giveFixNow(t.db, b.id, { paidAt: new Date("2026-01-01T00:00:00Z") });
    expect(await countActiveFixNowPasses()).toBe(1);
    expect(await reservationCount()).toBe(0);
    await giveFixNow(t.db, b.id, { kind: "reservation", expiresAt: null });
    await giveFixNow(t.db, b.id, { kind: "reservation", expiresAt: null, status: "refunded" });
    await giveFixNow(t.db, b.id, { kind: "reservation", expiresAt: null, userId: null });
    expect(await reservationCount()).toBe(2);
  });
});
