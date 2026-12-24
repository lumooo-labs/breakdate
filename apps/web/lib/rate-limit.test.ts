import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useTestDb } from "@/test/helpers/db";
import { rateLimits } from "@/lib/db/schema";
import { resetEnvCache } from "@/lib/env";
import {
  clientIp,
  ipBucket,
  maybePrune,
  pruneRateLimits,
  rateLimit,
  rateLimitKey,
  rateLimitResponse,
  rateLimitSecret,
  resetRateLimitStateForTests,
} from "./rate-limit";

const t = useTestDb();
const NOW = Date.UTC(2026, 11, 22, 10, 15, 0);

beforeEach(() => {
  process.env.SESSION_SECRET = "rate-limit-test-secret-at-least-32-chars";
  resetEnvCache();
  resetRateLimitStateForTests();
});
afterEach(() => {
  delete process.env.SESSION_SECRET;
  delete process.env.TRUSTED_PROXY_HOPS;
  vi.unstubAllEnvs();
  resetEnvCache();
  resetRateLimitStateForTests();
});

describe("rateLimit", () => {
  it("allows up to the limit in a window, then refuses until the next window", async () => {
    const opts = { bucket: "check", ip: "203.0.113.7", limit: 3, windowSeconds: 3600, now: NOW };
    const results = [];
    for (let i = 0; i < 4; i++) results.push(await rateLimit(opts));
    expect(results.map((r) => r.ok)).toEqual([true, true, true, false]);
    expect(results.map((r) => r.remaining)).toEqual([2, 1, 0, 0]);
    expect(results[3]!.resetAt.toISOString()).toBe("2026-12-22T11:00:00.000Z");
    expect(results[3]!.retryAfterSeconds).toBe(45 * 60);
    const next = await rateLimit({ ...opts, now: NOW + 3600_000 });
    expect(next.ok).toBe(true);
  });

  it("keeps buckets and IPs apart", async () => {
    const base = { limit: 1, windowSeconds: 60, now: NOW };
    expect((await rateLimit({ ...base, bucket: "a", ip: "1.1.1.1" })).ok).toBe(true);
    expect((await rateLimit({ ...base, bucket: "b", ip: "1.1.1.1" })).ok).toBe(true);
    expect((await rateLimit({ ...base, bucket: "a", ip: "2.2.2.2" })).ok).toBe(true);
    expect((await rateLimit({ ...base, bucket: "a", ip: "1.1.1.1" })).ok).toBe(false);
  });

  it("never stores the raw IP", async () => {
    await rateLimit({ bucket: "check", ip: "198.51.100.23", limit: 5, windowSeconds: 60, now: NOW });
    const rows = await t.db.select().from(rateLimits);
    expect(rows).toHaveLength(1);
    expect(JSON.stringify(rows)).not.toContain("198.51.100.23");
    expect(rows[0]!.key).toBe(rateLimitKey("check", "198.51.100.23", "2026-12-22"));
  });

  it("uses a different key each day for the same IP", () => {
    expect(rateLimitKey("check", "1.1.1.1", "2026-12-22")).not.toBe(rateLimitKey("check", "1.1.1.1", "2026-12-23"));
  });

  it("rejects windows that do not divide a day", async () => {
    await expect(rateLimit({ bucket: "x", ip: "1.1.1.1", limit: 1, windowSeconds: 7, now: NOW })).rejects.toThrow();
  });

  it("allows by default and denies on request when the database fails", async () => {
    await t.client.exec("DROP TABLE rate_limits");
    const opts = { bucket: "x", ip: "1.1.1.1", limit: 1, windowSeconds: 60, now: NOW };
    expect((await rateLimit(opts)).ok).toBe(true);
    expect((await rateLimit({ ...opts, onError: "deny" })).ok).toBe(false);
  });

  it("keeps rate limiting in production without SESSION_SECRET, with a per-process key", async () => {
    delete process.env.SESSION_SECRET;
    resetEnvCache();
    vi.stubEnv("NODE_ENV", "production");
    const secret = rateLimitSecret();
    expect(secret.length).toBeGreaterThanOrEqual(32);
    expect(rateLimitSecret()).toBe(secret);
    const opts = { bucket: "check", ip: "203.0.113.7", limit: 1, windowSeconds: 60, now: NOW };
    expect((await rateLimit(opts)).ok).toBe(true);
    expect((await rateLimit(opts)).ok).toBe(false);
  });

  it("prunes old windows at most once an hour per process", async () => {
    expect(maybePrune(NOW)).toBe(true);
    expect(maybePrune(NOW + 59 * 60_000)).toBe(false);
    expect(maybePrune(NOW + 61 * 60_000)).toBe(true);
  });

  it("deletes two-day-old counters on a later request, without waiting for luck", async () => {
    const opts = { bucket: "x", ip: "1.1.1.1", limit: 9, windowSeconds: 60 };
    await rateLimit({ ...opts, now: NOW - 3 * 86_400_000 });
    await rateLimit({ ...opts, bucket: "y", now: NOW });
    await vi.waitFor(async () => expect(await t.db.select().from(rateLimits)).toHaveLength(1));
  });

  it("prunes windows older than two days", async () => {
    const opts = { bucket: "x", ip: "1.1.1.1", limit: 9, windowSeconds: 60 };
    await rateLimit({ ...opts, now: NOW - 3 * 86_400_000 });
    await rateLimit({ ...opts, now: NOW });
    await pruneRateLimits(NOW);
    expect(await t.db.select().from(rateLimits)).toHaveLength(1);
  });
});

describe("clientIp and responses", () => {
  const h = (init: Record<string, string>) => new Headers(init);

  it("off Vercel, takes the entry one hop from the right, so a client cannot pick its own bucket", () => {
    const opts = { vercel: false };
    // The reverse proxy appended the real address (198.51.100.7); the left part is the client's own claim.
    const keys = new Set<string>();
    for (let i = 0; i < 50; i++) keys.add(clientIp(h({ "x-forwarded-for": `203.0.113.${i}, 198.51.100.7` }), opts));
    expect([...keys]).toEqual(["198.51.100.7"]);
    expect(clientIp(h({ "x-forwarded-for": "198.51.100.7" }), opts)).toBe("198.51.100.7");
    // Headers a client can send straight to the server are not trusted off Vercel.
    expect(clientIp(h({ "x-real-ip": "203.0.113.9", "x-vercel-forwarded-for": "203.0.113.10" }), opts)).toBe("unknown");
  });

  it("honours TRUSTED_PROXY_HOPS for chains of proxies", () => {
    const xff = "6.6.6.6, 203.0.113.7, 10.0.0.2";
    expect(clientIp(h({ "x-forwarded-for": xff }), { vercel: false, hops: 2 })).toBe("203.0.113.7");
    process.env.TRUSTED_PROXY_HOPS = "2";
    resetEnvCache();
    expect(clientIp(h({ "x-forwarded-for": xff }), { vercel: false })).toBe("203.0.113.7");
    // Fewer entries than hops: the leftmost is the best guess.
    expect(clientIp(h({ "x-forwarded-for": "203.0.113.7" }), { vercel: false })).toBe("203.0.113.7");
    process.env.TRUSTED_PROXY_HOPS = "junk";
    resetEnvCache();
    expect(clientIp(h({ "x-forwarded-for": xff }), { vercel: false })).toBe("10.0.0.2");
  });

  it("on Vercel, uses the headers the platform sets", () => {
    vi.stubEnv("VERCEL", "1");
    expect(clientIp(h({ "x-vercel-forwarded-for": "203.0.113.7", "x-forwarded-for": "6.6.6.6" }))).toBe("203.0.113.7");
    expect(clientIp(h({ "x-real-ip": "203.0.113.8" }))).toBe("203.0.113.8");
    expect(clientIp(h({ "x-forwarded-for": "203.0.113.9" }))).toBe("203.0.113.9");
  });

  it("on Railway, uses only the address Railway sets", () => {
    vi.stubEnv("VERCEL", "");
    vi.stubEnv("RAILWAY_ENVIRONMENT_ID", "env-1");
    expect(clientIp(h({ "x-real-ip": "203.0.113.8", "x-forwarded-for": "6.6.6.6, 7.7.7.7" }))).toBe("203.0.113.8");
    expect(clientIp(h({ "x-forwarded-for": "6.6.6.6" }))).toBe("unknown");
  });

  it("keys IPv6 by /64 and unwraps IPv4-mapped addresses and ports", () => {
    const opts = { vercel: false };
    const a = clientIp(h({ "x-forwarded-for": "2001:db8:1:2:aaaa::1" }), opts);
    const b = clientIp(h({ "x-forwarded-for": "2001:DB8:1:2:ffff:ffff:ffff:ffff" }), opts);
    expect(a).toBe("2001:db8:1:2::/64");
    expect(b).toBe(a);
    expect(clientIp(h({ "x-forwarded-for": "2001:db8:1:3::1" }), opts)).not.toBe(a);
    expect(ipBucket("::ffff:203.0.113.7")).toBe("203.0.113.7");
    expect(ipBucket("::ffff:cb00:7107")).toBe("203.0.113.7");
    expect(ipBucket("203.0.113.7:51234")).toBe("203.0.113.7");
    expect(ipBucket("[2001:db8::1]:443")).toBe("2001:db8:0:0::/64");
    expect(ipBucket("fe80::1%eth0")).toBe("fe80:0:0:0::/64");
    expect(ipBucket("::1")).toBe("0:0:0:0::/64");
    expect(ipBucket("64:ff9b::203.0.113.7")).toBe("64:ff9b:0:0::/64");
  });

  it("ignores junk", () => {
    const opts = { vercel: false };
    expect(clientIp(h({ "x-forwarded-for": "<script>" }), opts)).toBe("unknown");
    expect(clientIp(h({ "x-forwarded-for": "1.2.3.4, 999.1.1.1" }), opts)).toBe("unknown");
    expect(clientIp(h({}), opts)).toBe("unknown");
    for (const junk of ["1:2:3", "1.2.3", "a::b::c", "12345::1", "::ffff:1.2.3.400", ""]) expect(ipBucket(junk)).toBeNull();
  });

  it("builds a 429 with Retry-After", async () => {
    const res = rateLimitResponse({ ok: false, limit: 3, remaining: 0, resetAt: new Date(NOW), retryAfterSeconds: 120 });
    expect(res.status).toBe(429);
    expect(res.headers.get("retry-after")).toBe("120");
    expect(await res.json()).toMatchObject({ error: "rate-limited", retryAfterSeconds: 120 });
  });
});
