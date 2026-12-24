// Per-user leases in the database, so that one kind of change runs one at a time per user.
// Owner: web-dashboard.
//
// Why a lease row and not a transaction with pg_advisory_xact_lock: the code that runs inside the
// critical section (plan limits in lib/billing) uses getDb(), not a transaction handle. A
// transaction that holds a lock while that code waits for a second pooled connection can deadlock
// when the pool is full. A lease is taken and released with single autocommit statements, so no
// connection is held while waiting, and it works the same on Postgres and PGlite.
//
// Taking a lease is one INSERT ... ON CONFLICT DO UPDATE ... WHERE expires_at < now(): Postgres
// runs it atomically, so only one caller gets a free or expired lease. Times come from the
// database clock, so servers with different clocks agree.
import "server-only";
import { randomUUID } from "node:crypto";
import { and, eq, sql } from "drizzle-orm";
import { getDb } from "@/lib/db";
import { dashboardLocks } from "@/lib/db/schema";

export interface LeaseOptions {
  /** How long the lease lasts if it is never released (the holder died). Default 30 s. */
  ttlSeconds?: number;
  /** How long to keep trying to take it. Default 8 s. */
  waitMs?: number;
  /** Pause between tries, plus up to the same again at random. Default 40 ms. */
  retryMs?: number;
}

export class LeaseBusyError extends Error {
  constructor(public readonly key: string) {
    super("Another request holds this lease.");
    this.name = "LeaseBusyError";
  }
}

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/** Take the lease once. Returns the holder token, or null when someone else holds it. */
export async function tryLease(key: string, ttlSeconds = 30): Promise<string | null> {
  const token = randomUUID();
  const ttl = Math.max(1, Math.floor(ttlSeconds));
  const rows = await getDb()
    .insert(dashboardLocks)
    .values({ key, token, expiresAt: sql`now() + make_interval(secs => ${ttl})` })
    .onConflictDoUpdate({
      target: dashboardLocks.key,
      set: { token, expiresAt: sql`excluded.expires_at` },
      setWhere: sql`${dashboardLocks.expiresAt} < now()`,
    })
    .returning({ token: dashboardLocks.token });
  return rows[0]?.token === token ? token : null;
}

/** Give the lease back. Only the holder's token can release it. */
export async function releaseLease(key: string, token: string): Promise<void> {
  await getDb()
    .delete(dashboardLocks)
    .where(and(eq(dashboardLocks.key, key), eq(dashboardLocks.token, token)));
}

/**
 * Run `fn` while holding the lease `key`. Waits up to waitMs for it, then throws LeaseBusyError.
 * The lease is released when fn settles, whether it returns or throws.
 */
export async function withLease<T>(key: string, fn: () => Promise<T>, opts: LeaseOptions = {}): Promise<T> {
  const ttl = opts.ttlSeconds ?? 30;
  const waitMs = opts.waitMs ?? 8_000;
  const retryMs = opts.retryMs ?? 40;
  const until = Date.now() + waitMs;
  let token = await tryLease(key, ttl);
  while (!token) {
    if (Date.now() >= until) throw new LeaseBusyError(key);
    await sleep(retryMs + Math.floor(Math.random() * retryMs));
    token = await tryLease(key, ttl);
  }
  try {
    return await fn();
  } finally {
    await releaseLease(key, token).catch(() => {
      // An expired lease frees itself; nothing else to do.
    });
  }
}
