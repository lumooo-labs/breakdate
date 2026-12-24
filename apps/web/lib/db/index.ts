// Database access. Owner: web-scaffold.
//
// getDb() picks a driver on first use (nothing connects at import time):
// - DATABASE_URL set: Postgres through postgres-js (production, Docker, Vercel).
// - DATABASE_URL empty: PGlite (Postgres compiled to WASM) in apps/web/.data/pglite, for local work.
//   A production server refuses this (EnvError) unless BREAKDATE_ALLOW_PGLITE=1: a container would
//   otherwise keep payments and sign-ups in a throwaway folder and lose them on the next deploy.
// - Under Vitest: whatever test/helpers/db.ts installed with useTestDb(). Tests never touch a
//   real database or the PGlite folder; calling getDb() in a test without useTestDb() throws.
//
// Create the tables first: `npm run db:push -w @breakdate/web` (local) or db:migrate (production).
import "server-only";
import { mkdirSync } from "node:fs";
import path from "node:path";
import { PGlite } from "@electric-sql/pglite";
import postgres from "postgres";
import { drizzle as drizzlePglite } from "drizzle-orm/pglite";
import { drizzle as drizzlePostgres } from "drizzle-orm/postgres-js";
import type { PgDatabase, PgQueryResultHKT } from "drizzle-orm/pg-core";
import { EnvError, env, isProduction, isTest } from "@/lib/env";
import * as schema from "./schema";

export { schema };
export type Schema = typeof schema;
/** The drizzle database type every area uses. Works with both drivers. */
export type Db = PgDatabase<PgQueryResultHKT, Schema>;
export type DbKind = "postgres" | "pglite" | "test";

interface DbState {
  db: Db;
  kind: DbKind;
  close: () => Promise<void>;
}

const store = globalThis as typeof globalThis & { __breakdateDb?: DbState };

/** Folder used by PGlite when DATABASE_URL is empty. */
export function pgliteDataDir(): string {
  return path.join(process.cwd(), ".data", "pglite");
}

/**
 * Which driver getDb() uses, or why it refuses. Exported for tests.
 * - url set: Postgres.
 * - tests: refuse (tests use useTestDb()).
 * - production without url: refuse unless BREAKDATE_ALLOW_PGLITE=1.
 * - otherwise: PGlite.
 */
export function pickDriver(o: { url?: string; production: boolean; test: boolean; allowPglite: boolean }): "postgres" | "pglite" {
  if (o.url) return "postgres";
  if (o.test) {
    throw new Error(
      "getDb() was called in a test without a test database. Call useTestDb() from test/helpers/db.ts in the test file.",
    );
  }
  if (o.production && !o.allowPglite) {
    throw new EnvError(
      "DATABASE_URL is not set. A production server needs Postgres. To try it on the local PGlite folder anyway, set BREAKDATE_ALLOW_PGLITE=1.",
    );
  }
  return "pglite";
}

function open(): DbState {
  const e = env();
  const url = e.DATABASE_URL;
  const driver = pickDriver({ url, production: isProduction(), test: isTest(), allowPglite: e.BREAKDATE_ALLOW_PGLITE });
  if (driver === "postgres" && url) {
    // prepare: false keeps it working behind transaction poolers (PgBouncer, Supabase, Neon pooler).
    const client = postgres(url, { max: 5, prepare: false, idle_timeout: 20, connect_timeout: 10 });
    return {
      db: drizzlePostgres(client, { schema }) as unknown as Db,
      kind: "postgres",
      close: () => client.end({ timeout: 5 }),
    };
  }
  const dir = pgliteDataDir();
  mkdirSync(dir, { recursive: true });
  if (isProduction()) {
    console.warn(`[breakdate] DATABASE_URL is not set. BREAKDATE_ALLOW_PGLITE=1, so using PGlite in ${dir}. Data there is lost when the container is replaced.`);
  }
  const client = new PGlite(dir);
  return {
    db: drizzlePglite(client, { schema }) as unknown as Db,
    kind: "pglite",
    close: () => client.close(),
  };
}

/**
 * The shared database. Cached on globalThis so dev hot reloads reuse one connection.
 * Throws EnvError in production when DATABASE_URL is missing (see the top of this file).
 */
export function getDb(): Db {
  store.__breakdateDb ??= open();
  return store.__breakdateDb.db;
}

/** Postgres error code for "relation does not exist". */
const UNDEFINED_TABLE = "42P01";

/**
 * True when an error (or its cause, as drizzle wraps driver errors) says a table is missing:
 * the migrations have not been applied to this database. Use it to show "not set up yet"
 * instead of a generic failure.
 */
export function isMissingTableError(err: unknown): boolean {
  for (let e: unknown = err, depth = 0; e && typeof e === "object" && depth < 5; depth++) {
    const code = (e as { code?: unknown }).code;
    if (code === UNDEFINED_TABLE) return true;
    const message = (e as { message?: unknown }).message;
    if (typeof message === "string" && /relation "[^"]+" does not exist/.test(message)) return true;
    e = (e as { cause?: unknown }).cause;
  }
  return false;
}

/**
 * Short, log-safe description of a database error: no SQL text or parameter values.
 * Missing tables and a missing DATABASE_URL get a message that says what to do.
 */
export function describeDbError(err: unknown): string {
  if (isMissingTableError(err)) {
    return "the database tables are missing. Run `npm run db:migrate -w @breakdate/web` with DATABASE_URL set.";
  }
  if (err instanceof EnvError) return err.message;
  for (let e: unknown = err, depth = 0; e && typeof e === "object" && depth < 5; depth++) {
    const code = (e as { code?: unknown }).code;
    if (typeof code === "string" && /^[0-9A-Z]{5}$/.test(code)) return `database error ${code}`;
    if (typeof code === "string" && /^E[A-Z]+$/.test(code)) return `database connection failed (${code})`;
    e = (e as { cause?: unknown }).cause;
  }
  return "database query failed";
}

/** Which driver getDb() is using, or null before the first call. */
export function getDbKind(): DbKind | null {
  return store.__breakdateDb?.kind ?? null;
}

/** Close the shared database and forget it. */
export async function closeDb(): Promise<void> {
  const state = store.__breakdateDb;
  store.__breakdateDb = undefined;
  if (state) await state.close();
}

/**
 * Tests only: make getDb() return this database. test/helpers/db.ts calls it; areas do not.
 * Pass null to clear it without closing.
 */
export function setDbForTests(db: Db | null, close: () => Promise<void> = async () => {}): void {
  if (!isTest()) throw new Error("setDbForTests() is for tests only.");
  store.__breakdateDb = db ? { db, kind: "test", close } : undefined;
}
