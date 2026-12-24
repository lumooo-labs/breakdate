// Fix-now passes cover one private repo: locked on first use, never moved on to a second repo.
// Also the plan's project limit after a downgrade (getProjectWatchStatus / canWatchProject).
import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { addProject, removeProject } from "@/lib/dashboard/projects";
import { fakeGitHub } from "@/lib/dashboard/testing/fake-github";
import { clearTestEnv, makeInstallation, makeUser as makeDashboardUser, setTestEnv } from "@/lib/dashboard/testing/fixtures";
import { projects, purchases, subscriptions } from "@/lib/db/schema";
import { useTestDb } from "@/test/helpers/db";
import { attachFixNowRepo, chooseFixNowRepo } from "./fixnow";
import { canAddProject, canUsePrivateRepo, canWatchProject, getProjectWatchStatus, isPrivateRepoCovered } from "./limits";
import { giveFixNow, giveSubscription, makeUser } from "./test-helpers";

const t = useTestDb();
const now = new Date("2026-12-22T12:00:00Z");
const paidAt = new Date("2026-12-21T00:00:00Z");

async function lockedAt(id: string) {
  const [row] = await t.db.select({ lockedAt: purchases.lockedAt, repo: purchases.repoFullName }).from(purchases).where(eq(purchases.id, id));
  return row!;
}

describe("Fix-now lock (SEC-04)", () => {
  beforeEach(() => setTestEnv());
  afterEach(() => clearTestEnv());

  it("one pass cannot cover repo A, then B, then C through the dashboard", async () => {
    // Same steps as the reviewer's harness: add A, remove it, rename the pass, add B.
    const repos = ["a", "b", "c"].map((n, i) => ({ id: 200 + i, fullName: `me/${n}`, private: true, files: {} }));
    const gh = fakeGitHub({ repos, installations: [{ id: 1, login: "me", repoIds: repos.map((r) => r.id) }] });
    const user = await makeDashboardUser(t.db, "me");
    await makeInstallation(t.db, 1, "me", [user.id]);
    const pass = await giveFixNow(t.db, user.id);
    const deps = { userToken: "ghu_user", fetch: gh.fetch as typeof fetch };

    const first = await addProject(user.id, { installationId: 1, repoId: 200 }, deps);
    expect(first.ok).toBe(true);
    expect(await canUsePrivateRepo(user.id, "me/a")).toBe(true);
    expect((await lockedAt(pass.id)).lockedAt).not.toBeNull();
    if (first.ok) await removeProject(user.id, first.project.id);

    // The billing page refuses to move it, and so does the dashboard's attach.
    const moved = await chooseFixNowRepo(user.id, pass.id, "me/b");
    expect(moved.ok).toBe(false);
    expect(moved.reason).toContain("me/a");
    expect((await attachFixNowRepo(user.id, pass.id, "me/b")).ok).toBe(false);

    const second = await addProject(user.id, { installationId: 1, repoId: 201 }, deps);
    expect(second.ok).toBe(false);
    expect(await canUsePrivateRepo(user.id, "me/b")).toBe(false);
    expect(await canUsePrivateRepo(user.id, "me/c")).toBe(false);

    // Re-adding the repo the pass was used for still works.
    expect((await addProject(user.id, { installationId: 1, repoId: 200 }, deps)).ok).toBe(true);
    expect((await lockedAt(pass.id)).repo).toBe("me/a");
  });
});

describe("Fix-now repo choice", () => {
  it("can be changed freely before first use, without locking", async () => {
    const user = await makeUser(t.db);
    const pass = await giveFixNow(t.db, user.id, { paidAt, repoFullName: "acme/typo" });
    expect(await chooseFixNowRepo(user.id, pass.id, "acme/shop", now)).toEqual({ ok: true, repoFullName: "acme/shop", locked: false });
    expect(await chooseFixNowRepo(user.id, pass.id, "acme/store", now)).toMatchObject({ ok: true, repoFullName: "acme/store" });
    expect((await lockedAt(pass.id)).lockedAt).toBeNull();
    // Looking without using does not lock either.
    expect(await isPrivateRepoCovered(user.id, "acme/store", now)).toBe(true);
    expect((await lockedAt(pass.id)).lockedAt).toBeNull();
  });

  it("locks on the first scan or fix, even when the project was added before the pass", async () => {
    const user = await makeUser(t.db);
    // Added while on Care, then Care ended, then a pass was bought for it.
    await t.db.insert(projects).values({ userId: user.id, repoFullName: "acme/old", private: true });
    const pass = await giveFixNow(t.db, user.id, { paidAt });
    expect((await chooseFixNowRepo(user.id, pass.id, "acme/old", now)).ok).toBe(true);
    expect(await canUsePrivateRepo(user.id, "acme/old", now)).toBe(true);
    expect((await lockedAt(pass.id)).lockedAt?.toISOString()).toBe(now.toISOString());

    await t.db.delete(projects).where(eq(projects.userId, user.id));
    const moved = await chooseFixNowRepo(user.id, pass.id, "acme/new", now);
    expect(moved.ok).toBe(false);
    expect(moved.reason).toContain("acme/old");
    expect((await canAddProject(user.id, { private: true, repoFullName: "acme/new" }, now)).ok).toBe(false);
  });

  it("attach names and locks an unnamed pass; a second attach with the same repo is fine", async () => {
    const user = await makeUser(t.db);
    const pass = await giveFixNow(t.db, user.id, { paidAt });
    expect(await attachFixNowRepo(user.id, pass.id, "Acme/Shop", now)).toEqual({ ok: true, repoFullName: "Acme/Shop", locked: true });
    expect(await attachFixNowRepo(user.id, pass.id, "acme/shop", now)).toEqual({ ok: true, repoFullName: "Acme/Shop", locked: true });
    expect((await attachFixNowRepo(user.id, pass.id, "acme/other", now)).ok).toBe(false);
  });

  it("parallel rename and lock never leave a used pass on another repo", async () => {
    const user = await makeUser(t.db);
    const pass = await giveFixNow(t.db, user.id, { paidAt, repoFullName: "acme/a" });
    const [locked] = await Promise.all([attachFixNowRepo(user.id, pass.id, "acme/a", now), chooseFixNowRepo(user.id, pass.id, "acme/b", now)]);
    // Whichever runs first, the pass ends locked to the repo the dashboard added.
    expect(locked.ok).toBe(true);
    expect(await lockedAt(pass.id)).toMatchObject({ repo: "acme/a", lockedAt: now });
  });

  it("an expired or refunded pass cannot be renamed or used", async () => {
    const user = await makeUser(t.db);
    const old = await giveFixNow(t.db, user.id, { paidAt: new Date("2026-11-01T00:00:00Z"), repoFullName: "acme/a" });
    expect((await chooseFixNowRepo(user.id, old.id, "acme/b", now)).ok).toBe(false);
    const refunded = await giveFixNow(t.db, user.id, { paidAt, repoFullName: "acme/c", status: "refunded" });
    expect(await canUsePrivateRepo(user.id, "acme/c", now)).toBe(false);
    expect((await lockedAt(refunded.id)).lockedAt).toBeNull();
  });
});

describe("plan limits after a downgrade (SEC-06)", () => {
  let seq = 0;
  async function addProjects(userId: string, names: string[], isPrivate = false) {
    const out: string[] = [];
    for (const name of names) {
      const i = seq++;
      // Distinct created_at so "oldest first" is well defined.
      const [p] = await t.db
        .insert(projects)
        .values({ userId, repoFullName: name, private: isPrivate, createdAt: new Date(Date.UTC(2026, 10, 1, 0, 0, i)) })
        .returning({ id: projects.id });
      out.push(p!.id);
    }
    return out;
  }

  it("a cancelled Agency plan keeps watching only the 3 oldest public repos", async () => {
    const user = await makeUser(t.db);
    const sub = await giveSubscription(t.db, user.id, { plan: "agency" });
    const pub = await addProjects(user.id, Array.from({ length: 12 }, (_, i) => `acme/pub-${String(i).padStart(2, "0")}`));
    const priv = await addProjects(user.id, ["acme/secret"], true);
    let status = await getProjectWatchStatus(user.id, now);
    expect([...status.values()].every((s) => s.ok)).toBe(true);

    await t.db.update(subscriptions).set({ status: "canceled" }).where(eq(subscriptions.id, sub.id));
    status = await getProjectWatchStatus(user.id, now);
    expect(pub.map((id) => status.get(id)!.ok)).toEqual([true, true, true, false, false, false, false, false, false, false, false, false]);
    expect(status.get(pub[5]!)!.reason).toContain("up to 3 public repos");
    expect(status.get(priv[0]!)).toMatchObject({ ok: false });
    expect((await canWatchProject(user.id, pub[0]!, now)).ok).toBe(true);
    expect((await canWatchProject(user.id, pub[11]!, now)).ok).toBe(false);

    // Removing an old project lets the next one in.
    await t.db.delete(projects).where(eq(projects.id, pub[0]!));
    expect((await canWatchProject(user.id, pub[3]!, now)).ok).toBe(true);
  });

  it("Agency to Care keeps the 10 oldest projects, private ones included", async () => {
    const user = await makeUser(t.db);
    await giveSubscription(t.db, user.id, { plan: "care" });
    const ids = await addProjects(user.id, Array.from({ length: 6 }, (_, i) => `acme/p${i}`), true);
    ids.push(...(await addProjects(user.id, Array.from({ length: 6 }, (_, i) => `acme/o${i}`))));
    const status = await getProjectWatchStatus(user.id, now);
    expect(ids.map((id) => status.get(id)!.ok)).toEqual([...Array(10).fill(true), false, false]);
    expect(status.get(ids[11]!)!.reason).toContain("up to 10 projects");
  });

  it("on Free, a Fix-now private repo is watched and does not use a public slot", async () => {
    const user = await makeUser(t.db);
    await giveFixNow(t.db, user.id, { paidAt, repoFullName: "acme/secret" });
    const [secret] = await addProjects(user.id, ["acme/secret"], true);
    const pub = await addProjects(user.id, ["acme/a", "acme/b", "acme/c"]);
    const status = await getProjectWatchStatus(user.id, now);
    expect(status.get(secret!)).toEqual({ ok: true });
    expect(pub.every((id) => status.get(id)!.ok)).toBe(true);
  });

  it("never answers for another user's project", async () => {
    const owner = await makeUser(t.db, "owner");
    const other = await makeUser(t.db, "other");
    const [id] = await addProjects(owner.id, ["acme/a"]);
    expect(await canWatchProject(other.id, id!, now)).toEqual({ ok: false, reason: "Project not found." });
  });
});
