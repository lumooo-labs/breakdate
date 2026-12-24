// Tables for the public web checker. Owner: web-checker.
//
// Re-exported from ./index.ts, so tables defined here are part of the full schema that
// test/helpers/db.ts applies to every test database and that drizzle-kit generates migrations from.
// Rules: relative imports only (no "@/"), reference core tables from "./core", snake_case SQL names.
// Do not commit files under apps/web/drizzle/: migrations are generated once after the areas merge.
//
// Nothing here stores code from a repo except the fix preview diff (a few lines of context around
// each safe edit), which the result page shows. No IP addresses, no user ids.
import { boolean, integer, jsonb, pgTable, text, timestamp, uuid } from "drizzle-orm/pg-core";
import type { ManualStep } from "@breakdate/core";
import { scans } from "./core";

const createdAt = () => timestamp("created_at", { withTimezone: true }).notNull().defaultNow();
const updatedAt = () => timestamp("updated_at", { withTimezone: true }).notNull().defaultNow();

export const CHECKER_LOOKUPS = ["ok", "not-found", "private"] as const;
export type CheckerLookup = (typeof CHECKER_LOOKUPS)[number];

/**
 * One row per public repo someone checked (or asked a badge for). It caches the GitHub lookup
 * (default branch and head commit) for a few minutes so page views do not spend GitHub API calls,
 * remembers commits that were too large to download, points at the newest finished scan, and
 * throttles background refreshes started by badge requests.
 */
export const checkerRepos = pgTable("checker_repos", {
  /** Lowercase "owner/name", the lookup key. GitHub names are case-insensitive. */
  key: text("key").primaryKey(),
  /** "Owner/Name" as GitHub spells it (after renames), or as typed before the first lookup. */
  fullName: text("full_name").notNull(),
  defaultBranch: text("default_branch"),
  /** Commit SHA of the default branch at resolvedAt. */
  headSha: text("head_sha"),
  /** Result of the last GitHub lookup. */
  lookup: text("lookup", { enum: CHECKER_LOOKUPS }).notNull().default("ok"),
  /** Plain-English reason shown again while a failed lookup is cached ("has no commits yet"). */
  lookupMessage: text("lookup_message"),
  /** When GitHub was last asked about this repo. Null: never. */
  resolvedAt: timestamp("resolved_at", { withTimezone: true }),
  /** A commit that was too large to check, so it is not downloaded again for a day. */
  tooLargeSha: text("too_large_sha"),
  tooLargeAt: timestamp("too_large_at", { withTimezone: true }),
  tooLargeMessage: text("too_large_message"),
  /** Newest finished public scan of this repo. */
  latestScanId: uuid("latest_scan_id").references(() => scans.id, { onDelete: "set null" }),
  /** Last time a badge request started a background refresh. */
  badgeRefreshAt: timestamp("badge_refresh_at", { withTimezone: true }),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
});

/** What the archive held, for the "what we checked" line on the result page. */
export interface CheckerArchiveStats {
  /** Regular files in the archive before filtering. */
  totalFiles: number;
  /** Text files handed to the scanner. */
  textFiles: number;
  /** Skipped files by reason (binary, tooLarge, ignored, links, badPath, outsideRoot, duplicate, other). */
  skipped: Record<string, number>;
  compressedBytes: number;
}

/** Extra results of a public check that the core `scans` row has no column for. One per scan. */
export const checkerScanDetails = pgTable("checker_scan_details", {
  scanId: uuid("scan_id")
    .primaryKey()
    .references(() => scans.id, { onDelete: "cascade" }),
  defaultBranch: text("default_branch"),
  /** Unified diff of the safe fixes (planFixes + unifiedDiff from @breakdate/core). Capped in size. */
  diff: text("diff").notNull().default(""),
  diffTruncated: boolean("diff_truncated").notNull().default(false),
  /** Number of safe edits, and the files they touch. */
  edits: integer("edits").notNull().default(0),
  filesChanged: integer("files_changed").notNull().default(0),
  /** Steps a person has to do by hand. Capped in count. */
  manual: jsonb("manual").$type<ManualStep[]>().notNull(),
  manualTotal: integer("manual_total").notNull().default(0),
  /** Findings before the stored list was capped (scans.result keeps at most a few thousand). */
  totalFindings: integer("total_findings").notNull().default(0),
  archive: jsonb("archive").$type<CheckerArchiveStats>(),
  createdAt: createdAt(),
});

export type CheckerRepo = typeof checkerRepos.$inferSelect;
export type NewCheckerRepo = typeof checkerRepos.$inferInsert;
export type CheckerScanDetails = typeof checkerScanDetails.$inferSelect;
