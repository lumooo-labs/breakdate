// Fixed-window rate limiter stored in Postgres. Owner: web-scaffold.
//
// Privacy: the key is HMAC(dailySalt, bucket + IP). The daily salt is derived from SESSION_SECRET
// and the UTC day, so keys from different days cannot be linked and raw IPs are never stored.
// Counters older than two days are deleted at most an hour after they expire (see maybePrune),
// and by the daily cron through pruneRateLimits().
//
// Usage in a route handler:
//   const rl = await rateLimit({ bucket: "check", ip: clientIp(req.headers), limit: 10, windowSeconds: 3600 });
//   if (!rl.ok) return rateLimitResponse(rl);
import "server-only";
import { createHmac, randomBytes } from "node:crypto";
import { isIP } from "node:net";
import { lt, sql } from "drizzle-orm";
import { describeDbError, getDb } from "@/lib/db";
import { rateLimits } from "@/lib/db/schema";
import { sessionSecret } from "@/lib/auth/secrets";
import { env, isTest } from "@/lib/env";

export interface RateLimitOptions {
  /** Short name for what is limited, e.g. "check" or "alerts-subscribe". */
  bucket: string;
  /** Client IP from clientIp(). Hashed, never stored. */
  ip: string;
  /** Most requests allowed per window. */
  limit: number;
  /** Window length. Must divide one day evenly (60, 600, 3600, 86400 ...). */
  windowSeconds: number;
  /** What to do if the database fails. Default "allow" (keep the site up). */
  onError?: "allow" | "deny";
  /** For tests. */
  now?: number;
}

export interface RateLimitResult {
  ok: boolean;
  limit: number;
  remaining: number;
  /** When the current window ends. */
  resetAt: Date;
  retryAfterSeconds: number;
}

const DAY = 86_400;
const HOUR_MS = 3_600_000;

const store = globalThis as typeof globalThis & {
  __breakdateRateLimit?: { fallbackSecret?: string; warned?: boolean; lastPruneAt?: number };
};
const state = () => (store.__breakdateRateLimit ??= {});

/**
 * Secret for the rate-limit salt. SESSION_SECRET when it is set (or the per-process dev value).
 * A production server without SESSION_SECRET still rate-limits, with a random key per process:
 * the free checker and alert sign-up keep working, but each server instance counts on its own.
 */
export function rateLimitSecret(): string {
  try {
    return sessionSecret();
  } catch {
    const s = state();
    if (!s.fallbackSecret) {
      s.fallbackSecret = randomBytes(32).toString("base64url");
      if (!isTest()) {
        console.warn(
          "[breakdate] SESSION_SECRET is not set: rate limits use a random key per server process. Set it (openssl rand -base64 32) so limits hold across instances and sign-in works.",
        );
      }
    }
    return s.fallbackSecret;
  }
}

/** Salt for one UTC day, derived from the server secret. */
export function dailySalt(day: string, secret: string = rateLimitSecret()): Buffer {
  return createHmac("sha256", secret).update(`breakdate:rate-limit:${day}`).digest();
}

/** The stored key. Same bucket, IP and day give the same key; nothing else does. */
export function rateLimitKey(bucket: string, ip: string, day: string, secret?: string): string {
  return createHmac("sha256", dailySalt(day, secret)).update(`${bucket}\n${ip}`).digest("base64url");
}

/** IPv4 as four numbers, or null. */
function parseV4(s: string): number[] | null {
  if (isIP(s) !== 4) return null;
  return s.split(".").map(Number);
}

/** IPv6 as eight 16-bit numbers, or null. Accepts an embedded IPv4 tail (::ffff:1.2.3.4). */
function parseV6(s: string): number[] | null {
  if (isIP(s) !== 6) return null;
  let text = s.toLowerCase();
  const tail: number[] = [];
  const embedded = /^(.*:)(\d+\.\d+\.\d+\.\d+)$/.exec(text);
  if (embedded) {
    const v4 = parseV4(embedded[2]!);
    if (!v4) return null;
    tail.push((v4[0]! << 8) | v4[1]!, (v4[2]! << 8) | v4[3]!);
    text = embedded[1]!;
    if (!text.endsWith("::")) text = text.slice(0, -1);
  }
  const halves = text.split("::");
  if (halves.length > 2) return null;
  const groups = (p: string) => (p === "" ? [] : p.split(":").map((h) => (/^[0-9a-f]{1,4}$/.test(h) ? parseInt(h, 16) : NaN)));
  const left = groups(halves[0]!);
  const right = halves.length === 2 ? groups(halves[1]!) : [];
  const fill = 8 - tail.length - left.length - right.length;
  if (halves.length === 1 ? fill !== 0 : fill < 0) return null;
  const all = [...left, ...new Array<number>(fill).fill(0), ...right, ...tail];
  return all.length === 8 && all.every((g) => Number.isInteger(g) && g >= 0 && g <= 0xffff) ? all : null;
}

/**
 * The rate-limit identity for one address, or null if it is not an IP address.
 * - IPv4: the address. "203.0.113.7:51234" (some proxies add the port) becomes "203.0.113.7".
 * - IPv4-mapped IPv6 ("::ffff:203.0.113.7", how Node reports IPv4 on a dual-stack socket): the IPv4.
 * - IPv6: its /64 network, e.g. "2001:db8:1:2::/64". One home or server usually gets a whole /64,
 *   so keying by full address would give one client 2^64 buckets.
 */
export function ipBucket(raw: string): string | null {
  let s = raw.trim();
  const bracketed = /^\[([^\]]+)\](?::\d{1,5})?$/.exec(s);
  if (bracketed) s = bracketed[1]!;
  else if (/^\d+\.\d+\.\d+\.\d+:\d{1,5}$/.test(s)) s = s.slice(0, s.lastIndexOf(":"));
  s = s.replace(/%[0-9a-z._~-]+$/i, ""); // IPv6 zone id
  if (s.length > 45) return null;
  const v4 = parseV4(s);
  if (v4) return v4.join(".");
  const g = parseV6(s);
  if (!g) return null;
  const mapped = g[0] === 0 && g[1] === 0 && g[2] === 0 && g[3] === 0 && g[4] === 0 && g[5] === 0xffff;
  if (mapped) return [g[6]! >> 8, g[6]! & 0xff, g[7]! >> 8, g[7]! & 0xff].join(".");
  return `${g.slice(0, 4).map((n) => n.toString(16)).join(":")}::/64`;
}

export interface ClientIpOptions {
  /** Trusted proxy hops. Default: TRUSTED_PROXY_HOPS, else 1. */
  hops?: number;
  /** Running on Vercel. Default: process.env.VERCEL === "1". */
  vercel?: boolean;
  /** Running on Railway. Default: RAILWAY_ENVIRONMENT_ID is set. */
  railway?: boolean;
}

function configuredHops(): number {
  try {
    return env().TRUSTED_PROXY_HOPS ?? 1;
  } catch {
    // Malformed value: fall back to one proxy rather than taking the client's word.
    return 1;
  }
}

/**
 * The client's rate-limit identity from request headers (see ipBucket for the format).
 *
 * - On Vercel: x-vercel-forwarded-for, then x-real-ip, then the last x-forwarded-for entry.
 *   Vercel sets these itself and does not pass on values a client sends.
 * - On Railway: x-real-ip, which Railway's proxy sets to the client's address
 *   (docs.railway.com/networking/public-networking/specs-and-limits).
 * - Elsewhere: the x-forwarded-for entry TRUSTED_PROXY_HOPS places from the right (default 1).
 *   Each proxy appends the address it received the request from, so the rightmost entries are
 *   the ones your own proxies wrote and anything further left came from the client. Headers a
 *   client can set directly (x-real-ip, x-vercel-forwarded-for) are ignored there.
 *   Run a reverse proxy in front in production (nginx, Caddy, a load balancer): plain `next start`
 *   keeps a client's own X-Forwarded-For and only fills it from the socket when it is missing.
 * - "unknown" when nothing usable is present. All such clients share one bucket.
 */
export function clientIp(headers: Pick<Headers, "get">, opts: ClientIpOptions = {}): string {
  const vercel = opts.vercel ?? process.env.VERCEL === "1";
  const railway = !vercel && (opts.railway ?? Boolean(process.env.RAILWAY_ENVIRONMENT_ID));
  const forwarded = (headers.get("x-forwarded-for") ?? "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
  let candidate: string | undefined;
  if (vercel) {
    candidate =
      headers.get("x-vercel-forwarded-for")?.split(",")[0]?.trim() ||
      headers.get("x-real-ip")?.trim() ||
      forwarded[forwarded.length - 1];
  } else if (railway) {
    candidate = headers.get("x-real-ip")?.trim();
  } else if (forwarded.length > 0) {
    const hops = Math.min(10, Math.max(1, Math.floor(opts.hops ?? configuredHops())));
    candidate = forwarded[Math.max(0, forwarded.length - hops)];
  }
  return (candidate && ipBucket(candidate)) || "unknown";
}

export async function rateLimit(opts: RateLimitOptions): Promise<RateLimitResult> {
  const { bucket, ip, limit, windowSeconds } = opts;
  if (!Number.isInteger(windowSeconds) || windowSeconds < 1 || windowSeconds > DAY || DAY % windowSeconds !== 0) {
    throw new Error("rateLimit: windowSeconds must divide 86400 evenly.");
  }
  if (!Number.isInteger(limit) || limit < 1) throw new Error("rateLimit: limit must be a positive integer.");
  const now = opts.now ?? Date.now();
  const windowMs = windowSeconds * 1000;
  const windowStart = new Date(Math.floor(now / windowMs) * windowMs);
  const resetAt = new Date(windowStart.getTime() + windowMs);
  const retryAfterSeconds = Math.max(1, Math.ceil((resetAt.getTime() - now) / 1000));
  const key = rateLimitKey(bucket, ip, windowStart.toISOString().slice(0, 10));

  try {
    const db = getDb();
    const [row] = await db
      .insert(rateLimits)
      .values({ key, windowStart, count: 1 })
      .onConflictDoUpdate({ target: [rateLimits.key, rateLimits.windowStart], set: { count: sql`${rateLimits.count} + 1` } })
      .returning({ count: rateLimits.count });
    const used = row?.count ?? 1;
    maybePrune(now);
    return { ok: used <= limit, limit, remaining: Math.max(0, limit - used), resetAt, retryAfterSeconds };
  } catch (err) {
    const s = state();
    if (!s.warned) {
      s.warned = true;
      console.warn("[breakdate] rate limit check failed:", describeDbError(err));
    }
    const ok = (opts.onError ?? "allow") === "allow";
    return { ok, limit, remaining: ok ? limit : 0, resetAt, retryAfterSeconds };
  }
}

/** Delete windows that started more than two days before `now`. Cron jobs may call this. */
export async function pruneRateLimits(now: number = Date.now()): Promise<void> {
  await getDb().delete(rateLimits).where(lt(rateLimits.windowStart, new Date(now - 2 * DAY * 1000)));
}

/**
 * Prune at most once an hour per server process, in the background. With any traffic at all,
 * old counters go within about an hour of turning two days old (the privacy page says "about two
 * days"). Returns true when a prune was started. Exported for tests.
 */
export function maybePrune(now: number = Date.now()): boolean {
  const s = state();
  if (s.lastPruneAt !== undefined && now - s.lastPruneAt < HOUR_MS && now >= s.lastPruneAt) return false;
  s.lastPruneAt = now;
  void pruneRateLimits(now).catch(() => {});
  return true;
}

/** Tests only: forget the prune time and the fallback secret. */
export function resetRateLimitStateForTests(): void {
  store.__breakdateRateLimit = undefined;
}

/** 429 JSON response with Retry-After and RateLimit headers. */
export function rateLimitResponse(rl: RateLimitResult, message = "Too many requests. Please wait and try again."): Response {
  return Response.json(
    { error: "rate-limited", message, retryAfterSeconds: rl.retryAfterSeconds },
    {
      status: 429,
      headers: {
        "Retry-After": String(rl.retryAfterSeconds),
        "RateLimit-Limit": String(rl.limit),
        "RateLimit-Remaining": String(rl.remaining),
        "Cache-Control": "no-store",
      },
    },
  );
}
