// The committed migrations in apps/web/drizzle: they must match lib/db/schema and apply cleanly to a
// blank database. Owner: web-scaffold. If the first test fails, run `npm run db:generate -w @breakdate/web`
// and commit the new file in apps/web/drizzle.
import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { generateDrizzleJson, generateMigration } from "drizzle-kit/api";
import { describe, expect, it } from "vitest";
import * as schema from "@/lib/db/schema";

const DIR = path.join(__dirname, "..", "..", "drizzle");

interface Journal {
  entries: { idx: number; tag: string }[];
}

function journal(): Journal {
  return JSON.parse(readFileSync(path.join(DIR, "meta", "_journal.json"), "utf8")) as Journal;
}

describe("database migrations (apps/web/drizzle)", () => {
  it("are up to date with lib/db/schema", async () => {
    const entries = journal().entries;
    expect(entries.length).toBeGreaterThan(0);
    const last = entries[entries.length - 1]!;
    const snapshot = JSON.parse(
      readFileSync(path.join(DIR, "meta", `${String(last.idx).padStart(4, "0")}_snapshot.json`), "utf8"),
    ) as Parameters<typeof generateMigration>[0];
    const pending = await generateMigration(snapshot, generateDrizzleJson(schema as unknown as Record<string, unknown>));
    expect(pending).toEqual([]);
  });

  it("has one SQL file per journal entry", () => {
    const files = readdirSync(DIR).filter((f) => f.endsWith(".sql")).sort();
    expect(files).toEqual(journal().entries.map((e) => `${e.tag}.sql`));
  });

  it("apply in order to a blank database and create every table", async () => {
    const client = new PGlite();
    try {
      for (const e of journal().entries) {
        const sql = readFileSync(path.join(DIR, `${e.tag}.sql`), "utf8");
        for (const statement of sql.split("--> statement-breakpoint")) {
          if (statement.trim()) await client.exec(statement);
        }
      }
      const tables = await client.query<{ tablename: string }>("select tablename from pg_tables where schemaname = 'public'");
      const names = tables.rows.map((r) => r.tablename);
      for (const t of ["users", "projects", "scans", "alert_watches", "subscriptions", "purchases", "rate_limits", "checker_repos"]) {
        expect(names).toContain(t);
      }
    } finally {
      await client.close();
    }
  });
});
