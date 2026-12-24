// checkPublicRepo end to end: fake GitHub, real database (in-memory PGlite), no network.
import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DATA_AS_OF } from "@breakdate/data";
import { checkerRepos, checkerScanDetails, metricsDaily, scans } from "@/lib/db/schema";
import { resetEnvCache } from "@/lib/env";
import { rateLimit } from "@/lib/rate-limit";
import { useTestDb } from "@/test/helpers/db";
import { CHECK_LIMITS } from "./config";
import { endlessStream, FAKE_SHA, fakeGitHub, type FakeRepo } from "./fake-github";
import { checkFromCache, checkPublicRepo, getLatestPublicCheck, getLatestPublicScan, NOT_CHECKED_MESSAGE, type CheckSuccess } from "./index";
import { acquireCheckSlot } from "./isolate";

const t = useTestDb();
const NOW = new Date("2026-12-22T10:00:00Z");
const IP = "203.0.113.9";
const APP_FILES = {
  "src/chat.py": 'from openai import OpenAI\nclient = OpenAI()\nr = client.chat.completions.create(model="gpt-4o", temperature=0.2, messages=[])\n',
  ".env.example": "OPENAI_MODEL=gpt-4o-mini\n",
  "README.md": "Uses gpt-4o.\n",
};
const APP: FakeRepo = { fullName: "Acme/App", files: APP_FILES };

beforeEach(() => {
  process.env.SESSION_SECRET = "checker-test-secret-at-least-32-characters";
  resetEnvCache();
});
const SAVED_LIMITS = { ...CHECK_LIMITS };
afterEach(() => {
  delete process.env.SESSION_SECRET;
  delete process.env.GITHUB_PUBLIC_TOKEN;
  resetEnvCache();
  vi.restoreAllMocks();
  Object.assign(CHECK_LIMITS, SAVED_LIMITS);
});

async function metric(event: string): Promise<number> {
  const rows = await t.db.select().from(metricsDaily).where(eq(metricsDaily.event, event));
  return rows.reduce((n, r) => n + r.count, 0);
}

const minutes = (m: number) => new Date(NOW.getTime() + m * 60_000);

describe("checkPublicRepo: a fresh check", () => {
  it("downloads, scans, stores the scan and the fix preview, and counts check_run", async () => {
    const gh = fakeGitHub([APP]);
    const r = await checkPublicRepo("https://github.com/acme/app", { fetch: gh.fetch, now: NOW, ip: IP });
    expect(r.ok).toBe(true);
    const ok = r as CheckSuccess;
    expect(ok.repo).toBe("Acme/App");
    expect(ok.commitSha).toBe(FAKE_SHA);
    expect(ok.cached).toBe(false);
    expect(ok.scanDay).toBe("2026-12-22");
    expect(ok.defaultBranch).toBe("main");
    expect(ok.result.earliest).toMatchObject({ date: "2027-01-14", daysLeft: 23 });
    expect(ok.result.findings.map((f) => f.match)).toEqual(expect.arrayContaining(["gpt-4o", "gpt-4o-mini"]));
    expect(ok.fix?.edits).toBeGreaterThan(0);
    expect(ok.fix?.diff).toContain('+r = client.chat.completions.create(model="gpt-6-luna"');
    expect(ok.fix?.manual.length).toBeGreaterThan(0);
    expect(ok.archive).toMatchObject({ totalFiles: 3, textFiles: 3 });

    const [row] = await t.db.select().from(scans);
    expect(row).toMatchObject({
      projectId: null,
      repoFullName: "Acme/App",
      commitSha: FAKE_SHA,
      status: "done",
      earliestDate: "2027-01-14",
      dataAsOf: DATA_AS_OF,
    });
    expect(row!.breakingCount).toBeGreaterThanOrEqual(2);
    const [details] = await t.db.select().from(checkerScanDetails);
    expect(details!.scanId).toBe(row!.id);
    const repos = await t.db.select().from(checkerRepos);
    expect(repos.find((x) => x.key === "acme/app")).toMatchObject({ fullName: "Acme/App", latestScanId: row!.id, headSha: FAKE_SHA, lookup: "ok" });
    expect(await metric("check_run")).toBe(1);
    expect(gh.downloads()).toHaveLength(1);
  });

  it("refuses invalid names without calling GitHub", async () => {
    const gh = fakeGitHub([APP]);
    for (const bad of ["acme", "acme/..", "https://evil.example/acme/app", "acme/app; rm -rf /"]) {
      const r = await checkPublicRepo(bad, { fetch: gh.fetch, now: NOW });
      expect(r).toMatchObject({ ok: false, reason: "invalid" });
    }
    expect(gh.calls).toHaveLength(0);
  });

  it("never downloads a private repo, even with a token that can see it", async () => {
    process.env.GITHUB_PUBLIC_TOKEN = "test-public-token";
    resetEnvCache();
    const gh = fakeGitHub([{ fullName: "acme/secret", private: true, files: APP_FILES }]);
    const r = await checkPublicRepo("acme/secret", { fetch: gh.fetch, now: NOW });
    expect(r).toMatchObject({ ok: false, reason: "private" });
    expect(gh.downloads()).toHaveLength(0);
    expect(await t.db.select().from(scans)).toHaveLength(0);
  });

  it("says not found, and remembers it for a few minutes", async () => {
    const gh = fakeGitHub([]);
    expect(await checkPublicRepo("acme/missing", { fetch: gh.fetch, now: NOW })).toMatchObject({ ok: false, reason: "not-found" });
    const calls = gh.calls.length;
    const again = await checkPublicRepo("acme/missing", { fetch: gh.fetch, now: minutes(2) });
    expect(again).toMatchObject({ ok: false, reason: "not-found" });
    expect(gh.calls.length).toBe(calls);
    // "Check again" asks GitHub again.
    await checkPublicRepo("acme/missing", { fetch: gh.fetch, now: minutes(3), fresh: true });
    expect(gh.calls.length).toBeGreaterThan(calls);
  });
});

describe("checkPublicRepo: cache", () => {
  it("reuses the scan for the same commit, then skips GitHub entirely for a few minutes", async () => {
    const gh = fakeGitHub([APP]);
    const first = (await checkPublicRepo("acme/app", { fetch: gh.fetch, now: NOW, ip: IP })) as CheckSuccess;

    // Fresh lookup, same commit: GitHub is asked, nothing is downloaded.
    const second = await checkPublicRepo("acme/app", { fetch: gh.fetch, now: minutes(1), ip: IP, fresh: true });
    expect(second).toMatchObject({ ok: true, cached: true, scanId: first.scanId });
    expect(gh.downloads()).toHaveLength(1);
    expect(gh.apiCalls()).toHaveLength(4);
    expect((second as CheckSuccess).fix?.diff).toBe(first.fix?.diff);

    // Within the lookup window: no GitHub calls at all.
    const third = await checkPublicRepo("ACME/APP", { fetch: gh.fetch, now: minutes(5), ip: IP });
    expect(third).toMatchObject({ ok: true, cached: true, scanId: first.scanId });
    expect(gh.calls).toHaveLength(5);

    expect(await metric("check_cached")).toBe(2);
    expect(await metric("check_run")).toBe(1);
    expect(await t.db.select().from(scans)).toHaveLength(1);
  });

  it("scans again when the commit changes", async () => {
    const repo: FakeRepo = { ...APP };
    const gh = fakeGitHub([repo]);
    await checkPublicRepo("acme/app", { fetch: gh.fetch, now: NOW });
    repo.sha = "a".repeat(40);
    const r = await checkPublicRepo("acme/app", { fetch: gh.fetch, now: minutes(1), fresh: true });
    expect(r).toMatchObject({ ok: true, cached: false, commitSha: "a".repeat(40) });
    expect(gh.downloads()).toHaveLength(2);
  });

  it("scans again with force, and on the next UTC day", async () => {
    const gh = fakeGitHub([APP]);
    await checkPublicRepo("acme/app", { fetch: gh.fetch, now: NOW });
    expect(await checkPublicRepo("acme/app", { fetch: gh.fetch, now: minutes(1), force: true })).toMatchObject({ ok: true, cached: false });
    const tomorrow = await checkPublicRepo("acme/app", { fetch: gh.fetch, now: new Date("2026-12-23T00:30:00Z") });
    expect(tomorrow).toMatchObject({ ok: true, cached: false, scanDay: "2026-12-23" });
    expect((tomorrow as CheckSuccess).result.earliest?.daysLeft).toBe(22);
    expect(gh.downloads()).toHaveLength(3);
  });

  it("joins a check of the same commit that is already running", async () => {
    const gh = fakeGitHub([APP]);
    const [a, b] = await Promise.all([
      checkPublicRepo("acme/app", { fetch: gh.fetch, now: NOW, fresh: true }),
      checkPublicRepo("acme/app", { fetch: gh.fetch, now: NOW, fresh: true }),
    ]);
    expect(a.ok && b.ok && a.scanId === b.scanId).toBe(true);
    expect(gh.downloads()).toHaveLength(1);
  });

  it("does not download a too-large commit twice in a day", async () => {
    const gh = fakeGitHub([
      { fullName: "acme/huge", tarball: () => new Response(endlessStream(new Uint8Array(64 * 1024)).stream) },
    ]);
    const r = await checkPublicRepo("acme/huge", { fetch: gh.fetch, now: NOW, maxDownloadBytes: 256 * 1024 });
    expect(r).toMatchObject({ ok: false, reason: "too-large" });
    const again = await checkPublicRepo("acme/huge", { fetch: gh.fetch, now: minutes(30), fresh: true });
    expect(again).toMatchObject({ ok: false, reason: "too-large" });
    expect(gh.downloads()).toHaveLength(1);
  });
});

describe("checkPublicRepo: rate limits", () => {
  it("stops fresh checks past the per-IP limit and says when to try again", async () => {
    for (let i = 0; i < CHECK_LIMITS.perIpScansPerHour; i++) {
      await rateLimit({ bucket: "checker-scan", ip: IP, limit: CHECK_LIMITS.perIpScansPerHour, windowSeconds: 3600, now: NOW.getTime() });
    }
    const gh = fakeGitHub([APP]);
    const r = await checkPublicRepo("acme/app", { fetch: gh.fetch, now: NOW, ip: IP });
    expect(r).toMatchObject({ ok: false, reason: "rate-limited", retryAfterSeconds: 3600 });
    expect(r.ok === false && r.message).toContain("60 minutes");
    expect(gh.downloads()).toHaveLength(0);
    // Another IP is not affected.
    expect(await checkPublicRepo("acme/app", { fetch: gh.fetch, now: NOW, ip: "198.51.100.1" })).toMatchObject({ ok: true });
    // Cached results are still served to the limited IP.
    expect(await checkPublicRepo("acme/app", { fetch: gh.fetch, now: minutes(1), ip: IP })).toMatchObject({ ok: true, cached: true });
  });

  it("stops GitHub lookups past the per-IP limit", async () => {
    for (let i = 0; i < CHECK_LIMITS.perIpLookupsPerHour; i++) {
      await rateLimit({ bucket: "checker-lookup", ip: IP, limit: CHECK_LIMITS.perIpLookupsPerHour, windowSeconds: 3600, now: NOW.getTime() });
    }
    const gh = fakeGitHub([APP]);
    expect(await checkPublicRepo("acme/app", { fetch: gh.fetch, now: NOW, ip: IP })).toMatchObject({ ok: false, reason: "rate-limited" });
    expect(gh.calls).toHaveLength(0);
  });

  it("applies the global cap to everyone", async () => {
    for (let i = 0; i < CHECK_LIMITS.allScansPerHour; i++) {
      await rateLimit({ bucket: "checker-scan-all", ip: "all", limit: CHECK_LIMITS.allScansPerHour, windowSeconds: 3600, now: NOW.getTime() });
    }
    const gh = fakeGitHub([APP]);
    const r = await checkPublicRepo("acme/app", { fetch: gh.fetch, now: NOW, ip: "198.51.100.2" });
    expect(r).toMatchObject({ ok: false, reason: "rate-limited" });
  });

  it("lets badge refreshes of a checked repo skip per-IP limits", async () => {
    const gh = fakeGitHub([APP]);
    await checkPublicRepo("acme/app", { fetch: gh.fetch, now: NOW, ip: "198.51.100.3" });
    const later = new Date("2026-12-23T10:00:00Z");
    for (let i = 0; i < CHECK_LIMITS.perIpScansPerHour; i++) {
      await rateLimit({ bucket: "checker-scan", ip: "unknown", limit: CHECK_LIMITS.perIpScansPerHour, windowSeconds: 3600, now: later.getTime() });
    }
    expect(await checkPublicRepo("acme/app", { fetch: gh.fetch, now: later })).toMatchObject({ ok: false, reason: "rate-limited" });
    expect(await checkPublicRepo("acme/app", { fetch: gh.fetch, now: later, origin: "badge" })).toMatchObject({ ok: true, cached: false });
  });
});

describe("checkPublicRepo: badge refreshes", () => {
  it("never starts the first check of a repo, and spends no budget on names nobody checked", async () => {
    const gh = fakeGitHub([APP]);
    for (let i = 0; i < CHECK_LIMITS.badgeRefreshesPerHour + 5; i++) {
      expect(await checkPublicRepo(`junk${i}/nope${i}`, { fetch: gh.fetch, now: NOW, origin: "badge" })).toMatchObject({
        ok: false,
        reason: "not-found",
        message: NOT_CHECKED_MESSAGE,
      });
    }
    expect(gh.calls).toHaveLength(0);
    expect(await t.db.select().from(checkerRepos)).toHaveLength(0);
    // A repo someone checked still refreshes from a badge.
    await checkPublicRepo("acme/app", { fetch: gh.fetch, now: NOW, ip: IP });
    expect(await checkPublicRepo("acme/app", { fetch: gh.fetch, now: minutes(30), origin: "badge" })).toMatchObject({ ok: true });
  });

  it("caps refreshes per owner, so one owner cannot use up the shared badge budget", async () => {
    const owners = ["acme", "other"];
    const repos: FakeRepo[] = [];
    for (const o of owners) for (let i = 0; i <= CHECK_LIMITS.badgeRefreshesPerOwnerPerHour; i++) repos.push({ fullName: `${o}/r${i}`, files: APP_FILES });
    const gh = fakeGitHub(repos);
    for (const r of repos) await checkPublicRepo(r.fullName, { fetch: gh.fetch, now: NOW, ip: `198.51.100.${repos.indexOf(r)}` });
    const later = new Date("2026-12-23T10:00:00Z");
    const results = [];
    for (let i = 0; i <= CHECK_LIMITS.badgeRefreshesPerOwnerPerHour; i++) results.push(await checkPublicRepo(`acme/r${i}`, { fetch: gh.fetch, now: later, origin: "badge" }));
    expect(results.slice(0, -1).every((r) => r.ok)).toBe(true);
    expect(results.at(-1)).toMatchObject({ ok: false, reason: "rate-limited" });
    expect((results.at(-1) as { message: string }).message).toContain("for acme");
    // Another owner is not affected.
    expect(await checkPublicRepo("other/r0", { fetch: gh.fetch, now: later, origin: "badge" })).toMatchObject({ ok: true });
  });
});

describe("checkPublicRepo: scheduled jobs", () => {
  it("gives origin cron its own buckets, untouched by the public caps", async () => {
    for (let i = 0; i < CHECK_LIMITS.allScansPerHour; i++) {
      await rateLimit({ bucket: "checker-scan-all", ip: "all", limit: CHECK_LIMITS.allScansPerHour, windowSeconds: 3600, now: NOW.getTime() });
    }
    const gh = fakeGitHub([APP]);
    expect(await checkPublicRepo("acme/app", { fetch: gh.fetch, now: NOW, ip: IP })).toMatchObject({ ok: false, reason: "rate-limited" });
    expect(await checkPublicRepo("acme/app", { fetch: gh.fetch, now: NOW, origin: "cron", force: true })).toMatchObject({ ok: true });
    for (let i = 0; i < CHECK_LIMITS.cronScansPerHour; i++) {
      await rateLimit({ bucket: "checker-cron-scan", ip: "all", limit: CHECK_LIMITS.cronScansPerHour, windowSeconds: 3600, now: NOW.getTime() });
    }
    const r = await checkPublicRepo("acme/app", { fetch: gh.fetch, now: NOW, origin: "cron", force: true });
    expect(r).toMatchObject({ ok: false, reason: "rate-limited" });
    expect(r.ok === false && r.message).toContain("Scheduled checks are paused");
  });
});

describe("checkPublicRepo: resource limits", () => {
  it("stores counts from the whole scan when the stored findings are capped, and keeps every event", async () => {
    CHECK_LIMITS.maxStoredFindingsPerEvent = 3;
    const lines = Array.from({ length: 10 }, (_, i) => `r${i} = client.chat.completions.create(model="gpt-4o", messages=[])`).join("\n");
    const gh = fakeGitHub([{ fullName: "acme/big", files: { "app.py": lines + "\n", ".env.example": "OPENAI_MODEL=gpt-4o-mini\n" } }]);
    const r = (await checkPublicRepo("acme/big", { fetch: gh.fetch, now: NOW })) as CheckSuccess;
    expect(r.ok).toBe(true);
    expect(r.totalFindings).toBeGreaterThan(r.result.findings.length);
    expect(r.result.byEvent["openai-2027-01-14-gpt-4o"]).toBe(10);
    expect(r.result.findings.filter((f) => f.eventId === "openai-2027-01-14-gpt-4o")).toHaveLength(3);
    expect(r.result.findings.some((f) => f.eventId === "openai-2027-01-14-gpt-4o-mini")).toBe(true);
    expect(r.breakingCount).toBeGreaterThanOrEqual(10);
    const [row] = await t.db.select().from(scans);
    expect(row!.breakingCount).toBe(r.breakingCount);
    expect((await getLatestPublicCheck("acme/big"))?.breakingCount).toBe(r.breakingCount);
  });

  it("stops a scan that runs too long, says it is too large, and does not try the commit again that day", async () => {
    CHECK_LIMITS.scanTimeoutMs = 1; // the scan takes about 15 ms, so only a 1 ms limit reaches the timeout path
    const LINE = 'client.chat.completions.create(model="gpt-4o")\n';
    const gh = fakeGitHub([{ fullName: "acme/slow", files: { "bomb.py": LINE.repeat(Math.floor((96 * 1024) / LINE.length)) } }]);
    const r = await checkPublicRepo("acme/slow", { fetch: gh.fetch, now: NOW, ip: IP });
    expect(r).toMatchObject({ ok: false, reason: "too-large" });
    expect(r.ok === false && r.message).toContain("took longer than");
    expect(await checkPublicRepo("acme/slow", { fetch: gh.fetch, now: minutes(20), ip: IP, fresh: true })).toMatchObject({ ok: false, reason: "too-large" });
    expect(gh.downloads()).toHaveLength(1);
    expect(await t.db.select().from(scans)).toHaveLength(0);
  });

  it("says the checker is busy when every check slot stays taken, without downloading", async () => {
    CHECK_LIMITS.checkQueueWaitMs = 20;
    const held = await Promise.all(Array.from({ length: CHECK_LIMITS.maxConcurrentChecks }, () => acquireCheckSlot(10)));
    try {
      const gh = fakeGitHub([APP]);
      const r = await checkPublicRepo("acme/app", { fetch: gh.fetch, now: NOW, ip: IP });
      expect(r).toMatchObject({ ok: false, reason: "rate-limited", retryAfterSeconds: 60 });
      expect(r.ok === false && r.message).toContain("busy");
      expect(gh.downloads()).toHaveLength(0);
    } finally {
      for (const release of held) release?.();
    }
  });
});

describe("getLatestPublicScan", () => {
  it("finds the newest finished public scan in any letter case, and only public ones", async () => {
    expect(await getLatestPublicScan("acme/app")).toBeNull();
    const gh = fakeGitHub([APP]);
    const r = (await checkPublicRepo("acme/app", { fetch: gh.fetch, now: NOW })) as CheckSuccess;
    expect((await getLatestPublicScan("ACME/app"))?.id).toBe(r.scanId);
    expect((await getLatestPublicCheck("https://github.com/Acme/App"))?.fix?.edits).toBe(r.fix?.edits);
    expect(await getLatestPublicScan("not a repo")).toBeNull();
  });

  it("falls back to the newest other scan when the repo's latest scan is gone, and reads nothing for unknown names", async () => {
    const result = { findings: [], filesScanned: 1, filesSkipped: 0, byEvent: {} };
    const [older] = await t.db.insert(scans).values({ repoFullName: "Old/Repo", commitSha: FAKE_SHA, status: "done", result }).returning();
    // The repo row exists, but its latest scan was deleted (latest_scan_id set to null).
    await t.db.insert(checkerRepos).values({ key: "old/repo", fullName: "Old/Repo", latestScanId: null });
    expect((await getLatestPublicScan("old/repo"))?.id).toBe(older!.id);
    // A public scan with no repo row is not found by name: unknown names cost one primary-key read.
    await t.db.insert(scans).values({ repoFullName: "Stray/Repo", commitSha: FAKE_SHA, status: "done", result });
    expect(await getLatestPublicScan("stray/repo")).toBeNull();
  });
});

describe("checkPublicRepo: never throws", () => {
  it("turns a database failure into an error result", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    await t.client.exec("DROP TABLE checker_scan_details");
    const gh = fakeGitHub([APP]);
    const r = await checkPublicRepo("acme/app", { fetch: gh.fetch, now: NOW });
    expect(r).toMatchObject({ ok: false, reason: "error" });
  });
});

describe("checkFromCache: the answer the database already has", () => {
  it("is null until a check ran, then the stored result for 10 minutes, without calling GitHub", async () => {
    const gh = fakeGitHub([APP]);
    expect(await checkFromCache("acme/app", { now: NOW })).toBeNull();
    await checkPublicRepo("acme/app", { fetch: gh.fetch, now: NOW, ip: IP });
    const calls = gh.calls.length;
    const hit = await checkFromCache("Acme/App", { now: minutes(9) });
    expect(hit).toMatchObject({ ok: true, repo: "Acme/App", cached: true, scanDay: "2026-12-22" });
    // After the lookup expires, a check must ask GitHub for the head commit again.
    expect(await checkFromCache("acme/app", { now: minutes(11) })).toBeNull();
    expect(gh.calls.length).toBe(calls);
  });

  it("remembers a repo that is not there, and is null for a scan from yesterday and for bad names", async () => {
    const gh = fakeGitHub([APP]);
    await checkPublicRepo("acme/gone", { fetch: gh.fetch, now: NOW, ip: IP });
    expect(await checkFromCache("acme/gone", { now: minutes(1) })).toMatchObject({ ok: false, reason: "not-found" });
    await checkPublicRepo("acme/app", { fetch: gh.fetch, now: new Date("2026-12-22T23:55:00Z"), ip: IP });
    // Day counts in messages are from the scan day, so a scan from yesterday is not reused.
    expect(await checkFromCache("acme/app", { now: new Date("2026-12-23T00:01:00Z") })).toBeNull();
    expect(await checkFromCache("not a repo", { now: NOW })).toBeNull();
  });
});
