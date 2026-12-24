import { describe, expect, it } from "vitest";
import { eq, sql } from "drizzle-orm";
import { createTestDb, schemaStatements, useTestDb } from "@/test/helpers/db";
import { EnvError } from "@/lib/env";
import { describeDbError, getDb, getDbKind, isMissingTableError, pickDriver } from "./index";
import { clients, metricsDaily, projects, scans, users } from "./schema";

describe("test database helper", () => {
  const t = useTestDb();

  it("gives getDb() the fresh test database", async () => {
    expect(getDb()).toBe(t.db);
    expect(getDbKind()).toBe("test");
    await getDb().insert(users).values({ githubId: 1, login: "a" });
    expect(await t.db.select().from(users)).toHaveLength(1);
  });

  it("starts every test empty", async () => {
    expect(await t.db.select().from(users)).toEqual([]);
  });

  it("applies the whole schema with constraints", async () => {
    const [u] = await t.db.insert(users).values({ githubId: 2, login: "b" }).returning();
    const [c] = await t.db.insert(clients).values({ userId: u!.id, name: "Acme" }).returning();
    const [p] = await t.db
      .insert(projects)
      .values({ userId: u!.id, repoFullName: "acme/app", clientId: c!.id, private: true })
      .returning();
    await t.db.insert(scans).values({ projectId: p!.id, repoFullName: "acme/app", status: "done", earliestDate: "2027-01-14" });
    await t.db.insert(scans).values({ repoFullName: "public/repo", status: "queued" });
    await expect(t.db.insert(users).values({ githubId: 2, login: "dupe" })).rejects.toThrow();
    await expect(t.db.insert(projects).values({ userId: u!.id, repoFullName: "acme/app" })).rejects.toThrow();
    // Deleting the user removes their clients, projects and project scans; public scans stay.
    await t.db.delete(users).where(eq(users.id, u!.id));
    expect(await t.db.select().from(projects)).toEqual([]);
    const left = await t.db.select().from(scans);
    expect(left.map((s) => s.repoFullName)).toEqual(["public/repo"]);
    await t.db.insert(metricsDaily).values({ day: "2026-12-22", event: "x", count: 1 });
    await expect(t.db.insert(metricsDaily).values({ day: "2026-12-22", event: "x", count: 1 })).rejects.toThrow();
  });

  it("stores scan results as JSON and dates as strings", async () => {
    const [s] = await t.db
      .insert(scans)
      .values({
        repoFullName: "a/b",
        status: "done",
        earliestDate: "2027-01-14",
        result: { findings: [], filesScanned: 3, filesSkipped: 0, byEvent: {} },
      })
      .returning();
    expect(s!.earliestDate).toBe("2027-01-14");
    expect(s!.result?.filesScanned).toBe(3);
  });
});

describe("createTestDb", () => {
  it("makes separate databases", async () => {
    const a = await createTestDb();
    const b = await createTestDb();
    await a.db.insert(users).values({ githubId: 9, login: "only-in-a" });
    expect(await b.db.select().from(users)).toEqual([]);
    const r = await a.db.execute(sql`select count(*)::int as n from users`);
    expect(r).toBeTruthy();
    await a.close();
    await b.close();
  });

  it("generates statements for every table in the schema", async () => {
    const sqlText = (await schemaStatements()).join("\n");
    for (const table of ["users", "user_tokens", "installations", "user_installations", "clients", "projects", "scans", "metrics_daily", "rate_limits"]) {
      expect(sqlText).toContain(`CREATE TABLE "${table}"`);
    }
  });
});

describe("getDb outside useTestDb", () => {
  it("refuses to open a real database in tests", () => {
    expect(() => getDb()).toThrow(/useTestDb/);
  });
});

describe("pickDriver", () => {
  const base = { production: false, test: false, allowPglite: false };

  it("uses Postgres whenever DATABASE_URL is set", () => {
    expect(pickDriver({ ...base, url: "postgres://x", production: true })).toBe("postgres");
  });

  it("uses PGlite for local work", () => {
    expect(pickDriver(base)).toBe("pglite");
  });

  it("refuses PGlite in production unless BREAKDATE_ALLOW_PGLITE is set", () => {
    expect(() => pickDriver({ ...base, production: true })).toThrow(EnvError);
    expect(() => pickDriver({ ...base, production: true })).toThrow(/DATABASE_URL is not set/);
    expect(pickDriver({ ...base, production: true, allowPglite: true })).toBe("pglite");
  });

  it("refuses any real database in tests", () => {
    expect(() => pickDriver({ ...base, test: true })).toThrow(/useTestDb/);
  });
});

describe("database error descriptions", () => {
  const t = useTestDb();

  it("spots missing tables (migrations not applied) through drizzle's wrapper", async () => {
    await t.client.exec("DROP TABLE metrics_daily");
    let caught: unknown;
    try {
      await t.db.select().from(metricsDaily);
    } catch (err) {
      caught = err;
    }
    expect(isMissingTableError(caught)).toBe(true);
    expect(describeDbError(caught)).toMatch(/tables are missing.*db:migrate/);
    expect(describeDbError(caught)).not.toMatch(/select/i);
  });

  it("keeps other errors short and free of SQL", async () => {
    let caught: unknown;
    try {
      await t.db.insert(users).values({ githubId: 1, login: "a" });
      await t.db.insert(users).values({ githubId: 1, login: "secret-login-value" });
    } catch (err) {
      caught = err;
    }
    expect(isMissingTableError(caught)).toBe(false);
    expect(describeDbError(caught)).toBe("database error 23505");
    expect(describeDbError(new EnvError("DATABASE_URL is not set."))).toBe("DATABASE_URL is not set.");
    expect(describeDbError(Object.assign(new Error("connect ECONNREFUSED"), { code: "ECONNREFUSED" }))).toBe("database connection failed (ECONNREFUSED)");
    expect(describeDbError("weird")).toBe("database query failed");
  });
});
