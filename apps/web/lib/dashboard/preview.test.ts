import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/github/installation", () => ({ getInstallationToken: vi.fn(async (id: number) => `inst-${id}`) }));

import { POST as previewRoute } from "@/app/api/projects/preview/route";
import { giveFixNow, giveSubscription } from "@/lib/billing/test-helpers";
import { projects, repoPreviews } from "@/lib/db/schema";
import { useTestDb } from "@/test/helpers/db";
import { PREVIEWS_PER_DAY, previewPrivateRepo } from "./preview";
import { fakeGitHub, HEAD_SHA, type FakeRepo } from "./testing/fake-github";
import { clearTestEnv, cookieFor, formPost, location, makeInstallation, makeUser, setTestEnv } from "./testing/fixtures";

const t = useTestDb();
const CHAT = 'from openai import OpenAI\nclient = OpenAI()\nclient.chat.completions.create(model="gpt-4o", messages=[])\n';
const FINE_TUNE = 'M = "ft:gpt-4o-mini-2024-07-18:acme::x1"\n';
const secret = (files: Record<string, string>): FakeRepo => ({ id: 9, fullName: "acme/secret", private: true, files });

beforeEach(() => setTestEnv());
afterEach(() => {
  clearTestEnv();
  vi.unstubAllGlobals();
});

async function freeUser(repo: FakeRepo, repoIds = [repo.id]) {
  const user = await makeUser(t.db, "free");
  await makeInstallation(t.db, 77, "acme", [user.id]);
  const gh = fakeGitHub({ repos: [repo], installations: [{ id: 77, login: "acme", repoIds }] });
  vi.stubGlobal("fetch", gh.fetch);
  return { user, gh };
}

describe("previewPrivateRepo", () => {
  it("keeps counts only: lines Breakdate can change and steps that need a person", async () => {
    const { user, gh } = await freeUser(secret({ "app.py": CHAT, "train.py": FINE_TUNE }));
    const res = await previewPrivateRepo(user.id, { installationId: 77, repoId: 9 }, { token: "ghu_user", today: "2026-12-22" });
    expect(res.ok).toBe(true);
    const row = (await t.db.select().from(repoPreviews))[0]!;
    expect(row).toMatchObject({ userId: user.id, repoFullName: "acme/secret", commitSha: HEAD_SHA, status: "done", editCount: 2, fileCount: 1 });
    expect(row.manualCount).toBeGreaterThan(0);
    expect(row.breakingCount).toBeGreaterThan(0);
    // It is not a project, and nothing was written to GitHub.
    expect(await t.db.select().from(projects)).toEqual([]);
    expect(gh.writes()).toEqual([]);
    expect(gh.calls[0]!.token).toBe("ghu_user");
  });

  it("refuses a repo GitHub does not list for the user, before the installation token reads it", async () => {
    const { user, gh } = await freeUser(secret({ "app.py": CHAT }), []);
    const res = await previewPrivateRepo(user.id, { installationId: 77, repoId: 9 }, { token: "ghu_user" });
    expect(res).toMatchObject({ ok: false, error: "no-repo-access" });
    expect(gh.calls.some((c) => c.token === "inst-77")).toBe(false);
  });

  it("says no preview is needed when the plan or a Fix-now pass already covers the repo", async () => {
    const { user } = await freeUser(secret({ "app.py": CHAT }));
    await giveFixNow(t.db, user.id, { repoFullName: "acme/secret" });
    expect(await previewPrivateRepo(user.id, { installationId: 77, repoId: 9 }, { token: "ghu_user" })).toMatchObject({ ok: false, error: "preview-not-needed" });
    const care = await makeUser(t.db, "care");
    await makeInstallation(t.db, 77, "acme", [care.id]);
    await giveSubscription(t.db, care.id, { plan: "care" });
    expect(await previewPrivateRepo(care.id, { installationId: 77, repoId: 9 }, { token: "ghu_user" })).toMatchObject({ ok: false, error: "preview-not-needed" });
  });

  it(`allows ${PREVIEWS_PER_DAY} a day, even when they arrive at once`, async () => {
    const { user } = await freeUser(secret({ "app.py": CHAT }));
    const results = await Promise.all(
      Array.from({ length: PREVIEWS_PER_DAY + 3 }, () => previewPrivateRepo(user.id, { installationId: 77, repoId: 9 }, { token: "ghu_user" })),
    );
    expect(results.filter((r) => r.ok)).toHaveLength(PREVIEWS_PER_DAY);
    expect(results.filter((r) => !r.ok).every((r) => !r.ok && r.error === "preview-limit")).toBe(true);
    expect(await t.db.select().from(repoPreviews)).toHaveLength(PREVIEWS_PER_DAY);
  });
});

describe("POST /api/projects/preview", () => {
  it("runs for a same-origin post and returns to the add page with the preview id", async () => {
    const { user } = await freeUser(secret({ "app.py": CHAT }));
    const res = await previewRoute(formPost("/api/projects/preview", { preview: "77:9" }, { cookie: await cookieFor(user) }));
    const row = (await t.db.select().from(repoPreviews))[0]!;
    expect(location(res)).toBe(`/app/projects/new?notice=previewed&preview=${row.id}`);
    const cross = await previewRoute(formPost("/api/projects/preview", { preview: "77:9" }, { cookie: await cookieFor(user), site: "cross-site" }));
    expect(location(cross)).toBe("/app/projects/new?error=forbidden");
    const bad = await previewRoute(formPost("/api/projects/preview", { preview: "x" }, { cookie: await cookieFor(user) }));
    expect(location(bad)).toBe("/app/projects/new?error=bad-request");
  });
});
