import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/github/installation", () => ({ getInstallationToken: vi.fn(async (id: number) => `inst-${id}`) }));

import { GET as cronScan } from "@/app/api/cron/scan/route";
import type { ScanResult } from "@breakdate/core";
import { DATA_AS_OF } from "@breakdate/data";
import { projects, scans } from "@/lib/db/schema";
import { useTestDb } from "@/test/helpers/db";
import { giveSubscription } from "@/lib/billing/test-helpers";
import { MAX_PER_USER, pickDueProjects, scanDueProjects } from "./cron";
import { scanProject, summarize } from "./scan";
import { fakeGitHub, HEAD_SHA, type FakeRepo } from "./testing/fake-github";
import { clearTestEnv, makeInstallation, makeProject, makeUser, setTestEnv } from "./testing/fixtures";

const t = useTestDb();
const CHAT = 'from openai import OpenAI\nclient = OpenAI()\nclient.chat.completions.create(model="gpt-4o", messages=[])\n';
const repo = (id: number, name: string, extra: Partial<FakeRepo> = {}): FakeRepo => ({ id, fullName: name, files: { "app.py": CHAT }, ...extra });

beforeEach(() => setTestEnv({ CRON_SECRET: "cron-secret-for-tests-123" }));
afterEach(() => {
  clearTestEnv();
  vi.unstubAllGlobals();
});

describe("summarize", () => {
  it("counts as fixable only lines that break, so it is never more than the breaking count", () => {
    const f = (severity: "breaks" | "changes" | "info", fixable: boolean) => ({ severity, fixable }) as ScanResult["findings"][number];
    const result = { findings: [f("breaks", true), f("breaks", false), f("changes", true), f("info", false)], filesScanned: 1, filesSkipped: 0, byEvent: {} } as ScanResult;
    expect(summarize(result)).toEqual({ breakingCount: 2, fixableCount: 1, earliestDate: null });
  });
});

describe("scanProject", () => {
  it("downloads the default branch head, scans it and stores the counts", async () => {
    const user = await makeUser(t.db);
    await makeInstallation(t.db, 77, "acme", [user.id]);
    const p = await makeProject(t.db, { userId: user.id, repoFullName: "acme/app", repoId: 9, installationId: 77, defaultBranch: null });
    const gh = fakeGitHub({ repos: [repo(9, "acme/app", { defaultBranch: "trunk" })] });
    vi.stubGlobal("fetch", gh.fetch);
    const scan = await scanProject(p.id, { today: "2026-12-22" });
    expect(scan).toMatchObject({
      projectId: p.id,
      status: "done",
      commitSha: HEAD_SHA,
      breakingCount: 1,
      fixableCount: 1,
      earliestDate: "2027-01-14",
      dataAsOf: DATA_AS_OF,
      error: null,
    });
    expect(scan.result?.findings[0]).toMatchObject({ file: "app.py", line: 3, match: "gpt-4o", daysLeft: 23 });
    const [after] = await t.db.select().from(projects).where(eq(projects.id, p.id));
    expect(after!.defaultBranch).toBe("trunk");
    expect(after!.lastScanAt).toBeInstanceOf(Date);
    expect(gh.writes()).toEqual([]);
    expect(gh.log()).toEqual([
      "GET /user/installations/77/repositories",
      "GET /repos/acme/app",
      "GET /repos/acme/app/git/ref/heads/trunk",
      `GET /repos/acme/app/tarball/${HEAD_SHA}`,
    ]);
  });

  it("stores a short, safe error when GitHub refuses", async () => {
    const user = await makeUser(t.db);
    const p = await makeProject(t.db, { userId: user.id, repoFullName: "acme/gone", repoId: 9, installationId: null, private: false });
    vi.stubGlobal("fetch", fakeGitHub({ repos: [] }).fetch);
    const scan = await scanProject(p.id);
    expect(scan.status).toBe("error");
    expect(scan.error).toMatch(/cannot reach this repo/);
    expect((await t.db.select().from(scans))[0]!.status).toBe("error");
  });

  it("pauses scans of a private repo that no plan covers", async () => {
    const user = await makeUser(t.db);
    await makeInstallation(t.db, 77, "acme", [user.id]);
    const p = await makeProject(t.db, { userId: user.id, repoFullName: "acme/secret", repoId: 9, installationId: 77, private: true });
    const gh = fakeGitHub({ repos: [repo(9, "acme/secret", { private: true })] });
    vi.stubGlobal("fetch", gh.fetch);
    const scan = await scanProject(p.id);
    expect(scan.status).toBe("error");
    expect(scan.error).toMatch(/Private repos need/);
    // Only the owner's access check ran; the installation token never read the repo.
    expect(gh.log()).toEqual(["GET /user/installations/77/repositories"]);
  });

  it("pauses scans of a project over the plan's project limit, after a downgrade", async () => {
    const user = await makeUser(t.db);
    // Four public projects on Free (limit 3): the newest one is paused, the oldest three still scan.
    const made = [];
    for (let i = 0; i < 4; i++) {
      made.push(
        await makeProject(t.db, { userId: user.id, repoFullName: `acme/r${i}`, repoId: 10 + i, installationId: null, createdAt: new Date(Date.UTC(2026, 11, 1 + i)) }),
      );
    }
    const gh = fakeGitHub({ repos: made.map((p, i) => repo(10 + i, `acme/r${i}`)) });
    vi.stubGlobal("fetch", gh.fetch);
    const paused = await scanProject(made[3]!.id, { today: "2026-12-22" });
    expect(paused.status).toBe("error");
    expect(paused.error).toMatch(/The Free plan watches up to 3 public repos/);
    expect(gh.log().some((l) => l.includes("/tarball/"))).toBe(false);
    expect((await scanProject(made[0]!.id, { today: "2026-12-22" })).status).toBe("done");
  });

  it("returns an unsaved error row for an unknown project", async () => {
    const scan = await scanProject("00000000-0000-4000-8000-000000000000");
    expect(scan).toMatchObject({ status: "error", projectId: null, error: "Project not found." });
    expect(await t.db.select().from(scans)).toEqual([]);
  });

  it("does not start a second scan while one is running", async () => {
    const user = await makeUser(t.db);
    const p = await makeProject(t.db, { userId: user.id, repoFullName: "acme/app", repoId: 9, installationId: null });
    const [running] = await t.db.insert(scans).values({ projectId: p.id, repoFullName: "acme/app", status: "running" }).returning();
    const gh = fakeGitHub({ repos: [repo(9, "acme/app")] });
    vi.stubGlobal("fetch", gh.fetch);
    const scan = await scanProject(p.id);
    expect(scan.id).toBe(running!.id);
    expect(gh.calls).toEqual([]);
  });
});

describe("weekly rescans", () => {
  it("needs the cron secret", async () => {
    const none = await cronScan(new Request("http://localhost:3000/api/cron/scan"));
    expect(none.status).toBe(401);
    const wrong = await cronScan(new Request("http://localhost:3000/api/cron/scan", { headers: { authorization: "Bearer nope" } }));
    expect(wrong.status).toBe(401);
  });

  it("scans projects not scanned for 6 days, oldest first, in batches", async () => {
    const user = await makeUser(t.db);
    await makeInstallation(t.db, 77, "acme", [user.id]);
    const now = new Date("2026-12-28T05:00:00Z");
    const fresh = await makeProject(t.db, { userId: user.id, repoFullName: "acme/fresh", repoId: 1, installationId: 77, lastScanAt: new Date("2026-12-27T00:00:00Z") });
    const old = await makeProject(t.db, { userId: user.id, repoFullName: "acme/old", repoId: 2, installationId: 77, lastScanAt: new Date("2026-12-01T00:00:00Z") });
    const never = await makeProject(t.db, { userId: user.id, repoFullName: "acme/never", repoId: 3, installationId: 77 });
    const locked = await makeProject(t.db, { userId: user.id, repoFullName: "acme/locked", repoId: 4, installationId: null, private: true });
    vi.stubGlobal("fetch", fakeGitHub({ repos: [repo(1, "acme/fresh"), repo(2, "acme/old"), repo(3, "acme/never")] }).fetch);

    const first = await scanDueProjects({ batchSize: 1, now: () => now, alerts: false });
    expect(first).toEqual({ scanned: 1, failed: 0, remaining: 1 });
    const scanned1 = (await t.db.select().from(scans)).map((s) => s.projectId);
    expect(scanned1).toEqual([never.id]);

    const second = await scanDueProjects({ batchSize: 10, now: () => now, alerts: false });
    expect(second).toEqual({ scanned: 1, failed: 0, remaining: 0 });
    const ids = (await t.db.select().from(scans)).map((s) => s.projectId);
    expect(ids).toContain(old.id);
    expect(ids).not.toContain(fresh.id);
    expect(ids).not.toContain(locked.id);
  });

  it("answers with counts through the route", async () => {
    const res = await cronScan(new Request("http://localhost:3000/api/cron/scan", { headers: { authorization: "Bearer cron-secret-for-tests-123" } }));
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ ok: true, scanned: 0, failed: 0, remaining: 0, alerts: { skipped: "email-not-configured" } });
  });
});

describe("fair order for the rescans", () => {
  it("puts paying accounts first, then one project per account in turn, at most 5 per account", async () => {
    const now = new Date("2026-12-28T05:00:00Z");
    const big = await makeUser(t.db, "many-free-projects");
    const small = await makeUser(t.db, "one-project");
    const paying = await makeUser(t.db, "care-customer");
    await giveSubscription(t.db, paying.id, { plan: "care" });
    const bigIds: string[] = [];
    for (let i = 0; i < 8; i++) {
      const p = await makeProject(t.db, { userId: big.id, repoFullName: `big/r${i}`, repoId: 100 + i, installationId: null, lastScanAt: new Date(`2026-11-0${i + 1}T00:00:00Z`) });
      bigIds.push(p.id);
    }
    const smallP = await makeProject(t.db, { userId: small.id, repoFullName: "small/r", repoId: 200, installationId: null, lastScanAt: new Date("2026-12-10T00:00:00Z") });
    const payP = await makeProject(t.db, { userId: paying.id, repoFullName: "pay/r", repoId: 300, installationId: null, lastScanAt: new Date("2026-12-20T00:00:00Z") });

    const order = await pickDueProjects(now, 25);
    // The paying account first even though its project was scanned most recently.
    expect(order[0]).toBe(payP.id);
    // Then every account's oldest project before anyone's second.
    expect(order.slice(1, 3).sort()).toEqual([bigIds[0], smallP.id].sort());
    // The big account gets at most 5 this run, oldest first.
    expect(order.filter((id) => bigIds.includes(id))).toEqual(bigIds.slice(0, MAX_PER_USER));
    expect(order).toHaveLength(2 + MAX_PER_USER);
  });

  it("claims a project before scanning it, so a second overlapping run skips it", async () => {
    const user = await makeUser(t.db);
    const p = await makeProject(t.db, { userId: user.id, repoFullName: "acme/app", repoId: 9, installationId: null });
    vi.stubGlobal("fetch", fakeGitHub({ repos: [repo(9, "acme/app")] }).fetch);
    const now = () => new Date("2026-12-28T05:00:00Z");
    const [a, b] = await Promise.all([scanDueProjects({ now, alerts: false }), scanDueProjects({ now, alerts: false })]);
    expect(a.scanned + b.scanned).toBe(1);
    expect((await t.db.select().from(scans)).filter((s) => s.projectId === p.id)).toHaveLength(1);
  });

  it("does not pick the same project again on the next hourly run after a scan that died", async () => {
    const user = await makeUser(t.db);
    const p = await makeProject(t.db, { userId: user.id, repoFullName: "acme/huge", repoId: 9, installationId: null });
    // The function was killed mid-scan: a "running" row is left and the scan never finished.
    vi.stubGlobal("fetch", async () => {
      throw new Error("killed");
    });
    const now = () => new Date("2026-12-28T05:00:00Z");
    vi.spyOn(console, "error").mockImplementation(() => {});
    await scanDueProjects({ now, alerts: false });
    const next = await pickDueProjects(new Date("2026-12-28T06:00:00Z"), 25);
    expect(next).not.toContain(p.id);
  });
});
