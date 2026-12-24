import { existsSync, mkdirSync } from "node:fs";
import { defineConfig } from "drizzle-kit";

// drizzle-kit config for the Breakdate web app. Owner: web-scaffold.
//
// npm run db:generate -w @breakdate/web   write SQL migrations to ./drizzle from lib/db/schema
// npm run db:migrate  -w @breakdate/web   apply ./drizzle migrations to the database
// npm run db:push     -w @breakdate/web   apply the schema directly (local development only)
//
// DATABASE_URL set: Postgres. Empty: the local PGlite folder ./.data/pglite.
// Stop `next dev` before running these against PGlite: only one process may open that folder.

for (const file of [".env.local", ".env"]) {
  if (existsSync(file)) process.loadEnvFile(file);
}

// `drizzle-kit migrate` with no migrations folder exits with code 1 and no message. Say why.
if (process.argv.includes("migrate") && !existsSync("./drizzle/meta/_journal.json")) {
  console.error(
    "[breakdate] apps/web/drizzle has no migrations yet. Generate them first: npm run db:generate -w @breakdate/web (then commit apps/web/drizzle).",
  );
  process.exit(1);
}

const url = process.env.DATABASE_URL?.trim();
const common = {
  dialect: "postgresql" as const,
  schema: "./lib/db/schema/index.ts",
  out: "./drizzle",
  // Asks for confirmation only when a change would lose data.
  strict: false,
  verbose: true,
};

const PGLITE_DIR = "./.data/pglite";
// PGlite creates only the last folder of the path, so make .data first.
if (!url) mkdirSync(PGLITE_DIR, { recursive: true });

export default url
  ? defineConfig({ ...common, dbCredentials: { url } })
  : defineConfig({ ...common, driver: "pglite", dbCredentials: { url: PGLITE_DIR } });
