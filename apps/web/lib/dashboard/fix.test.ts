import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/github/installation", () => ({ getInstallationToken: vi.fn(async (id: number) => `inst-${id}`) }));

import { POST as prRoute } from "@/app/api/projects/[id]/pull-request/route";
import { GET as patchRoute } from "@/app/api/projects/[id]/patch/route";
import { fixPrs, metricsDaily } from "@/lib/db/schema";
import { giveSubscription } from "@/lib/billing/test-helpers";
import { useTestDb } from "@/test/helpers/db";
import { buildPrText, escapeMarkdown, FixError, inlineCode, openFixPullRequest, planFromFiles, prepareFix } from "./fix";
import { fakeGitHub, HEAD_SHA, NEW_COMMIT_SHA, type FakeRepo } from "./testing/fake-github";
import { clearTestEnv, cookieFor, formPost, get, location, makeInstallation, makeProject, makeUser, params, setTestEnv } from "./testing/fixtures";

const t = useTestDb();
const TODAY = "2026-12-22";

const CHAT = 'from openai import OpenAI\nclient = OpenAI()\nresp = client.chat.completions.create(model="gpt-4o", messages=[{"role": "user", "content": "hi"}])\n';
const FINE_TUNE = 'MODEL = "ft:gpt-4o-mini-2024-07-18:acme::abc123"\nclient.chat.completions.create(model=MODEL, messages=[])\n';

function appRepo(extra: Partial<FakeRepo> = {}): FakeRepo {
  return {
    id: 9,
    fullName: "acme/app",
    defaultBranch: "main",
    files: { "src/chat.py": CHAT, "train.py": FINE_TUNE, "requirements.txt": "openai==2.50.0\n", "README.md": "# app\n" },
    modes: { "src/chat.py": "100755" },
    ...extra,
  };
}

async function setup(repo: FakeRepo = appRepo(), opts: { link?: boolean } = {}) {
  const user = await makeUser(t.db);
  await makeInstallation(t.db, 77, "acme", opts.link === false ? [] : [user.id]);
  const project = await makeProject(t.db, { userId: user.id, repoFullName: repo.fullName, repoId: repo.id, installationId: 77, private: Boolean(repo.private) });
  const gh = fakeGitHub({ repos: [repo] });
  vi.stubGlobal("fetch", gh.fetch);
  return { user, project, gh, repo };
}

beforeEach(() => setTestEnv());
afterEach(() => {
  clearTestEnv();
  vi.unstubAllGlobals();
});

describe("prepareFix", () => {
  it("builds the diff and manual steps from the default branch head, writing nothing", async () => {
    const { project, gh } = await setup();
    const fix = await prepareFix(project, { today: TODAY });
    expect(fix).toMatchObject({ repoFullName: "acme/app", defaultBranch: "main", baseSha: HEAD_SHA, branch: "breakdate/fix-2026-12-22" });
    expect(fix.files.map((f) => f.path)).toEqual(["src/chat.py"]);
    expect(fix.diff).toContain('-resp = client.chat.completions.create(model="gpt-4o"');
    expect(fix.diff).toContain('+resp = client.chat.completions.create(model="gpt-6-luna", reasoning_effort="none"');
    expect(fix.changes).toEqual([
      { file: "src/chat.py", line: 3, before: "gpt-4o", after: "gpt-6-luna", ruleId: "model-id" },
      { file: "src/chat.py", line: 3, before: "", after: ' reasoning_effort="none",', ruleId: "add-reasoning-effort-none" },
    ]);
    expect(fix.manual.map((m) => [m.file, m.ruleId])).toContainEqual(["train.py", "fine-tune-id"]);
    expect(fix.events.map((e) => e.id)).toContain("openai-2027-01-14-gpt-4o");
    expect(gh.writes()).toEqual([]);
    // First the owner's access, with their own token; then every repo call with the installation token.
    expect(gh.calls[0]).toMatchObject({ path: "/user/installations/77/repositories?per_page=100&page=1", token: "ghu_user" });
    expect(new Set(gh.calls.slice(1).map((c) => c.token))).toEqual(new Set(["inst-77"]));
  });

  it("refuses a private repo when no plan covers it, before the installation token reads anything", async () => {
    const { project, gh } = await setup(appRepo({ private: true }));
    await expect(prepareFix(project, { today: TODAY })).rejects.toMatchObject({ code: "plan-private" });
    expect(gh.log()).toEqual(["GET /user/installations/77/repositories"]);
  });

  it("works for a private repo on Care", async () => {
    const { project, user } = await setup(appRepo({ private: true }));
    await giveSubscription(t.db, user.id, { plan: "care" });
    const fix = await prepareFix(project, { today: TODAY });
    expect(fix.files).toHaveLength(1);
  });
});

describe("openFixPullRequest", () => {
  it("calls the Git Data API in order, creates a new branch, and never touches the default branch", async () => {
    const { user, project, gh } = await setup();
    const pr = await openFixPullRequest(user.id, project.id, { baseSha: HEAD_SHA }, { today: TODAY });

    const log = gh.log();
    const firstWrite = log.findIndex((l) => !l.startsWith("GET "));
    // Reads first: repo, head ref, tarball, base commit, trees on the changed file's path.
    expect(log.slice(0, firstWrite)).toEqual([
      "GET /user/installations/77/repositories",
      "GET /repos/acme/app",
      "GET /repos/acme/app/git/ref/heads/main",
      `GET /repos/acme/app/tarball/${HEAD_SHA}`,
      `GET /repos/acme/app/git/commits/${HEAD_SHA}`,
      "GET /repos/acme/app/git/trees/tree-9-root",
      "GET /repos/acme/app/git/trees/tree-9-src",
    ]);
    // Then writes, in this order only.
    expect(log.slice(firstWrite)).toEqual([
      "POST /repos/acme/app/git/blobs",
      "POST /repos/acme/app/git/trees",
      "POST /repos/acme/app/git/commits",
      "POST /repos/acme/app/git/refs",
      "POST /repos/acme/app/pulls",
    ]);

    const writes = gh.writes();
    const blob = writes[0]!.body!;
    expect(blob.encoding).toBe("base64");
    expect(Buffer.from(String(blob.content), "base64").toString("utf8")).toContain('model="gpt-6-luna", reasoning_effort="none"');
    expect(writes[1]!.body).toEqual({
      base_tree: "tree-9-root",
      // The executable bit of the file is kept.
      tree: [{ path: "src/chat.py", mode: "100755", type: "blob", sha: "newblob-1" }],
    });
    expect(writes[2]!.body).toMatchObject({ tree: "newtree-1", parents: [HEAD_SHA] });
    expect(writes[3]!.body).toEqual({ ref: "refs/heads/breakdate/fix-2026-12-22", sha: NEW_COMMIT_SHA });
    expect(writes[4]!.body).toMatchObject({ head: "breakdate/fix-2026-12-22", base: "main" });

    // Nothing ever updates a ref, and nothing names the default branch as a target.
    expect(gh.calls.some((c) => c.method === "PATCH" || c.method === "PUT" || c.method === "DELETE")).toBe(false);
    expect(writes.some((c) => JSON.stringify(c.body).includes("refs/heads/main"))).toBe(false);
    expect(writes.every((c) => c.token === "inst-77")).toBe(true);

    expect(pr).toMatchObject({ projectId: project.id, number: 42, url: "https://github.com/acme/app/pull/42", status: "open", branch: "breakdate/fix-2026-12-22", baseBranch: "main", baseSha: HEAD_SHA, commitSha: NEW_COMMIT_SHA, editsCount: 2, manualCount: 1 });
    expect(await t.db.select().from(fixPrs)).toHaveLength(1);
    expect((await t.db.select().from(metricsDaily)).map((m) => m.event)).toEqual(["fix_pr_opened"]);
  });

  it("writes a body that lists every change, every manual step, the sources and who prepared it", async () => {
    const { user, project, gh } = await setup();
    await openFixPullRequest(user.id, project.id, { baseSha: HEAD_SHA }, { today: TODAY });
    const pull = gh.writes().find((c) => c.path.endsWith("/pulls"))!.body!;
    const body = String(pull.body);
    expect(String(pull.title)).toBe("Breakdate: fix AI model shutdowns (first on 14 Jan 2027)");
    expect(body).toContain("prepared by [Breakdate](http://localhost:3000/)");
    expect(body).toContain("never pushes to `main`");
    expect(body).toContain("`src/chat.py` line 3: `gpt-4o` replaced with `gpt-6-luna`");
    expect(body).toContain('`src/chat.py` line 3: add ` reasoning_effort="none",`');
    expect(body).toContain("### Manual steps (1)");
    expect(body).toContain("- [ ] `train.py` line 1:");
    expect(body).toContain("https://developers.openai.com/api/docs/deprecations");
    expect(body).toContain("| 14 Jan 2027 | OpenAI shuts down gpt-4o");
    expect(body).not.toMatch(/[\u2013\u2014]/);
  });

  it("refuses when there is nothing to change, and writes nothing", async () => {
    const { user, project, gh } = await setup(appRepo({ files: { "train.py": FINE_TUNE } }));
    await expect(openFixPullRequest(user.id, project.id, { baseSha: HEAD_SHA }, { today: TODAY })).rejects.toMatchObject({ code: "no-edits" });
    expect(gh.writes()).toEqual([]);
    expect(await t.db.select().from(fixPrs)).toEqual([]);
  });

  it("refuses when the default branch moved since the fix was prepared", async () => {
    const { user, project, gh } = await setup();
    await expect(openFixPullRequest(user.id, project.id, { baseSha: "9".repeat(40) }, { today: TODAY })).rejects.toMatchObject({ code: "branch-moved" });
    expect(gh.writes()).toEqual([]);
  });

  it("picks the next branch name when today's already exists", async () => {
    const { user, project, gh } = await setup(appRepo({ branches: ["breakdate/fix-2026-12-22"] }));
    const pr = await openFixPullRequest(user.id, project.id, { baseSha: HEAD_SHA }, { today: TODAY });
    expect(pr.branch).toBe("breakdate/fix-2026-12-22-2");
    const refs = gh.writes().filter((c) => c.path.endsWith("/git/refs")).map((c) => c.body!.ref);
    expect(refs).toEqual(["refs/heads/breakdate/fix-2026-12-22", "refs/heads/breakdate/fix-2026-12-22-2"]);
    expect(gh.writes().find((c) => c.path.endsWith("/pulls"))!.body).toMatchObject({ head: "breakdate/fix-2026-12-22-2", base: "main" });
  });

  it("refuses to change a symlink and stops before any write", async () => {
    const { user, project, gh } = await setup(appRepo({ modes: { "src/chat.py": "120000" } }));
    await expect(openFixPullRequest(user.id, project.id, { baseSha: HEAD_SHA }, { today: TODAY })).rejects.toMatchObject({ code: "unsupported-file" });
    expect(gh.writes()).toEqual([]);
  });

  it("reports a refused pull request without recording it", async () => {
    const user = await makeUser(t.db);
    await makeInstallation(t.db, 77, "acme", [user.id]);
    const project = await makeProject(t.db, { userId: user.id, repoFullName: "acme/app", repoId: 9, installationId: 77 });
    vi.stubGlobal("fetch", fakeGitHub({ repos: [appRepo()], pullsStatus: 403 }).fetch);
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    await expect(openFixPullRequest(user.id, project.id, { baseSha: HEAD_SHA }, { today: TODAY })).rejects.toMatchObject({ code: "pr-failed" });
    warn.mockRestore();
    expect(await t.db.select().from(fixPrs)).toEqual([]);
  });

  it("refuses a user who is no longer linked to the installation", async () => {
    const { user, project, gh } = await setup(appRepo(), { link: false });
    await expect(openFixPullRequest(user.id, project.id, { baseSha: HEAD_SHA }, { today: TODAY })).rejects.toMatchObject({ code: "no-repo-access" });
    expect(gh.calls).toEqual([]);
  });

  it("refuses another user's project", async () => {
    const { project, gh } = await setup();
    const other = await makeUser(t.db, "other");
    await expect(openFixPullRequest(other.id, project.id, { baseSha: HEAD_SHA }, { today: TODAY })).rejects.toBeInstanceOf(FixError);
    expect(gh.calls).toEqual([]);
  });

  it("allows 5 fix pull requests per project per day", async () => {
    const { user, project, gh } = await setup();
    const base = { projectId: project.id, repoId: 9, repoFullName: "acme/app", url: "u", branch: "breakdate/fix-x", baseBranch: "main", baseSha: HEAD_SHA, commitSha: NEW_COMMIT_SHA };
    await t.db.insert(fixPrs).values([1, 2, 3, 4, 5].map((number) => ({ ...base, number })));
    await expect(openFixPullRequest(user.id, project.id, { baseSha: HEAD_SHA }, { today: TODAY })).rejects.toMatchObject({ code: "pr-limit" });
    expect(gh.calls).toEqual([]);
  });
});

describe("POST /api/projects/[id]/pull-request", () => {
  it("opens the pull request for a same-origin post and redirects to the project", async () => {
    const { user, project } = await setup();
    const res = await prRoute(formPost(`/api/projects/${project.id}/pull-request`, { base: HEAD_SHA }, { cookie: await cookieFor(user) }), params(project.id));
    expect(location(res)).toBe(`/app/projects/${project.id}?notice=pr-opened&pr=42`);
  });

  it("refuses cross-site posts and writes nothing", async () => {
    const { user, project, gh } = await setup();
    const res = await prRoute(formPost(`/api/projects/${project.id}/pull-request`, { base: HEAD_SHA }, { cookie: await cookieFor(user), site: "cross-site" }), params(project.id));
    expect(location(res)).toBe(`/app/projects/${project.id}?error=forbidden`);
    expect(gh.calls).toEqual([]);
  });

  it("sends refusals back to the prepare page with a code", async () => {
    const { user, project } = await setup(appRepo({ files: { "README.md": "nothing here\n" } }));
    const cookie = await cookieFor(user);
    const none = await prRoute(formPost(`/api/projects/${project.id}/pull-request`, { base: HEAD_SHA }, { cookie }), params(project.id));
    expect(location(none)).toBe(`/app/projects/${project.id}/fix?error=no-edits`);
    const bad = await prRoute(formPost(`/api/projects/${project.id}/pull-request`, { base: "main" }, { cookie }), params(project.id));
    expect(location(bad)).toBe(`/app/projects/${project.id}/fix?error=bad-request`);
  });
});

describe("pull request text", () => {
  it("keeps backticks and markdown in repo text from breaking out", () => {
    expect(inlineCode("a`b")).toBe("`` a`b ``");
    expect(inlineCode("x\ny")).toBe("`x y`");
    expect(escapeMarkdown("see [here](http://x) <b>")).toBe("see \\[here\\]\\(http://x\\) \\<b\\>");
  });

  it("shortens very long lists to stay under GitHub's limit", () => {
    const files = Array.from({ length: 3000 }, (_, i) => ({ path: `src/f${i}.py`, content: CHAT }));
    const fix = planFromFiles(files, TODAY);
    const text = buildPrText({ ...fix, baseSha: HEAD_SHA, defaultBranch: "main" });
    expect(text.body.length).toBeLessThanOrEqual(60_000);
    expect(text.body).toMatch(/and \d+ more\. See the Files changed tab\./);
  });
});

describe("model names in env and config files (swapModelOnly)", () => {
  const ENV_REPO = () => appRepo({ files: { ".env.example": "OPENAI_MODEL=gpt-4o\n", "README.md": "# app\n" } });

  it("leaves env files to a manual step by default, and changes them when asked", async () => {
    const { project } = await setup(ENV_REPO());
    const plain = await prepareFix(project, { today: TODAY });
    expect(plain.files).toEqual([]);
    expect(plain.manual.length).toBeGreaterThan(0);
    const swapped = await prepareFix(project, { today: TODAY }, { swapModelOnly: true });
    expect(swapped.swapModelOnly).toBe(true);
    expect(swapped.files.map((f) => f.path)).toEqual([".env.example"]);
    expect(swapped.files[0]!.content).toContain("gpt-6-luna");
    // The effort still has to be set by a person: it stays on the checklist.
    expect(swapped.manual.length).toBeGreaterThan(0);
  });

  it("opens the pull request with the same option the prepare page used", async () => {
    const { user, project, gh } = await setup(ENV_REPO());
    const cookie = await cookieFor(user);
    const none = await prRoute(formPost(`/api/projects/${project.id}/pull-request`, { base: HEAD_SHA }, { cookie }), params(project.id));
    expect(location(none)).toBe(`/app/projects/${project.id}/fix?error=no-edits`);
    const res = await prRoute(formPost(`/api/projects/${project.id}/pull-request`, { base: HEAD_SHA, swap: "1" }, { cookie }), params(project.id));
    expect(location(res)).toBe(`/app/projects/${project.id}?notice=pr-opened&pr=42`);
    const blob = gh.writes().find((c) => c.path.endsWith("/git/blobs"))!.body!;
    expect(Buffer.from(String(blob.content), "base64").toString("utf8")).toBe("OPENAI_MODEL=gpt-6-luna\n");
  });
});

describe("GET /api/projects/[id]/patch", () => {
  it("downloads the prepared change as a .patch file, writing nothing to GitHub", async () => {
    const { user, project, gh } = await setup();
    const res = await patchRoute(get(`/api/projects/${project.id}/patch?base=${HEAD_SHA}`, { cookie: await cookieFor(user) }), params(project.id));
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe("text/x-patch; charset=utf-8");
    expect(res.headers.get("content-disposition")).toBe('attachment; filename="breakdate-fix-acme-app-1111111.patch"');
    const body = await res.text();
    expect(body).toContain("git apply");
    expect(body).toContain("--- a/src/chat.py\n+++ b/src/chat.py");
    expect(body).toContain('+resp = client.chat.completions.create(model="gpt-6-luna", reasoning_effort="none"');
    expect(body).not.toMatch(/[\u2013\u2014]/);
    expect(gh.writes()).toEqual([]);
  });

  it("refuses when the branch moved, for another user, and when signed out", async () => {
    const { user, project } = await setup();
    const moved = await patchRoute(get(`/api/projects/${project.id}/patch?base=${"9".repeat(40)}`, { cookie: await cookieFor(user) }), params(project.id));
    expect(location(moved)).toBe(`/app/projects/${project.id}/fix?error=branch-moved`);
    const other = await makeUser(t.db, "other");
    const theirs = await patchRoute(get(`/api/projects/${project.id}/patch?base=${HEAD_SHA}`, { cookie: await cookieFor(other) }), params(project.id));
    expect(location(theirs)).toBe("/app?error=not-found");
    const anon = await patchRoute(get(`/api/projects/${project.id}/patch?base=${HEAD_SHA}`), params(project.id));
    expect(location(anon)).toBe(`/signin?returnTo=${encodeURIComponent(`/app/projects/${project.id}/fix`)}`);
  });
});
