// GET /badge/owner/name(.svg): SVG per state, caching headers, background refresh, metrics, and
// that badge requests for repos nobody checked spend nothing.
import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DATA_AS_OF } from "@breakdate/data";
import { checkerRepos, metricsDaily, scans } from "@/lib/db/schema";
import { resetEnvCache } from "@/lib/env";
import { CHECK_LIMITS } from "@/lib/checker/config";
import { fakeGitHub, FAKE_SHA } from "@/lib/checker/fake-github";
import { useTestDb } from "@/test/helpers/db";

// Collect background work so each test can wait for it before its database closes.
const pending = vi.hoisted(() => [] as Promise<unknown>[]);
vi.mock("@/lib/checker/background", async (importOriginal) => {
  const real = await importOriginal<typeof import("@/lib/checker/background")>();
  return { ...real, runAfterResponse: (task: Promise<unknown>) => void pending.push(task.catch(() => {})) };
});

const { GET } = await import("./route");

const t = useTestDb();
const NOW = new Date("2026-12-22T10:00:00Z");
const FILES = { "app.py": 'client.chat.completions.create(model="gpt-4o", messages=[])\n' };

function badge(owner: string, repo: string) {
  return GET(new Request(`http://localhost:3000/badge/${owner}/${repo}`), { params: Promise.resolve({ owner, repo }) });
}

/** A stored public check, as the checker writes it: a scans row and the checker_repos row pointing at it. */
async function insertScan(over: Partial<typeof scans.$inferInsert> = {}) {
  const [row] = await t.db
    .insert(scans)
    .values({
      repoFullName: "Acme/App",
      commitSha: FAKE_SHA,
      status: "done",
      result: { findings: [], filesScanned: 3, filesSkipped: 0, byEvent: {} },
      dataAsOf: DATA_AS_OF,
      createdAt: new Date("2026-12-22T09:00:00Z"),
      ...over,
    })
    .returning();
  await t.db
    .insert(checkerRepos)
    .values({ key: row!.repoFullName.toLowerCase(), fullName: row!.repoFullName, latestScanId: row!.id, defaultBranch: "main", headSha: FAKE_SHA });
  return row!;
}

let gh: ReturnType<typeof fakeGitHub>;

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(NOW);
  process.env.SESSION_SECRET = "badge-test-secret-at-least-32-characters";
  resetEnvCache();
  gh = fakeGitHub([{ fullName: "Acme/App", files: FILES }]);
  vi.stubGlobal("fetch", gh.fetch);
});
afterEach(async () => {
  await Promise.all(pending.splice(0));
  vi.useRealTimers();
  vi.unstubAllGlobals();
  delete process.env.SESSION_SECRET;
  resetEnvCache();
});

describe("GET /badge/[owner]/[repo]", () => {
  it("serves an SVG for a safe scan, with caching for GitHub's image proxy, and counts badge_served", async () => {
    await insertScan();
    const res = await badge("acme", "app.svg");
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe("image/svg+xml; charset=utf-8");
    expect(res.headers.get("cache-control")).toBe("public, max-age=3600, s-maxage=3600, stale-while-revalidate=86400");
    const svg = await res.text();
    expect(svg).toContain('aria-label="AI models: safe"');
    expect(gh.calls).toHaveLength(0);
    const [m] = await t.db.select().from(metricsDaily).where(eq(metricsDaily.event, "badge_served"));
    expect(m?.count).toBe(1);
  });

  it("works without the .svg suffix and says how many days are left", async () => {
    await insertScan({ earliestDate: "2027-01-14", breakingCount: 2 });
    const svg = await (await badge("Acme", "App")).text();
    expect(svg).toContain('aria-label="AI models: breaks in 23 days"');
  });

  it("never starts a first check: a repo nobody checked says not checked, with no GitHub call and no new rows", async () => {
    const res = await badge("acme", "app.svg");
    expect(res.headers.get("cache-control")).toBe("public, max-age=300, s-maxage=300");
    expect(await res.text()).toContain('aria-label="AI models: not checked"');
    await Promise.all(pending.splice(0));
    expect(pending).toHaveLength(0);
    expect(gh.calls).toHaveLength(0);
    expect(await t.db.select().from(scans)).toHaveLength(0);
    expect(await t.db.select().from(checkerRepos)).toHaveLength(0);
  });

  it("does not let made-up names use up the badge budget for real repos", async () => {
    for (let i = 0; i < CHECK_LIMITS.badgeRefreshesPerHour + 5; i++) {
      expect(await (await badge(`junk${i}`, `nope${i}.svg`)).text()).toContain("not checked");
    }
    expect(gh.calls).toHaveLength(0);
    expect(await t.db.select().from(checkerRepos)).toHaveLength(0);
    // A real, stale result still refreshes.
    await insertScan({ createdAt: new Date("2026-12-20T09:00:00Z"), earliestDate: "2027-01-14" });
    await badge("acme", "app.svg");
    await Promise.all(pending.splice(0));
    expect(gh.downloads()).toHaveLength(1);
  });

  it("says not checked for a repo it cannot check", async () => {
    const svg = await (await badge("acme", "missing.svg")).text();
    expect(svg).toContain("not checked");
    expect(svg).not.toContain("safe");
  });

  it("refreshes a stale result in the background at most once an hour", async () => {
    await insertScan({ createdAt: new Date("2026-12-20T09:00:00Z"), earliestDate: "2027-01-14" });
    const first = await (await badge("acme", "app.svg")).text();
    expect(first).toContain("breaks in 23 days");
    await Promise.all(pending.splice(0));
    expect(gh.downloads()).toHaveLength(1);
    await badge("acme", "app.svg");
    await Promise.all(pending.splice(0));
    expect(gh.calls.filter((c) => c.url.includes("codeload")).length).toBe(1);
    const [row] = await t.db.select().from(checkerRepos).where(eq(checkerRepos.key, "acme/app"));
    expect(row?.badgeRefreshAt?.toISOString()).toBe(NOW.toISOString());
  });

  it("does not retry a failed refresh on every request, and waits a day after GitHub says the repo is gone", async () => {
    await insertScan({ repoFullName: "acme/gone", createdAt: new Date("2026-12-20T09:00:00Z") });
    expect(await (await badge("acme", "gone.svg")).text()).toContain("safe");
    await Promise.all(pending.splice(0));
    const after1 = gh.calls.length;
    expect(after1).toBeGreaterThan(0);
    vi.setSystemTime(new Date(NOW.getTime() + 30 * 60_000));
    await badge("acme", "gone.svg");
    await Promise.all(pending.splice(0));
    expect(gh.calls.length).toBe(after1);
    // A repo GitHub says is gone is left alone for a day, not just an hour.
    vi.setSystemTime(new Date(NOW.getTime() + 61 * 60_000));
    await badge("acme", "gone.svg");
    await Promise.all(pending.splice(0));
    expect(gh.calls.length).toBe(after1);
    vi.setSystemTime(new Date(NOW.getTime() + 25 * 3600_000));
    await badge("acme", "gone.svg");
    await Promise.all(pending.splice(0));
    expect(gh.calls.length).toBeGreaterThan(after1);
  });

  it("answers 404 with a grey badge for names that are not valid", async () => {
    const res = await badge("acme", "..");
    expect(res.status).toBe(404);
    expect(await res.text()).toContain("invalid repo");
    const evil = await badge("<script>", "x.svg");
    expect(await evil.text()).not.toContain("<script>");
    expect(gh.calls).toHaveLength(0);
  });
});
