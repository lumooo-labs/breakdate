// POST and GET /api/check against a real (in-memory) database with GitHub faked through global fetch.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { resetEnvCache } from "@/lib/env";
import { rateLimit } from "@/lib/rate-limit";
import { CHECK_LIMITS } from "@/lib/checker/config";
import { FAKE_SHA, fakeGitHub } from "@/lib/checker/fake-github";
import { useTestDb } from "@/test/helpers/db";
import { GET, POST } from "./route";

useTestDb();
const NOW = new Date("2026-12-22T10:00:00Z");
const FILES = { "app.py": 'client.chat.completions.create(model="gpt-4o", messages=[])\n' };

function post(body: unknown, headers: Record<string, string> = {}) {
  return POST(
    new Request("http://localhost:3000/api/check", {
      method: "POST",
      headers: { "content-type": "application/json", "x-forwarded-for": "203.0.113.5", ...headers },
      body: typeof body === "string" ? body : JSON.stringify(body),
    }),
  );
}

let gh: ReturnType<typeof fakeGitHub>;

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(NOW);
  process.env.SESSION_SECRET = "api-check-test-secret-at-least-32-chars";
  resetEnvCache();
  gh = fakeGitHub([{ fullName: "Acme/App", files: FILES }, { fullName: "acme/secret", private: true }]);
  vi.stubGlobal("fetch", gh.fetch);
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  delete process.env.SESSION_SECRET;
  resetEnvCache();
});

describe("POST /api/check", () => {
  it("checks a public repo and returns the result as JSON", async () => {
    const res = await post({ repo: "https://github.com/acme/app" });
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("no-store");
    const json = await res.json();
    expect(json).toMatchObject({
      ok: true,
      repo: "Acme/App",
      commitSha: FAKE_SHA,
      cached: false,
      url: "https://breakdate.dev/check/Acme/App",
      badgeUrl: "https://breakdate.dev/badge/Acme/App.svg",
      summary: { findings: 1, breaking: 1, fixable: 1, stored: 1, capped: false, earliest: { date: "2027-01-14", daysLeft: 23 } },
    });
    expect(json.findings[0]).toMatchObject({ file: "app.py", match: "gpt-4o" });
    const again = await (await post({ repo: "acme/app" })).json();
    expect(again.cached).toBe(true);
  });

  it("maps failures to status codes", async () => {
    expect((await post({ repo: "acme/missing" })).status).toBe(404);
    expect((await post({ repo: "not a repo" })).status).toBe(400);
    const invalid = await (await post({ repo: "acme/.." })).json();
    expect(invalid).toMatchObject({ ok: false, error: "invalid" });
  });

  it("answers 429 with Retry-After when the IP is over its limit", async () => {
    for (let i = 0; i < CHECK_LIMITS.perIpScansPerHour; i++) {
      await rateLimit({ bucket: "checker-scan", ip: "203.0.113.5", limit: 99, windowSeconds: 3600, now: NOW.getTime() });
    }
    const res = await post({ repo: "acme/app" });
    expect(res.status).toBe(429);
    expect(res.headers.get("retry-after")).toBe("3600");
    expect(await res.json()).toMatchObject({ error: "rate-limited", retryAfterSeconds: 3600 });
  });

  it("refuses bodies that are not JSON, too large, malformed or have extra fields", async () => {
    const form = await POST(
      new Request("http://localhost:3000/api/check", { method: "POST", headers: { "content-type": "text/plain" }, body: "repo=acme/app" }),
    );
    expect(form.status).toBe(415);
    expect((await post("{not json")).status).toBe(400);
    expect((await post({ repo: "acme/app", extra: true })).status).toBe(400);
    expect((await post({ repo: 42 })).status).toBe(400);
    expect((await post({ repo: "a/b", pad: "x".repeat(5000) })).status).toBe(413);
    expect(gh.calls).toHaveLength(0);
  });
});

describe("GET /api/check", () => {
  it("returns the stored result without calling GitHub, or 404 when never checked", async () => {
    const none = await GET(new Request("http://localhost:3000/api/check?repo=acme/app"));
    expect(none.status).toBe(404);
    expect(await none.json()).toMatchObject({ error: "not-checked" });
    await post({ repo: "acme/app" });
    const calls = gh.calls.length;
    const res = await GET(new Request("http://localhost:3000/api/check?repo=ACME/APP"));
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ ok: true, repo: "Acme/App", cached: true });
    expect(gh.calls.length).toBe(calls);
  });

  it("rejects a bad repo name", async () => {
    expect((await GET(new Request("http://localhost:3000/api/check?repo=..%2F..%2Fetc"))).status).toBe(400);
    expect((await GET(new Request("http://localhost:3000/api/check"))).status).toBe(400);
  });
});
