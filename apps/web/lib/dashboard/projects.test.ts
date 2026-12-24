import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/github/installation", () => ({ getInstallationToken: vi.fn(async (id: number) => `inst-${id}`) }));

import { GET as listProjects, POST as addProjectRoute } from "@/app/api/projects/route";
import { POST as clientRoute } from "@/app/api/projects/[id]/client/route";
import { POST as removeRoute } from "@/app/api/projects/[id]/remove/route";
import { POST as scanRoute } from "@/app/api/projects/[id]/scan/route";
import { POST as prRoute } from "@/app/api/projects/[id]/pull-request/route";
import { revokeSessions } from "@/lib/auth/user";
import { giveFixNow, giveSubscription } from "@/lib/billing/test-helpers";
import { clients, fixPrs, metricsDaily, projects, purchases, scans } from "@/lib/db/schema";
import { useTestDb } from "@/test/helpers/db";
import { addProject } from "./projects";
import { fakeGitHub, type FakeRepo } from "./testing/fake-github";
import { clearTestEnv, cookieFor, formPost, get, jsonPost, location, makeInstallation, makeProject, makeUser, params, setTestEnv } from "./testing/fixtures";

const t = useTestDb();

const CHAT = 'from openai import OpenAI\nclient = OpenAI()\nclient.chat.completions.create(model="gpt-4o", messages=[])\n';
const repo = (id: number, name: string, priv = false): FakeRepo => ({ id, fullName: name, private: priv, files: { "app.py": CHAT } });

beforeEach(() => setTestEnv());
afterEach(() => {
  clearTestEnv();
  vi.unstubAllGlobals();
});

async function signedInWithInstall(repos: FakeRepo[]) {
  const user = await makeUser(t.db);
  await makeInstallation(t.db, 77, "octocat", [user.id]);
  const gh = fakeGitHub({ repos, installations: [{ id: 77, login: "octocat", repoIds: repos.map((r) => r.id) }] });
  vi.stubGlobal("fetch", gh.fetch);
  return { user, cookie: await cookieFor(user), gh };
}

describe("POST /api/projects (add)", () => {
  it("adds a repo the user can access, takes its facts from GitHub, and runs the first scan", async () => {
    const { user, cookie } = await signedInWithInstall([repo(9, "octocat/app")]);
    const res = await addProjectRoute(formPost("/api/projects", { repo: "77:9", client: "  Acme   Ltd " }, { cookie }));
    expect(res.status).toBe(303);
    const [p] = await t.db.select().from(projects);
    expect(location(res)).toBe(`/app/projects/${p!.id}?notice=added`);
    expect(p).toMatchObject({ userId: user.id, repoFullName: "octocat/app", repoId: 9, private: false, installationId: 77 });
    const [c] = await t.db.select().from(clients);
    expect(c).toMatchObject({ userId: user.id, name: "Acme Ltd" });
    expect(p!.clientId).toBe(c!.id);
    const [s] = await t.db.select().from(scans);
    expect(s).toMatchObject({ projectId: p!.id, status: "done", breakingCount: 1, earliestDate: "2027-01-14" });
    const events = (await t.db.select().from(metricsDaily)).map((m) => m.event).sort();
    expect(events).toEqual(["project_added", "scan_run"]);
  });

  it("reuses a client with the same name, ignoring case", async () => {
    const { user, cookie } = await signedInWithInstall([repo(9, "octocat/app"), repo(10, "octocat/web")]);
    await addProjectRoute(formPost("/api/projects", { repo: "77:9", client: "Acme" }, { cookie }));
    await addProjectRoute(formPost("/api/projects", { repo: "77:10", client: "acme" }, { cookie }));
    expect(await t.db.select().from(clients).where(eq(clients.userId, user.id))).toHaveLength(1);
  });

  it("enforces the free plan: no private repos", async () => {
    const { cookie } = await signedInWithInstall([repo(9, "octocat/secret", true)]);
    const res = await addProjectRoute(formPost("/api/projects", { repo: "77:9" }, { cookie }));
    expect(location(res)).toBe("/app/projects/new?error=plan-private");
    expect(await t.db.select().from(projects)).toEqual([]);
    const json = await addProjectRoute(jsonPost("/api/projects", { repo: "77:9" }, { cookie }));
    expect(json.status).toBe(402);
    expect(await json.json()).toMatchObject({ ok: false, error: "plan-private", reason: expect.any(String) });
  });

  it("adds a private repo with a Fix-now pass and names the repo on the pass", async () => {
    const { user, cookie } = await signedInWithInstall([repo(9, "octocat/secret", true)]);
    const pass = await giveFixNow(t.db, user.id);
    const res = await addProjectRoute(jsonPost("/api/projects", { repo: "77:9" }, { cookie }));
    expect(res.status).toBe(200);
    const [p] = await t.db.select().from(projects);
    expect(p).toMatchObject({ repoFullName: "octocat/secret", private: true });
    const [row] = await t.db.select().from(purchases).where(eq(purchases.id, pass.id));
    expect(row!.repoFullName).toBe("octocat/secret");
    expect((await t.db.select().from(scans))[0]!.status).toBe("done");
  });

  it("adds a private repo on Care", async () => {
    const { user, cookie } = await signedInWithInstall([repo(9, "octocat/secret", true)]);
    await giveSubscription(t.db, user.id, { plan: "care" });
    const res = await addProjectRoute(jsonPost("/api/projects", { repo: "77:9" }, { cookie }));
    expect(res.status).toBe(200);
  });

  it("enforces the free plan: at most 3 projects", async () => {
    const repos = [repo(1, "octocat/a"), repo(2, "octocat/b"), repo(3, "octocat/c"), repo(4, "octocat/d")];
    const { cookie } = await signedInWithInstall(repos);
    for (const id of [1, 2, 3]) {
      const ok = await addProjectRoute(jsonPost("/api/projects", { repo: `77:${id}` }, { cookie }));
      expect(ok.status).toBe(200);
    }
    const blocked = await addProjectRoute(formPost("/api/projects", { repo: "77:4" }, { cookie }));
    expect(location(blocked)).toBe("/app/projects/new?error=plan-limit");
    expect(await t.db.select().from(projects)).toHaveLength(3);
  });

  it("refuses an installation the user is not linked to, even if the repo exists", async () => {
    const user = await makeUser(t.db);
    await makeInstallation(t.db, 88, "someone-else");
    const gh = fakeGitHub({ repos: [repo(9, "someone-else/app")], installations: [{ id: 88, login: "someone-else", repoIds: [9] }] });
    vi.stubGlobal("fetch", gh.fetch);
    const res = await addProjectRoute(jsonPost("/api/projects", { installationId: 88, repoId: 9 }, { cookie: await cookieFor(user) }));
    expect(res.status).toBe(403);
    expect(await res.json()).toMatchObject({ error: "no-installation" });
    expect(gh.calls).toEqual([]);
    expect(await t.db.select().from(projects)).toEqual([]);
  });

  it("refuses a repo the user's token cannot see in the installation", async () => {
    const { cookie } = await signedInWithInstall([repo(9, "octocat/app")]);
    const res = await addProjectRoute(jsonPost("/api/projects", { repo: "77:12345" }, { cookie }));
    expect(res.status).toBe(403);
    expect(await res.json()).toMatchObject({ error: "no-repo-access" });
  });

  it("asks for sign-in again when the user has no GitHub token", async () => {
    const user = await makeUser(t.db, "notoken", { token: null });
    await makeInstallation(t.db, 77, "octocat", [user.id]);
    const res = await addProjectRoute(formPost("/api/projects", { repo: "77:9" }, { cookie: await cookieFor(user) }));
    expect(location(res)).toBe("/app/projects/new?error=signin-again");
  });

  it("refuses a repo that is already a project and links to it", async () => {
    const { user, cookie } = await signedInWithInstall([repo(9, "octocat/app")]);
    const p = await makeProject(t.db, { userId: user.id, repoFullName: "octocat/app", repoId: 9, installationId: 77 });
    const res = await addProjectRoute(formPost("/api/projects", { repo: "77:9" }, { cookie }));
    expect(location(res)).toBe(`/app/projects/${p.id}?error=already-added`);
  });

  it("requires sign-in, a same-origin request and valid ids", async () => {
    const anon = await addProjectRoute(formPost("/api/projects", { repo: "77:9" }));
    expect(location(anon)).toBe("/signin?returnTo=%2Fapp%2Fprojects%2Fnew");
    const { cookie } = await signedInWithInstall([repo(9, "octocat/app")]);
    const cross = await addProjectRoute(formPost("/api/projects", { repo: "77:9" }, { cookie, site: "cross-site" }));
    expect(location(cross)).toBe("/app/projects/new?error=forbidden");
    const foreign = await addProjectRoute(formPost("/api/projects", { repo: "77:9" }, { cookie, site: "none", origin: "https://evil.example" }));
    expect(location(foreign)).toBe("/app/projects/new?error=forbidden");
    const bad = await addProjectRoute(formPost("/api/projects", { repo: "77:abc" }, { cookie }));
    expect(location(bad)).toBe("/app/projects/new?error=bad-request");
    expect(await t.db.select().from(projects)).toEqual([]);
  });
});

describe("ownership: one user can never touch another user's project", () => {
  async function twoUsers() {
    const owner = await makeUser(t.db, "owner");
    const other = await makeUser(t.db, "intruder");
    await makeInstallation(t.db, 77, "owner", [owner.id, other.id]);
    const p = await makeProject(t.db, { userId: owner.id, repoFullName: "owner/app", repoId: 9, installationId: 77 });
    const gh = fakeGitHub({ repos: [repo(9, "owner/app")] });
    vi.stubGlobal("fetch", gh.fetch);
    return { owner, other, p, gh, otherCookie: await cookieFor(other), ownerCookie: await cookieFor(owner) };
  }

  it("answers 404 to remove, client, scan and pull-request routes, and writes nothing", async () => {
    const { p, gh, otherCookie } = await twoUsers();
    const routes = [
      () => removeRoute(jsonPost(`/api/projects/${p.id}/remove`, { confirm: "owner/app" }, { cookie: otherCookie }), params(p.id)),
      () => clientRoute(jsonPost(`/api/projects/${p.id}/client`, { client: "Mine now" }, { cookie: otherCookie }), params(p.id)),
      () => scanRoute(jsonPost(`/api/projects/${p.id}/scan`, {}, { cookie: otherCookie }), params(p.id)),
      () => prRoute(jsonPost(`/api/projects/${p.id}/pull-request`, { base: "1".repeat(40) }, { cookie: otherCookie }), params(p.id)),
    ];
    for (const call of routes) {
      const res = await call();
      expect(res.status).toBe(404);
      expect(await res.json()).toMatchObject({ ok: false, error: "not-found" });
    }
    expect(gh.calls).toEqual([]);
    const [still] = await t.db.select().from(projects).where(eq(projects.id, p.id));
    expect(still).toMatchObject({ clientId: null });
    expect(await t.db.select().from(scans)).toEqual([]);
    expect(await t.db.select().from(fixPrs)).toEqual([]);
  });

  it("lists only the signed-in user's projects", async () => {
    const { otherCookie, ownerCookie } = await twoUsers();
    const mine = await (await listProjects(get("/api/projects", { cookie: ownerCookie }))).json();
    expect(mine.projects.map((x: { repo: string }) => x.repo)).toEqual(["owner/app"]);
    const theirs = await (await listProjects(get("/api/projects", { cookie: otherCookie }))).json();
    expect(theirs.projects).toEqual([]);
    expect((await listProjects(get("/api/projects"))).status).toBe(401);
  });

  it("treats a malformed id as not found", async () => {
    const { otherCookie } = await twoUsers();
    const res = await removeRoute(jsonPost("/api/projects/1;drop/remove", { confirm: "x" }, { cookie: otherCookie }), params("1;drop"));
    expect(res.status).toBe(404);
  });

  it("lets the owner set a client and remove the project only with the typed confirmation", async () => {
    const { p, ownerCookie } = await twoUsers();
    const saved = await clientRoute(formPost(`/api/projects/${p.id}/client`, { client: "Acme" }, { cookie: ownerCookie }), params(p.id));
    expect(location(saved)).toBe(`/app/projects/${p.id}?notice=client-saved`);
    const [c] = await t.db.select().from(clients);
    expect((await t.db.select().from(projects))[0]!.clientId).toBe(c!.id);
    const tooLong = await clientRoute(formPost(`/api/projects/${p.id}/client`, { client: "x".repeat(81) }, { cookie: ownerCookie }), params(p.id));
    expect(location(tooLong)).toBe(`/app/projects/${p.id}?error=client-name`);

    const noConfirm = await removeRoute(formPost(`/api/projects/${p.id}/remove`, { confirm: "wrong" }, { cookie: ownerCookie }), params(p.id));
    expect(location(noConfirm)).toBe(`/app/projects/${p.id}?error=bad-request`);
    expect(await t.db.select().from(projects)).toHaveLength(1);
    const removed = await removeRoute(formPost(`/api/projects/${p.id}/remove`, { confirm: "owner/app" }, { cookie: ownerCookie }), params(p.id));
    expect(location(removed)).toBe("/app?notice=removed");
    expect(await t.db.select().from(projects)).toEqual([]);
  });

  it("treats a signed-out session (session version raised) as not signed in", async () => {
    const { p, owner, ownerCookie } = await twoUsers();
    await revokeSessions(owner.id);
    const res = await removeRoute(jsonPost(`/api/projects/${p.id}/remove`, { confirm: "owner/app" }, { cookie: ownerCookie }), params(p.id));
    expect(res.status).toBe(401);
    expect((await listProjects(get("/api/projects", { cookie: ownerCookie }))).status).toBe(401);
    expect(await t.db.select().from(projects)).toHaveLength(1);
  });

  it("refuses cross-site posts to project routes", async () => {
    const { p, ownerCookie } = await twoUsers();
    const res = await removeRoute(formPost(`/api/projects/${p.id}/remove`, { confirm: "owner/app" }, { cookie: ownerCookie, site: "cross-site" }), params(p.id));
    expect(location(res)).toBe(`/app/projects/${p.id}?error=forbidden`);
    expect(await t.db.select().from(projects)).toHaveLength(1);
  });
});

describe("POST /api/projects/[id]/scan", () => {
  it("scans now, then refuses a second scan within a minute", async () => {
    const user = await makeUser(t.db);
    await makeInstallation(t.db, 77, "octocat", [user.id]);
    const p = await makeProject(t.db, { userId: user.id, repoFullName: "octocat/app", repoId: 9, installationId: 77 });
    vi.stubGlobal("fetch", fakeGitHub({ repos: [repo(9, "octocat/app")] }).fetch);
    const cookie = await cookieFor(user);
    const first = await scanRoute(formPost(`/api/projects/${p.id}/scan`, {}, { cookie }), params(p.id));
    expect(location(first)).toBe(`/app/projects/${p.id}?notice=scanned`);
    const second = await scanRoute(formPost(`/api/projects/${p.id}/scan`, {}, { cookie }), params(p.id));
    expect(location(second)).toBe(`/app/projects/${p.id}?error=scan-too-soon`);
    expect(await t.db.select().from(scans)).toHaveLength(1);
  });
});

describe("plan limits under concurrent adds", () => {
  it("stores at most 3 public repos on Free when 10 adds arrive at once", async () => {
    const repos = Array.from({ length: 10 }, (_, i) => repo(100 + i, `octocat/repo${i}`));
    const { user } = await signedInWithInstall(repos);
    const results = await Promise.all(repos.map((r) => addProject(user.id, { installationId: 77, repoId: r.id }, { userToken: "ghu_user" })));
    expect(results.filter((r) => r.ok)).toHaveLength(3);
    expect(results.filter((r) => !r.ok).map((r) => (r.ok ? null : r.error))).toEqual(Array(7).fill("plan-limit"));
    expect(await t.db.select().from(projects)).toHaveLength(3);
  });

  it("lets one unnamed Fix-now pass cover only one of two private repos added at once", async () => {
    const { user } = await signedInWithInstall([repo(9, "octocat/one", true), repo(10, "octocat/two", true)]);
    const pass = await giveFixNow(t.db, user.id);
    const results = await Promise.all([9, 10].map((id) => addProject(user.id, { installationId: 77, repoId: id }, { userToken: "ghu_user" })));
    expect(results.filter((r) => r.ok)).toHaveLength(1);
    const stored = await t.db.select().from(projects);
    expect(stored).toHaveLength(1);
    const [row] = await t.db.select().from(purchases).where(eq(purchases.id, pass.id));
    expect(row!.repoFullName).toBe(stored[0]!.repoFullName);
  });
});
