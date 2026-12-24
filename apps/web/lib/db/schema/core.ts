// Core tables shared by every area. Owner: web-scaffold.
//
// Rules for every schema file in this folder:
// - Use relative imports only (drizzle-kit loads these files without the "@/" alias).
// - Table and column names are snake_case in SQL, camelCase in TypeScript.
// - Never store raw IP addresses, raw tokens or secrets. Tokens are encrypted (lib/auth/crypto.ts).
import {
  bigint,
  boolean,
  date,
  index,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";
import type { ScanResult } from "@breakdate/core";

const createdAt = () => timestamp("created_at", { withTimezone: true }).notNull().defaultNow();
const updatedAt = () => timestamp("updated_at", { withTimezone: true }).notNull().defaultNow();

/** A person who signed in with GitHub. */
export const users = pgTable(
  "users",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    githubId: bigint("github_id", { mode: "number" }).notNull(),
    login: text("login").notNull(),
    avatarUrl: text("avatar_url"),
    /** Public or primary email from GitHub, if it shared one. */
    email: text("email"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
    lastSignInAt: timestamp("last_sign_in_at", { withTimezone: true }),
    /**
     * Goes up by one on sign out (lib/auth/user.ts revokeSessions). Session cookies carry the value
     * they were issued with, and a cookie with an older value is refused, on every device.
     */
    sessionVersion: integer("session_version").notNull().default(0),
  },
  (t) => [uniqueIndex("users_github_id_key").on(t.githubId)],
);

/** The GitHub App user token for a user, encrypted with AES-256-GCM (lib/auth/crypto.ts). */
export const userTokens = pgTable("user_tokens", {
  userId: uuid("user_id")
    .primaryKey()
    .references(() => users.id, { onDelete: "cascade" }),
  accessTokenEnc: text("access_token_enc").notNull(),
  /** Null when the GitHub App does not use expiring user tokens. */
  accessTokenExpiresAt: timestamp("access_token_expires_at", { withTimezone: true }),
  refreshTokenEnc: text("refresh_token_enc"),
  refreshTokenExpiresAt: timestamp("refresh_token_expires_at", { withTimezone: true }),
  updatedAt: updatedAt(),
});

/** A GitHub App installation on a user or organisation account. id is GitHub's installation id. */
export const installations = pgTable("installations", {
  id: bigint("id", { mode: "number" }).primaryKey(),
  accountLogin: text("account_login").notNull(),
  accountId: bigint("account_id", { mode: "number" }),
  /** "User" or "Organization", as GitHub reports it. */
  accountType: text("account_type").notNull(),
  suspended: boolean("suspended").notNull().default(false),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
});

/** Which users can see which installations (from GET /user/installations). */
export const userInstallations = pgTable(
  "user_installations",
  {
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    installationId: bigint("installation_id", { mode: "number" })
      .notNull()
      .references(() => installations.id, { onDelete: "cascade" }),
    createdAt: createdAt(),
  },
  (t) => [primaryKey({ name: "user_installations_pk", columns: [t.userId, t.installationId] })],
);

/** A client of a freelancer or agency. Projects can be grouped by client. */
export const clients = pgTable(
  "clients",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex("clients_user_name_key").on(t.userId, t.name)],
);

/** A repository a user watches in the dashboard. */
export const projects = pgTable(
  "projects",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    /** Null for a public repo added without the GitHub App (no fix pull requests then). */
    installationId: bigint("installation_id", { mode: "number" }).references(() => installations.id, {
      onDelete: "set null",
    }),
    /** "owner/name" */
    repoFullName: text("repo_full_name").notNull(),
    /** GitHub's numeric repo id; stays the same when a repo is renamed. */
    repoId: bigint("repo_id", { mode: "number" }),
    private: boolean("private").notNull().default(false),
    clientId: uuid("client_id").references(() => clients.id, { onDelete: "set null" }),
    defaultBranch: text("default_branch"),
    createdAt: createdAt(),
    lastScanAt: timestamp("last_scan_at", { withTimezone: true }),
  },
  (t) => [
    uniqueIndex("projects_user_repo_key").on(t.userId, t.repoFullName),
    index("projects_installation_idx").on(t.installationId),
  ],
);

export const SCAN_STATUSES = ["queued", "running", "done", "error"] as const;
export type ScanStatus = (typeof SCAN_STATUSES)[number];

/**
 * One scan of one commit. projectId is null for public checks from the web checker.
 * Cache rule for public checks: reuse a "done" scan with the same repoFullName, commitSha and dataAsOf.
 */
export const scans = pgTable(
  "scans",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    projectId: uuid("project_id").references(() => projects.id, { onDelete: "cascade" }),
    repoFullName: text("repo_full_name").notNull(),
    commitSha: text("commit_sha"),
    status: text("status", { enum: SCAN_STATUSES }).notNull().default("queued"),
    filesScanned: integer("files_scanned").notNull().default(0),
    /** Earliest "breaks" date among findings (ISO YYYY-MM-DD), null if none. */
    earliestDate: date("earliest_date", { mode: "string" }),
    breakingCount: integer("breaking_count").notNull().default(0),
    fixableCount: integer("fixable_count").notNull().default(0),
    /** Full ScanResult from @breakdate/core. daysLeft inside is relative to the scan day. */
    result: jsonb("result").$type<ScanResult>(),
    /** DATA_AS_OF of the @breakdate/data snapshot used, so results can be redone when data changes. */
    dataAsOf: text("data_as_of"),
    /** Short, safe message for the user when status is "error". Never a stack trace. */
    error: text("error"),
    createdAt: createdAt(),
  },
  (t) => [
    index("scans_repo_commit_idx").on(t.repoFullName, t.commitSha),
    index("scans_project_created_idx").on(t.projectId, t.createdAt),
  ],
);

/**
 * Counting, not tracking: one row per UTC day and event name. No personal data.
 * A unique index rather than a composite primary key: drizzle-kit 0.31 push re-creates composite
 * keys on date/text and timestamp/text columns on every run, which fails on PGlite.
 */
export const metricsDaily = pgTable(
  "metrics_daily",
  {
    day: date("day", { mode: "string" }).notNull(),
    event: text("event").notNull(),
    count: integer("count").notNull().default(0),
  },
  (t) => [uniqueIndex("metrics_daily_day_event_key").on(t.day, t.event)],
);

/**
 * Fixed-window rate limit counters (lib/rate-limit.ts).
 * key is an HMAC of bucket + client IP with a daily salt. Raw IPs are never stored.
 */
export const rateLimits = pgTable(
  "rate_limits",
  {
    key: text("key").notNull(),
    windowStart: timestamp("window_start", { withTimezone: true }).notNull(),
    count: integer("count").notNull().default(0),
  },
  (t) => [uniqueIndex("rate_limits_key_window_key").on(t.key, t.windowStart), index("rate_limits_window_idx").on(t.windowStart)],
);

export type User = typeof users.$inferSelect;
export type NewUser = typeof users.$inferInsert;
export type UserToken = typeof userTokens.$inferSelect;
export type Installation = typeof installations.$inferSelect;
export type Client = typeof clients.$inferSelect;
export type Project = typeof projects.$inferSelect;
export type NewProject = typeof projects.$inferInsert;
export type Scan = typeof scans.$inferSelect;
export type NewScan = typeof scans.$inferInsert;
export type MetricDaily = typeof metricsDaily.$inferSelect;
