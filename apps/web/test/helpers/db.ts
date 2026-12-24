// Real Postgres (PGlite, in memory) for tests. Owner: web-scaffold.
//
// How the schema gets in, without migration files:
// 1. drizzle-kit's programmatic API (drizzle-kit/api, v0.31) diffs an empty snapshot against
//    lib/db/schema/index.ts and returns the CREATE TABLE / INDEX / FOREIGN KEY statements.
//    Any table an area adds to its schema file is included automatically.
// 2. Once per test worker, those statements run on a blank in-memory PGlite, and its data folder
//    is dumped to a Blob (the "template", about 40 MB, kept in memory).
// 3. Each test gets a new PGlite loaded from that template (about 65 ms instead of 350 ms).
//
// Usage in a test file:
//   import { useTestDb } from "@/test/helpers/db";
//   const t = useTestDb();               // fresh database before each test, closed after
//   it("...", async () => { await t.db.insert(users).values(...); await codeThatCallsGetDb(); });
//
// Code under test that calls getDb() gets the same fresh database. For a standalone database,
// call createTestDb() and close() it yourself.
import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { generateDrizzleJson, generateMigration } from "drizzle-kit/api";
import { afterEach, beforeEach } from "vitest";
import * as schema from "@/lib/db/schema";
import { closeDb, setDbForTests, type Db } from "@/lib/db";

export interface TestDb {
  db: Db;
  client: PGlite;
  close: () => Promise<void>;
}

let statements: Promise<string[]> | undefined;

/** SQL statements that create the full schema, generated from lib/db/schema by drizzle-kit. */
export function schemaStatements(): Promise<string[]> {
  statements ??= generateMigration(
    generateDrizzleJson({}),
    generateDrizzleJson(schema as unknown as Record<string, unknown>),
  );
  return statements;
}

let template: Promise<Blob> | undefined;

function getTemplate(): Promise<Blob> {
  template ??= (async () => {
    const client = new PGlite();
    try {
      for (const sql of await schemaStatements()) await client.exec(sql);
      return await client.dumpDataDir("none");
    } finally {
      await client.close();
    }
  })();
  return template;
}

/** A new in-memory database with the full schema. Close it when done. */
export async function createTestDb(): Promise<TestDb> {
  const client = new PGlite({ loadDataDir: await getTemplate() });
  await client.waitReady;
  const db = drizzle(client, { schema }) as unknown as Db;
  return { db, client, close: () => client.close() };
}

/**
 * Give every test in this file a fresh database, also returned by getDb().
 * Read t.db and t.client inside tests or hooks, not at the top level.
 */
export function useTestDb(): { readonly db: Db; readonly client: PGlite } {
  let current: TestDb | undefined;
  beforeEach(async () => {
    current = await createTestDb();
    setDbForTests(current.db, current.close);
  });
  afterEach(async () => {
    current = undefined;
    await closeDb();
  });
  const need = (): TestDb => {
    if (!current) throw new Error("useTestDb(): the database exists only inside tests and hooks.");
    return current;
  };
  return {
    get db() {
      return need().db;
    },
    get client() {
      return need().client;
    },
  };
}
