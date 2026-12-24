// Server-render smoke tests for the dashboard pages: each page component is called like Next would,
// against a real test database and a fake GitHub, and its HTML is checked for the key content.
// This does not replace a browser check; it catches runtime errors, wrong data and leaked text.
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({ user: null as null | { id: string; login: string } }));

vi.mock("@/lib/github/installation", () => ({ getInstallationToken: vi.fn(async (id: number) => `inst-${id}`) }));
vi.mock("@/lib/auth", async (importOriginal) => {
  const real = await importOriginal<typeof import("@/lib/auth")>();
  return {
    ...real,
    requireUser: vi.fn(async () => {
      if (!state.user) throw new Error("redirect to sign-in");
      return real.getUserById(state.user.id);
    }),
    getCurrentUser: vi.fn(async () => (state.user ? real.getUserById(state.user.id) : null)),
  };
});

import AdminPage from "@/app/app/admin/page";
import FixLayout from "@/app/app/projects/[id]/fix/layout";
import { requireUser } from "@/lib/auth";
import { giveSubscription } from "@/lib/billing/test-helpers";
import { projectAccess, repoPreviews } from "@/lib/db/schema";
import { overviewRedirect } from "./links";
import OverviewPage from "@/app/app/page";
import FixPage from "@/app/app/projects/[id]/fix/page";
import ProjectPage from "@/app/app/projects/[id]/page";
import NewProjectPage from "@/app/app/projects/new/page";
import { metricsDaily, users } from "@/lib/db/schema";
import { useTestDb } from "@/test/helpers/db";
import { scanProject } from "./scan";
import { fakeGitHub, type FakeRepo } from "./testing/fake-github";
import { resetEnvCache } from "@/lib/env";
import { clearTestEnv, makeInstallation, makeProject, makeUser, peekNextGithubId, setTestEnv } from "./testing/fixtures";

const t = useTestDb();
const CHAT = 'from openai import OpenAI\nclient = OpenAI()\nclient.chat.completions.create(model="gpt-4o", messages=[])\n';
const repo: FakeRepo = { id: 9, fullName: "acme/app", files: { "app.py": CHAT, "train.py": 'M = "ft:gpt-4o-mini-2024-07-18:acme::x1"\n' } };
const sp = (v: Record<string, string> = {}) => Promise.resolve(v);
const html = async (el: Promise<React.ReactElement> | React.ReactElement) => renderToStaticMarkup(await el);

beforeEach(() => setTestEnv());
afterEach(() => {
  clearTestEnv();
  vi.unstubAllGlobals();
  state.user = null;
});

async function signIn(login = "octocat") {
  const user = await makeUser(t.db, login);
  state.user = { id: user.id, login: user.login };
  return user;
}

describe("dashboard pages render", () => {
  it("overview without an installation shows the install step and its permissions", async () => {
    setTestEnv({ GITHUB_APP_SLUG: "breakdate-test" });
    await signIn();
    const out = await html(OverviewPage({ searchParams: sp() }));
    expect(out).toContain("Step 1: install the Breakdate GitHub App");
    expect(out).toContain("https://github.com/apps/breakdate-test/installations/new");
    expect(out).toContain("Contents");
    expect(out).toContain("Read and write");
    expect(out).toContain("never pushes to your default branch");
    expect(out).not.toMatch(/[\u2013\u2014]/);
  });

  it("overview with projects shows groups, the first break and counts; unknown codes show nothing", async () => {
    const user = await signIn();
    await makeInstallation(t.db, 77, "acme", [user.id]);
    const p = await makeProject(t.db, { userId: user.id, repoFullName: "acme/app", repoId: 9, installationId: 77 });
    vi.stubGlobal("fetch", fakeGitHub({ repos: [repo] }).fetch);
    await scanProject(p.id, { today: "2026-12-22" });
    const out = await html(OverviewPage({ searchParams: sp({ error: "<script>x</script>", notice: "added" }) }));
    expect(out).toContain("acme/app");
    expect(out).toContain("No client");
    expect(out).toContain("14 Jan 2027");
    expect(out).toContain("OpenAI shuts down gpt-4o");
    expect(out).toContain("Project added.");
    expect(out).not.toContain("<script>x");
    expect(out).toContain("of 3 public repos used on the Free plan");
  });

  it("add project lists the user's repos and marks private ones on Free", async () => {
    const user = await signIn();
    await makeInstallation(t.db, 77, "acme", [user.id]);
    vi.stubGlobal(
      "fetch",
      fakeGitHub({
        repos: [repo, { id: 10, fullName: "acme/secret", private: true, files: {} }],
        installations: [{ id: 77, login: "acme", repoIds: [9, 10] }],
      }).fetch,
    );
    const out = await html(NewProjectPage({ searchParams: sp({ error: "plan-private" }) }));
    expect(out).toContain('value="77:9"');
    expect(out).toContain("acme/secret");
    expect(out).toContain("Needs a paid plan or Fix-now");
    expect(out).toContain("Private repos need the Care or Agency plan");
    expect(out).toContain("$29/month");
    expect(out).toContain("$19 once");
  });

  it("project page shows findings with dates and sources, and the remove step", async () => {
    const user = await signIn();
    await makeInstallation(t.db, 77, "acme", [user.id]);
    const p = await makeProject(t.db, { userId: user.id, repoFullName: "acme/app", repoId: 9, installationId: 77 });
    vi.stubGlobal("fetch", fakeGitHub({ repos: [repo] }).fetch);
    await scanProject(p.id, { today: "2026-12-22" });
    const out = await html(ProjectPage({ params: Promise.resolve({ id: p.id }), searchParams: sp() }));
    expect(out).toContain("Prepare fix");
    expect(out).toContain("app.py:3");
    expect(out).toContain("gpt-4o");
    expect(out).toContain("Official");
    expect(out).toContain("developers.openai.com");
    expect(out).toContain(`Type acme/app to confirm`);
  });

  it("project page is a 404 for another user's project and for a malformed id", async () => {
    const owner = await makeUser(t.db, "owner");
    const p = await makeProject(t.db, { userId: owner.id, repoFullName: "owner/app", installationId: null });
    await signIn("intruder");
    await expect(ProjectPage({ params: Promise.resolve({ id: p.id }), searchParams: sp() })).rejects.toThrow(/NEXT_HTTP_ERROR_FALLBACK;404/);
    await expect(ProjectPage({ params: Promise.resolve({ id: "nope" }), searchParams: sp() })).rejects.toThrow(/NEXT_HTTP_ERROR_FALLBACK;404/);
    await expect(FixPage({ params: Promise.resolve({ id: p.id }), searchParams: sp() })).rejects.toThrow(/NEXT_HTTP_ERROR_FALLBACK;404/);
  });

  it("prepare fix shows the diff, every change, the manual steps and the button with the base commit", async () => {
    const user = await signIn();
    await makeInstallation(t.db, 77, "acme", [user.id]);
    const p = await makeProject(t.db, { userId: user.id, repoFullName: "acme/app", repoId: 9, installationId: 77 });
    const gh = fakeGitHub({ repos: [repo] });
    vi.stubGlobal("fetch", gh.fetch);
    const out = await html(FixPage({ params: Promise.resolve({ id: p.id }), searchParams: sp() }));
    expect(out).toContain("+client.chat.completions.create(model=&quot;gpt-6-luna&quot;, reasoning_effort=&quot;none&quot;");
    expect(out).toContain("Every change");
    expect(out).toContain("Manual steps");
    expect(out).toContain('name="base" value="1111111111111111111111111111111111111111"');
    expect(out).toMatch(/breakdate\/fix-\d{4}-\d{2}-\d{2}/);
    expect(gh.writes()).toEqual([]);
  });

  it("admin is a 404 for everyone but the listed GitHub ids, and shows the funnel for them", async () => {
    // Admins are listed by numeric GitHub id, never by login (logins can be renamed and re-registered).
    process.env.ADMIN_GITHUB_IDS = String(peekNextGithubId() + 1);
    resetEnvCache();
    await signIn("boss");
    await expect(AdminPage()).rejects.toThrow(/NEXT_HTTP_ERROR_FALLBACK;404/);
    await t.db.delete(users);
    await signIn("octocat");
    await t.db.insert(metricsDaily).values({ day: new Date().toISOString().slice(0, 10), event: "check_run", count: 7 });
    const out = await html(AdminPage());
    expect(out).toContain("Funnel, last 30 days");
    expect(out).toContain("Checks");
    expect(out).toContain(">7<");
    expect(out).toContain("Paying customers");
  });

  it("overview sends GitHub's setup visit to the installation sync, and the checker's add link to Add project", async () => {
    await signIn();
    const digest = async (q: Record<string, string>) => {
      try {
        await OverviewPage({ searchParams: sp(q) });
        return null;
      } catch (err) {
        return String((err as { digest?: string }).digest ?? err);
      }
    };
    expect(await digest({ installation_id: "99", setup_action: "install" })).toContain("/api/github/setup?setup_action=install");
    expect(await digest({ add: "Acme/App" })).toContain("/app/projects/new?add=Acme%2FApp");
    // Anything that is not a GitHub owner/name is dropped and the overview renders.
    expect(await digest({ add: "<script>/x" })).toBeNull();
    expect(overviewRedirect({ setup_action: "evil" })).toBeNull();
    expect(overviewRedirect({ add: "https://github.com/acme/app" })).toBe("/app/projects/new?add=acme%2Fapp");
  });

  it("add project preselects the repo from ?add=, or says how to give the app access", async () => {
    const user = await signIn();
    await makeInstallation(t.db, 77, "acme", [user.id]);
    vi.stubGlobal("fetch", fakeGitHub({ repos: [repo], installations: [{ id: 77, login: "acme", repoIds: [9] }] }).fetch);
    const hit = await html(NewProjectPage({ searchParams: sp({ add: "acme/APP" }) }));
    expect(hit).toContain("acme/app is selected below.");
    expect(hit).toMatch(/value="77:9"[^>]*checked=""|checked=""[^>]*value="77:9"/);
    const miss = await html(NewProjectPage({ searchParams: sp({ add: "acme/other" }) }));
    expect(miss).toContain("The Breakdate GitHub App cannot see acme/other yet.");
    expect(miss).not.toContain('checked=""');
  });

  it("add project offers a counts-only check for private repos the plan does not cover, and shows the result", async () => {
    const user = await signIn();
    await makeInstallation(t.db, 77, "acme", [user.id]);
    vi.stubGlobal(
      "fetch",
      fakeGitHub({ repos: [repo, { id: 10, fullName: "acme/secret", private: true, files: {} }], installations: [{ id: 77, login: "acme", repoIds: [9, 10] }] }).fetch,
    );
    const list = await html(NewProjectPage({ searchParams: sp() }));
    expect(list).toContain('formAction="/api/projects/preview"');
    expect(list).toContain('value="77:10"');
    expect(list).toContain("Check acme/secret first");

    const [mine] = await t.db
      .insert(repoPreviews)
      .values({ userId: user.id, installationId: 77, repoId: 10, repoFullName: "acme/secret", commitSha: "1".repeat(40), status: "done", breakingCount: 5, editCount: 4, fileCount: 2, manualCount: 1 })
      .returning();
    const shown = await html(NewProjectPage({ searchParams: sp({ preview: mine!.id, notice: "previewed" }) }));
    expect(shown).toContain("A fix pull request would change 4 lines in 2 files.");
    // Paying goes straight to checkout for this repo, now that the buyer has seen the counts.
    expect(shown).toContain("Pay $19 for Fix-now on acme/secret");
    expect(shown).toMatch(/<form[^>]*action="\/api\/billing\/checkout"/);
    expect(shown).toContain('name="plan" value="fixnow"');
    expect(shown).toContain('name="repo" value="acme/secret"');
    expect(shown).not.toMatch(/[\u2013\u2014]/);

    const [none] = await t.db
      .insert(repoPreviews)
      .values({ userId: user.id, installationId: 77, repoId: 10, repoFullName: "acme/secret", status: "done", breakingCount: 2, editCount: 0, fileCount: 0, manualCount: 2 })
      .returning();
    const noPr = await html(NewProjectPage({ searchParams: sp({ preview: none!.id }) }));
    expect(noPr).toContain("would not open a pull request");
    expect(noPr).not.toContain("Pay $19 for Fix-now");

    // From the Fix-now button on /pricing: the page says to check the repo first.
    const fromPricing = await html(NewProjectPage({ searchParams: sp({ plan: "fixnow" }) }));
    expect(fromPricing).toContain("Fix-now: check the repo first");
    expect(fromPricing).toContain("Breakdate shows how many lines it can change before you pay.");
    expect(list).not.toContain("Fix-now: check the repo first");

    // Another user's preview id shows nothing.
    const other = await makeUser(t.db, "other");
    const [theirs] = await t.db
      .insert(repoPreviews)
      .values({ userId: other.id, installationId: 77, repoId: 10, repoFullName: "other/secret", status: "done", editCount: 9 })
      .returning();
    expect(await html(NewProjectPage({ searchParams: sp({ preview: theirs!.id }) }))).not.toContain("other/secret");
  });

  it("project page shows the email alerts switch, and why a private project is paused", async () => {
    const user = await makeUser(t.db, "mailer", { email: "mailer@example.com" });
    state.user = { id: user.id, login: user.login };
    await giveSubscription(t.db, user.id, { plan: "care" });
    await makeInstallation(t.db, 77, "acme", [user.id]);
    const p = await makeProject(t.db, { userId: user.id, repoFullName: "acme/secret", repoId: 10, installationId: 77, private: true });
    const on = await html(ProjectPage({ params: Promise.resolve({ id: p.id }), searchParams: sp() }));
    expect(on).toContain('id="alerts"');
    expect(on).toContain("mailer@example.com");
    expect(on).toContain("Turn off emails");
    await t.db.insert(projectAccess).values({ projectId: p.id, status: "no-access" });
    const paused = await html(ProjectPage({ params: Promise.resolve({ id: p.id }), searchParams: sp() }));
    expect(paused).toContain("GitHub no longer lists this repo for your account.");
    expect(paused).toContain("Paused");
    // Scan now stays, so the owner can check again once access is back.
    expect(paused).toContain("Scan now");
  });

  it("project page explains a missing email", async () => {
    const user = await signIn();
    const p = await makeProject(t.db, { userId: user.id, repoFullName: "acme/app", repoId: 9, installationId: null });
    const out = await html(ProjectPage({ params: Promise.resolve({ id: p.id }), searchParams: sp() }));
    expect(out).toContain("Breakdate has no email address for you.");
    // The app asks for the Email addresses permission, so a public email is no longer the only way.
    expect(out).toContain("approve the Email addresses permission if GitHub asks");
    expect(out).not.toContain("only if it is public on your GitHub profile");
  });

  it("prepare fix offers the env and config option and the .patch download", async () => {
    const user = await signIn();
    await makeInstallation(t.db, 77, "acme", [user.id]);
    const p = await makeProject(t.db, { userId: user.id, repoFullName: "acme/app", repoId: 9, installationId: 77 });
    vi.stubGlobal("fetch", fakeGitHub({ repos: [repo] }).fetch);
    const out = await html(FixPage({ params: Promise.resolve({ id: p.id }), searchParams: sp({ swap: "1" }) }));
    expect(out).toContain("Also change model names in env and config files. I will set reasoning effort myself.");
    expect(out).toContain('<input id="swap" type="checkbox" name="swap" checked="" value="1"/>');
    expect(out).toContain('<input type="hidden" name="swap" value="1"/>');
    expect(out).toContain(`/api/projects/${p.id}/patch?base=1111111111111111111111111111111111111111&amp;swap=1`);
    expect(out).toContain("Download .patch");
  });

  it("the fix layout checks sign-in with the fix page as returnTo, and ownership, before the loading screen", async () => {
    const owner = await makeUser(t.db, "owner");
    const p = await makeProject(t.db, { userId: owner.id, repoFullName: "owner/app", installationId: null });
    await expect(FixLayout({ children: null, params: Promise.resolve({ id: p.id }) })).rejects.toThrow(/redirect to sign-in/);
    expect(vi.mocked(requireUser)).toHaveBeenLastCalledWith({ returnTo: `/app/projects/${p.id}/fix` });
    await signIn("intruder");
    await expect(FixLayout({ children: null, params: Promise.resolve({ id: p.id }) })).rejects.toThrow(/NEXT_HTTP_ERROR_FALLBACK;404/);
    state.user = { id: owner.id, login: owner.login };
    expect(await FixLayout({ children: "ok", params: Promise.resolve({ id: p.id }) })).toBe("ok");
  });
});

