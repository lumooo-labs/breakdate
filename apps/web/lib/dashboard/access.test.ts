// Access and visibility are checked live, with the owner's own token, before the installation token
// reads anything: a former org member cannot keep reading a private repo, a repo made private after
// it was added needs a plan at once, and a different repo under an old name is refused.
import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/github/installation", () => ({ getInstallationToken: vi.fn(async (id: number) => `inst-${id}`) }));

import { giveSubscription } from "@/lib/billing/test-helpers";
import { projectAccess, projects, userInstallations } from "@/lib/db/schema";
import { useTestDb } from "@/test/helpers/db";
import { scanDueProjects } from "./cron";
import { openFixPullRequest, prepareFix } from "./fix";
import { addProject } from "./projects";
import { scanProject } from "./scan";
import { syncUserInstallations } from "./installations";
import { fakeGitHub, HEAD_SHA, type FakeRepo } from "./testing/fake-github";
import { clearTestEnv, makeInstallation, makeProject, makeUser, setTestEnv } from "./testing/fixtures";
import { releaseLease, tryLease, withLease } from "./locks";
import { dashboardLocks } from "@/lib/db/schema";
import { sql } from "drizzle-orm";

const t = useTestDb();
const TODAY = "2026-12-22";
const SECRET_FILE = 'SECRET_INTERNAL_NOTE = 1\nclient.chat.completions.create(model="gpt-4o", messages=m)\n';
const secretRepo = (extra: Partial<FakeRepo> = {}): FakeRepo => ({ id: 300, fullName: "acme/secret-app", private: true, files: { "src/ai.py": SECRET_FILE }, ...extra });

beforeEach(() => setTestEnv());
afterEach(() => {
  clearTestEnv();
  vi.unstubAllGlobals();
});

/** A Care user who added acme/secret-app while in the acme org (installation 7). */
async function contractor() {
  const user = await makeUser(t.db, "contractor");
  await giveSubscription(t.db, user.id, { plan: "care" });
  await makeInstallation(t.db, 7, "acme", [user.id]);
  const before = fakeGitHub({ repos: [secretRepo()], installations: [{ id: 7, login: "acme", type: "Organization", repoIds: [300] }] });
  const added = await addProject(user.id, { installationId: 7, repoId: 300 }, { userToken: "ghu_user", fetch: before.fetch as typeof fetch });
  if (!added.ok) throw new Error(`add failed: ${added.error}`);
  return { user, project: added.project };
}

describe("a person removed from the org on GitHub", () => {
  it("cannot scan, prepare a fix or open a pull request, and the installation token reads nothing", async () => {
    const { user, project } = await contractor();
    // Removed from the org: GitHub lists no installations and no repos for their token.
    const after = fakeGitHub({ repos: [secretRepo()], installations: [] });
    vi.stubGlobal("fetch", after.fetch);

    const scan = await scanProject(project.id, { today: TODAY });
    expect(scan.status).toBe("error");
    expect(scan.error).toMatch(/no longer lists this repo/);
    expect(scan.result).toBeNull();

    await expect(prepareFix(project, { today: TODAY })).rejects.toMatchObject({ code: "access-lost" });
    // Their stale installation link was removed by the failed check, so the PR is refused at once.
    expect(await t.db.select().from(userInstallations)).toEqual([]);
    await expect(openFixPullRequest(user.id, project.id, { baseSha: HEAD_SHA }, { today: TODAY })).rejects.toMatchObject({ code: "no-repo-access" });

    // Only the user-token check ever ran; no call carried the installation token.
    expect(after.calls.every((c) => c.token === "ghu_user")).toBe(true);
    expect(after.calls.some((c) => c.path.startsWith("/repos/"))).toBe(false);
    const [access] = await t.db.select().from(projectAccess).where(eq(projectAccess.projectId, project.id));
    expect(access!.status).toBe("no-access");
  });

  it("is refused even when the stored link is still there (no resync), because GitHub is asked each time", async () => {
    const { user, project } = await contractor();
    // Still in the org, but no longer given access to this repo.
    const after = fakeGitHub({ repos: [secretRepo()], installations: [{ id: 7, login: "acme", type: "Organization", repoIds: [] }] });
    vi.stubGlobal("fetch", after.fetch);
    await expect(openFixPullRequest(user.id, project.id, { baseSha: HEAD_SHA }, { today: TODAY })).rejects.toMatchObject({ code: "access-lost" });
    expect(after.writes()).toEqual([]);
    expect(after.calls.some((c) => c.token === "inst-7")).toBe(false);
    // The installation itself is still theirs, so the link stays.
    expect(await t.db.select().from(userInstallations)).toHaveLength(1);
  });

  it("is skipped by the weekly rescan too", async () => {
    const { project } = await contractor();
    await t.db.update(projects).set({ lastScanAt: new Date("2026-12-01T00:00:00Z") }).where(eq(projects.id, project.id));
    const after = fakeGitHub({ repos: [secretRepo()], installations: [] });
    vi.stubGlobal("fetch", after.fetch);
    const res = await scanDueProjects({ now: () => new Date("2026-12-22T05:00:00Z"), alerts: false });
    expect(res).toMatchObject({ scanned: 0, failed: 1 });
    expect(after.calls.some((c) => c.path.startsWith("/repos/"))).toBe(false);
  });

  it("asks for sign-in again when there is no usable user token, and reads nothing", async () => {
    const user = await makeUser(t.db, "lapsed", { token: null });
    await giveSubscription(t.db, user.id, { plan: "care" });
    await makeInstallation(t.db, 7, "acme", [user.id]);
    const p = await makeProject(t.db, { userId: user.id, repoFullName: "acme/secret-app", repoId: 300, installationId: 7, private: true });
    const gh = fakeGitHub({ repos: [secretRepo()] });
    vi.stubGlobal("fetch", gh.fetch);
    const scan = await scanProject(p.id);
    expect(scan.error).toMatch(/sign in again/);
    expect(gh.calls).toEqual([]);
  });

  it("still gets a public repo scanned through GitHub's public API, with no token", async () => {
    const user = await makeUser(t.db, "contractor");
    await makeInstallation(t.db, 7, "acme", [user.id]);
    const open: FakeRepo = { id: 301, fullName: "acme/open-app", files: { "a.py": SECRET_FILE } };
    const p = await makeProject(t.db, { userId: user.id, repoFullName: "acme/open-app", repoId: 301, installationId: 7, private: false });
    const gh = fakeGitHub({ repos: [open], installations: [] });
    vi.stubGlobal("fetch", gh.fetch);
    const scan = await scanProject(p.id, { today: TODAY });
    expect(scan.status).toBe("done");
    expect(gh.calls.filter((c) => c.path.startsWith("/repos/")).every((c) => c.token === null)).toBe(true);
    // A fix still needs the app and the person's access.
    await expect(prepareFix(p, { today: TODAY })).rejects.toMatchObject({ code: "access-lost" });
  });

  it("gets the link back after a sync once GitHub lists the installation again", async () => {
    const { project } = await contractor();
    vi.stubGlobal("fetch", fakeGitHub({ repos: [secretRepo()], installations: [] }).fetch);
    await scanProject(project.id);
    expect(await t.db.select().from(userInstallations)).toEqual([]);
    const back = fakeGitHub({ repos: [secretRepo()], installations: [{ id: 7, login: "acme", type: "Organization", repoIds: [300] }] });
    vi.stubGlobal("fetch", back.fetch);
    await syncUserInstallations(project.userId, "ghu_user");
    const scan = await scanProject(project.id, { today: TODAY, now: () => new Date(Date.now() + 120_000) });
    expect(scan.status).toBe("done");
  });
});

describe("visibility comes from GitHub right now, not the stored flag", () => {
  async function freeUserWithFlippedRepo() {
    const user = await makeUser(t.db, "me");
    await makeInstallation(t.db, 9, "me", [user.id]);
    // Added while public (stored private=false); now private on GitHub.
    const p = await makeProject(t.db, { userId: user.id, repoFullName: "me/app", repoId: 400, installationId: 9, private: false });
    const gh = fakeGitHub({ repos: [{ id: 400, fullName: "me/app", private: true, files: { "a.py": 'client.chat.completions.create(model="gpt-4o")\n' } }] });
    vi.stubGlobal("fetch", gh.fetch);
    return { user, p, gh };
  }

  it("refuses a scan on Free, stores private=true at once, and downloads nothing", async () => {
    const { p, gh } = await freeUserWithFlippedRepo();
    const scan = await scanProject(p.id, { today: TODAY });
    expect(scan.status).toBe("error");
    expect(scan.error).toMatch(/Private repos need/);
    expect(gh.log().some((l) => l.includes("/tarball/"))).toBe(false);
    const [after] = await t.db.select().from(projects).where(eq(projects.id, p.id));
    expect(after!.private).toBe(true);
  });

  it("refuses the prepare page and the pull request on Free", async () => {
    const { user, p, gh } = await freeUserWithFlippedRepo();
    await expect(prepareFix(p, { today: TODAY })).rejects.toMatchObject({ code: "plan-private" });
    await expect(openFixPullRequest(user.id, p.id, { baseSha: HEAD_SHA }, { today: TODAY })).rejects.toMatchObject({ code: "plan-private" });
    expect(gh.log().some((l) => l.includes("/tarball/"))).toBe(false);
    expect(gh.writes()).toEqual([]);
  });

  it("resumes a stored-private repo that is public again, and updates the flag", async () => {
    const user = await makeUser(t.db, "me");
    await makeInstallation(t.db, 9, "me", [user.id]);
    const p = await makeProject(t.db, { userId: user.id, repoFullName: "me/app", repoId: 400, installationId: 9, private: true });
    vi.stubGlobal("fetch", fakeGitHub({ repos: [{ id: 400, fullName: "me/app", files: { "a.py": "x = 1\n" } }] }).fetch);
    const scan = await scanProject(p.id, { today: TODAY });
    expect(scan.status).toBe("done");
    const [after] = await t.db.select().from(projects).where(eq(projects.id, p.id));
    expect(after!.private).toBe(false);
  });
});

describe("the repo is followed by its id", () => {
  it("follows a rename", async () => {
    const user = await makeUser(t.db);
    await makeInstallation(t.db, 7, "acme", [user.id]);
    const p = await makeProject(t.db, { userId: user.id, repoFullName: "acme/old-name", repoId: 9, installationId: 7 });
    const gh = fakeGitHub({ repos: [{ id: 9, fullName: "acme/new-name", files: { "a.py": "x = 1\n" } }] });
    vi.stubGlobal("fetch", gh.fetch);
    const scan = await scanProject(p.id, { today: TODAY });
    expect(scan.status).toBe("done");
    const [after] = await t.db.select().from(projects).where(eq(projects.id, p.id));
    expect(after!.repoFullName).toBe("acme/new-name");
  });

  it("refuses a different repo created under the old name (public path)", async () => {
    const user = await makeUser(t.db);
    const p = await makeProject(t.db, { userId: user.id, repoFullName: "acme/app", repoId: 9, installationId: null });
    const gh = fakeGitHub({ repos: [{ id: 10, fullName: "acme/app", files: { "a.py": "x = 1\n" } }] });
    vi.stubGlobal("fetch", gh.fetch);
    const scan = await scanProject(p.id, { today: TODAY });
    expect(scan.status).toBe("error");
    expect(scan.error).toMatch(/not the one you added/);
    expect(gh.log().some((l) => l.includes("/tarball/"))).toBe(false);
  });

  it("refuses a private repo whose id is not in the user's list, even if one with the same name is", async () => {
    const user = await makeUser(t.db);
    await giveSubscription(t.db, user.id, { plan: "care" });
    await makeInstallation(t.db, 7, "acme", [user.id]);
    const p = await makeProject(t.db, { userId: user.id, repoFullName: "acme/app", repoId: 9, installationId: 7, private: true });
    const gh = fakeGitHub({ repos: [{ id: 10, fullName: "acme/app", private: true, files: {} }], installations: [{ id: 7, login: "acme", repoIds: [10] }] });
    vi.stubGlobal("fetch", gh.fetch);
    const scan = await scanProject(p.id);
    expect(scan.error).toMatch(/no longer lists this repo/);
    expect(gh.calls.some((c) => c.token === "inst-7")).toBe(false);
  });
});

describe("leases", () => {
  it("lets one holder at a time take a lease, and a stale one be taken over", async () => {
    const a = await tryLease("k", 30);
    expect(a).toBeTypeOf("string");
    expect(await tryLease("k", 30)).toBeNull();
    await releaseLease("k", "not-the-holder");
    expect(await tryLease("k", 30)).toBeNull();
    await releaseLease("k", a!);
    const b = await tryLease("k", 30);
    expect(b).toBeTypeOf("string");
    // The holder died: once its lease has expired, someone else may take it.
    await t.db.update(dashboardLocks).set({ expiresAt: sql`now() - interval '1 second'` });
    expect(await tryLease("k", 30)).toBeTypeOf("string");
  });

  it("runs critical sections one after another and frees the lease when one throws", async () => {
    const order: string[] = [];
    const run = (name: string, fail = false) =>
      withLease("same", async () => {
        order.push(`${name}:in`);
        await new Promise((r) => setTimeout(r, 20));
        order.push(`${name}:out`);
        if (fail) throw new Error("boom");
      });
    const results = await Promise.allSettled([run("a", true), run("b"), run("c")]);
    expect(results.map((r) => r.status)).toEqual(["rejected", "fulfilled", "fulfilled"]);
    for (let i = 0; i < order.length; i += 2) expect(order[i]!.split(":")[0]).toBe(order[i + 1]!.split(":")[0]);
    expect(await t.db.select().from(dashboardLocks)).toEqual([]);
  });
});
