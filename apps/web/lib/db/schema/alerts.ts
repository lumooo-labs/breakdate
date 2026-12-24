// Email alerts: subscribers, what each one watches, and a log of sent emails. Owner: web-alerts.
//
// Re-exported from ./index.ts, so these tables are part of the full schema that test/helpers/db.ts
// applies to every test database and that drizzle-kit generates migrations from.
// Rules: relative imports only (no "@/"), snake_case SQL names. Do not commit apps/web/drizzle/.
//
// Privacy:
// - The email address lives only in alert_subscribers. email_log never stores addresses or bodies.
// - Tokens are never stored. Confirm tokens are kept as a SHA-256 hash on the watch. Every alert
//   email carries its own random unsubscribe token, kept as a SHA-256 hash on its email_log row,
//   so links in old emails keep working without storing anything that can be reused.
import { boolean, date, index, jsonb, pgTable, text, timestamp, uniqueIndex, uuid } from "drizzle-orm/pg-core";

const createdAt = () => timestamp("created_at", { withTimezone: true }).notNull().defaultNow();
const updatedAt = () => timestamp("updated_at", { withTimezone: true }).notNull().defaultNow();

/** One email address that asked for alerts. */
export const alertSubscribers = pgTable(
  "alert_subscribers",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    /** Trimmed and lowercased. Used only to send the emails this person asked for. */
    email: text("email").notNull(),
    /** True once the address confirmed at least one watch (double opt-in). */
    confirmed: boolean("confirmed").notNull().default(false),
    confirmedAt: timestamp("confirmed_at", { withTimezone: true }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
    /** Set when they stop all emails. The row stays so the address is not mailed again by mistake. */
    unsubscribedAt: timestamp("unsubscribed_at", { withTimezone: true }),
  },
  (t) => [uniqueIndex("alert_subscribers_email_key").on(t.email)],
);

export const WATCH_KINDS = ["repo", "general"] as const;
export type WatchKind = (typeof WATCH_KINDS)[number];

export const WATCH_STATUSES = ["pending", "active", "stopped"] as const;
export type WatchStatus = (typeof WATCH_STATUSES)[number];

/**
 * Something a subscriber asked to hear about.
 * - kind "repo": countdown emails 30, 7 and 1 day before the repo's earliest break date, and an
 *   email when a weekly check finds new breaking lines.
 * - kind "general": the weekly Switch List digest on Mondays.
 * Every watch starts "pending" and needs its own confirmation, even for a confirmed address.
 */
export const alertWatches = pgTable(
  "alert_watches",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    subscriberId: uuid("subscriber_id")
      .notNull()
      .references(() => alertSubscribers.id, { onDelete: "cascade" }),
    kind: text("kind", { enum: WATCH_KINDS }).notNull(),
    /** "owner/name" for repo watches, null for general. */
    repoFullName: text("repo_full_name"),
    /** "general" or "repo:owner/name" in lower case: one watch per subscriber and target. */
    target: text("target").notNull(),
    status: text("status", { enum: WATCH_STATUSES }).notNull().default("pending"),
    /** SHA-256 (base64url) of the confirm token from the latest confirm email. */
    confirmTokenHash: text("confirm_token_hash"),
    confirmExpiresAt: timestamp("confirm_expires_at", { withTimezone: true }),
    confirmSentAt: timestamp("confirm_sent_at", { withTimezone: true }),
    confirmedAt: timestamp("confirmed_at", { withTimezone: true }),
    stoppedAt: timestamp("stopped_at", { withTimezone: true }),
    /** Countdown thresholds already sent, as "YYYY-MM-DD:days", e.g. "2027-01-14:7". Null means none. */
    sentThresholds: jsonb("sent_thresholds").$type<string[]>(),
    /** Breaking findings at the last check, as keys from lib/alerts/scan-summary.ts. Null before the first check. */
    findingKeys: jsonb("finding_keys").$type<string[]>(),
    /** The scan the finding keys came from. Not a foreign key: scans belong to the checker. */
    lastScanId: uuid("last_scan_id"),
    lastEvaluatedAt: timestamp("last_evaluated_at", { withTimezone: true }),
    lastAlertAt: timestamp("last_alert_at", { withTimezone: true }),
    /** General watches: the Monday (ISO date) of the last digest sent. */
    lastDigestOn: date("last_digest_on", { mode: "string" }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    uniqueIndex("alert_watches_subscriber_target_key").on(t.subscriberId, t.target),
    index("alert_watches_confirm_token_idx").on(t.confirmTokenHash),
    index("alert_watches_kind_status_idx").on(t.kind, t.status),
  ],
);

export const EMAIL_KINDS = ["confirm", "countdown", "new-findings", "digest"] as const;
export type EmailKind = (typeof EMAIL_KINDS)[number];

export const EMAIL_LOG_STATUSES = ["sending", "sent", "failed"] as const;
export type EmailLogStatus = (typeof EMAIL_LOG_STATUSES)[number];

/**
 * One row per email Breakdate tried to send. No addresses, subjects or bodies.
 * The unique (watch_id, dedupe_key) index is what makes each alert go out at most once, even when
 * the cron runs twice at the same time.
 */
export const emailLog = pgTable(
  "email_log",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    subscriberId: uuid("subscriber_id")
      .notNull()
      .references(() => alertSubscribers.id, { onDelete: "cascade" }),
    /** Null for confirm emails, which can cover more than one watch. */
    watchId: uuid("watch_id").references(() => alertWatches.id, { onDelete: "cascade" }),
    kind: text("kind", { enum: EMAIL_KINDS }).notNull(),
    /** "t:2027-01-14:7" (threshold), "n:<scan id>" (new findings), "d:2026-12-28" (digest), "c:<hash>" (confirm). */
    dedupeKey: text("dedupe_key").notNull(),
    status: text("status", { enum: EMAIL_LOG_STATUSES }).notNull().default("sending"),
    /** SHA-256 (base64url) of the unsubscribe token in this email. Null for confirm emails. */
    unsubscribeTokenHash: text("unsubscribe_token_hash"),
    /** The email provider's message id. */
    providerId: text("provider_id"),
    /** Short reason code when status is "failed", e.g. "rejected". */
    error: text("error"),
    createdAt: createdAt(),
    sentAt: timestamp("sent_at", { withTimezone: true }),
  },
  (t) => [
    uniqueIndex("email_log_watch_dedupe_key").on(t.watchId, t.dedupeKey),
    uniqueIndex("email_log_unsubscribe_token_key").on(t.unsubscribeTokenHash),
    index("email_log_subscriber_created_idx").on(t.subscriberId, t.createdAt),
    // The site-wide cap on confirm emails counts recent rows of one kind (lib/alerts/subscribe.ts).
    index("email_log_kind_created_idx").on(t.kind, t.createdAt),
  ],
);

export type AlertSubscriber = typeof alertSubscribers.$inferSelect;
export type AlertWatch = typeof alertWatches.$inferSelect;
export type NewAlertWatch = typeof alertWatches.$inferInsert;
export type EmailLogRow = typeof emailLog.$inferSelect;
