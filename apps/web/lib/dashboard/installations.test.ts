import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { GET as setup } from "@/app/api/github/setup/route";
import { installations, userInstallations } from "@/lib/db/schema";
import { useTestDb } from "@/test/helpers/db";
import { listReposForUser, syncUserInstallations } from "./installations";
import { fakeGitHub } from "./testing/fake-github";
import { clearTestEnv, cookieFor, get, location, makeInstallation, makeUser, setTestEnv } from "./testing/fixtures";

const t = useTestDb();

beforeEach(() => setTestEnv());
afterEach(() => {
  clearTestEnv();
  vi.unstubAllGlobals();
});

describe("syncUserInstallations", () => {
  it("copies the installations GitHub lists for the user and drops the ones it no longer lists", async () => {
    const user = await makeUser(t.db);
    await makeInstallation(t.db, 5, "old-org", [user.id]);
    const gh = fakeGitHub({
      installations: [
        { id: 77, login: "octocat", repoIds: [] },
        { id: 78, login: "acme", type: "Organization", repoIds: [] },
      ],
    });
    const rows = await syncUserInstallations(user.id, "ghu_user", { fetch: gh.fetch as typeof fetch });
    expect(rows.map((r) => r.id)).toEqual([77, 78]);
    const links = await t.db.select().from(userInstallations);
    expect(links.map((l) => l.installationId).sort()).toEqual([77, 78]);
    const acme = (await t.db.select().from(installations)).find((i) => i.id === 78);
    expect(acme).toMatchObject({ accountLogin: "acme", accountType: "Organization" });
    expect(gh.calls[0]).toMatchObject({ method: "GET", token: "ghu_user" });
  });

  it("lists only the repos the user's token can see", async () => {
    const gh = fakeGitHub({
      repos: [
        { id: 1, fullName: "acme/b", files: {} },
        { id: 2, fullName: "acme/a", private: true, files: {} },
        { id: 3, fullName: "acme/hidden", files: {} },
      ],
      installations: [{ id: 78, login: "acme", repoIds: [1, 2] }],
    });
    const repos = await listReposForUser("ghu_user", 78, { fetch: gh.fetch as typeof fetch });
    expect(repos.map((r) => [r.fullName, r.private])).toEqual([
      ["acme/a", true],
      ["acme/b", false],
    ]);
    expect(gh.calls[0]!.path).toBe("/user/installations/78/repositories?per_page=100&page=1");
  });
});

describe("GET /api/github/setup", () => {
  it("sends people who are not signed in to sign in, then back here", async () => {
    const res = await setup(get("/api/github/setup?installation_id=77&setup_action=install"));
    expect(location(res)).toBe("/signin?returnTo=%2Fapi%2Fgithub%2Fsetup%3Fsetup_action%3Dinstall");
  });

  it("syncs through the user's own token, ignoring the installation id in the URL", async () => {
    const user = await makeUser(t.db);
    const gh = fakeGitHub({ installations: [{ id: 77, login: "octocat", repoIds: [] }] });
    vi.stubGlobal("fetch", gh.fetch);
    const res = await setup(get("/api/github/setup?installation_id=99999&setup_action=install", { cookie: await cookieFor(user) }));
    expect(location(res)).toBe("/app/projects/new?notice=installed");
    expect((await t.db.select().from(userInstallations)).map((l) => l.installationId)).toEqual([77]);
    expect(gh.log()).toEqual(["GET /user/installations"]);
  });

  it("explains a pending install request and reports a failed sync inline", async () => {
    const user = await makeUser(t.db);
    const cookie = await cookieFor(user);
    const pending = await setup(get("/api/github/setup?setup_action=request", { cookie }));
    expect(location(pending)).toBe("/app?notice=install-requested");
    vi.stubGlobal("fetch", fakeGitHub({ installationsStatus: 500 }).fetch);
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const failed = await setup(get("/api/github/setup", { cookie }));
    warn.mockRestore();
    expect(location(failed)).toBe("/app?error=sync-failed");
  });

  it("asks for sign-in again when GitHub rejects the token", async () => {
    const user = await makeUser(t.db, "expired", { token: "ghu_expired" });
    vi.stubGlobal("fetch", fakeGitHub({ installations: [] }).fetch);
    const res = await setup(get("/api/github/setup", { cookie: await cookieFor(user) }));
    expect(location(res)).toBe("/signin?returnTo=%2Fapi%2Fgithub%2Fsetup");
  });
});
