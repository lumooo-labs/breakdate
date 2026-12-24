// Owner: web-dashboard. Tables for: fix pull request records, GitHub webhook deliveries, repo access
// checks, per-user leases, project email alerts and private repo previews.
//
// Re-exported from ./index.ts, so tables defined here are part of the full schema that
// test/helpers/db.ts applies to every test database and that drizzle-kit generates migrations from.
// Rules: relative imports only (no "@/"), reference core tables from "./core", snake_case SQL names.
// Do not commit files under apps/web/drizzle/: migrations are generated once after the areas merge.
import { sql } from "drizzle-orm";
import { bigint, boolean, date, index, integer, pgTable, text, timestamp, uniqueIndex, uuid } from "drizzle-orm/pg-core";
import { projects, users } from "./core";

export const FIX_PR_STATUSES = ["open", "merged", "closed"] as const;
export type FixPrStatus = (typeof FIX_PR_STATUSES)[number];

/**
 * A fix pull request Breakdate opened from its own app identity after the user clicked
 * "Open pull request". The branch is always new (breakdate/fix-YYYY-MM-DD[-n]); the default
 * branch is never written to. Status follows the pull_request webhook.
 */
export const fixPrs = pgTable(
  "fix_prs",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    projectId: uuid("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    /** GitHub's numeric repo id. With number, it identifies the pull request in webhooks. */
    repoId: bigint("repo_id", { mode: "number" }).notNull(),
    repoFullName: text("repo_full_name").notNull(),
    number: integer("number").notNull(),
    url: text("url").notNull(),
    status: text("status", { enum: FIX_PR_STATUSES }).notNull().default("open"),
    /** The new branch, e.g. "breakdate/fix-2026-12-22". */
    branch: text("branch").notNull(),
    /** The default branch the pull request targets. */
    baseBranch: text("base_branch").notNull(),
    /** Commit on the default branch the fix was built from. */
    baseSha: text("base_sha").notNull(),
    /** The commit Breakdate created on the new branch. */
    commitSha: text("commit_sha").notNull(),
    editsCount: integer("edits_count").notNull().default(0),
    manualCount: integer("manual_count").notNull().default(0),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
    closedAt: timestamp("closed_at", { withTimezone: true }),
  },
  (t) => [
    uniqueIndex("fix_prs_repo_number_key").on(t.repoId, t.number),
    index("fix_prs_project_created_idx").on(t.projectId, t.createdAt),
  ],
);

/**
 * GitHub webhook deliveries already handled, keyed by the X-GitHub-Delivery id, so a redelivery
 * is answered without running the handler again. Holds no payload. Rows older than 30 days are pruned.
 */
export const githubWebhookDeliveries = pgTable(
  "github_webhook_deliveries",
  {
    deliveryId: text("delivery_id").primaryKey(),
    event: text("event").notNull(),
    receivedAt: timestamp("received_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("github_webhook_deliveries_received_idx").on(t.receivedAt)],
);

export type FixPr = typeof fixPrs.$inferSelect;
export type NewFixPr = typeof fixPrs.$inferInsert;

export const ACCESS_STATUSES = ["ok", "no-access", "signin-again"] as const;
export type AccessStatus = (typeof ACCESS_STATUSES)[number];

/**
 * The last time Breakdate checked, with the project owner's own GitHub token, that they can still
 * open the repo through the installation (lib/dashboard/access.ts). Every scan, prepared fix and
 * fix pull request checks again first; this row is what the pages show in between.
 * "no-access": GitHub no longer lists the repo for them. "signin-again": their token is gone.
 */
export const projectAccess = pgTable("project_access", {
  projectId: uuid("project_id")
    .primaryKey()
    .references(() => projects.id, { onDelete: "cascade" }),
  status: text("status", { enum: ACCESS_STATUSES }).notNull(),
  checkedAt: timestamp("checked_at", { withTimezone: true }).notNull().defaultNow(),
});

/**
 * Short leases that serialise one kind of change per user (lib/dashboard/locks.ts), for example
 * "add-project:<userId>", so concurrent requests cannot all pass a plan limit check. A lease that
 * outlives its expiry belongs to a request that died and may be taken over.
 */
export const dashboardLocks = pgTable("dashboard_locks", {
  key: text("key").primaryKey(),
  token: text("token").notNull(),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
});

/**
 * Email alerts for one dashboard project (lib/dashboard/alerts.ts): the 30, 7 and 1 day countdown
 * and new breaking lines, sent to the account's email. emailOff is the owner's switch on the
 * project page. lastEvaluatedOn is a claim: one evaluation per project per UTC day.
 */
export const projectAlerts = pgTable("project_alerts", {
  projectId: uuid("project_id")
    .primaryKey()
    .references(() => projects.id, { onDelete: "cascade" }),
  emailOff: boolean("email_off").notNull().default(false),
  /** "2027-01-14:7" keys already sent (lib/alerts/thresholds.ts). */
  sentThresholds: text("sent_thresholds").array().notNull().default(sql`'{}'::text[]`),
  /** Breaking finding keys of the last evaluated scan (lib/alerts/scan-summary.ts). Null before the first. */
  findingKeys: text("finding_keys").array(),
  lastScanId: uuid("last_scan_id"),
  lastEvaluatedOn: date("last_evaluated_on", { mode: "string" }),
  lastAlertAt: timestamp("last_alert_at", { withTimezone: true }),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

/**
 * A counts-only look at a private repo for a signed-in user whose plan does not cover it yet
 * (lib/dashboard/preview.ts): how many lines Breakdate can change and how many need a person.
 * No code, no diff and no file names are stored. Kept so the page can show it and to cap previews per day.
 */
export const repoPreviews = pgTable(
  "repo_previews",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    installationId: bigint("installation_id", { mode: "number" }).notNull(),
    repoId: bigint("repo_id", { mode: "number" }).notNull(),
    repoFullName: text("repo_full_name").notNull(),
    commitSha: text("commit_sha"),
    status: text("status", { enum: ["running", "done", "error"] }).notNull().default("running"),
    breakingCount: integer("breaking_count").notNull().default(0),
    /** Lines the fix pull request would change. */
    editCount: integer("edit_count").notNull().default(0),
    /** Files the fix pull request would change. */
    fileCount: integer("file_count").notNull().default(0),
    manualCount: integer("manual_count").notNull().default(0),
    error: text("error"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("repo_previews_user_created_idx").on(t.userId, t.createdAt)],
);

export type ProjectAccess = typeof projectAccess.$inferSelect;
export type ProjectAlert = typeof projectAlerts.$inferSelect;
export type RepoPreview = typeof repoPreviews.$inferSelect;
