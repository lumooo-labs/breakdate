// Owner: web-billing-reports. Tables for: Stripe customers, subscriptions, one-off purchases
// (Fix-now passes and licence-key reservations), processed Stripe events, client report settings
// and private report links.
//
// Re-exported from ./index.ts, so tables defined here are part of the full schema that
// test/helpers/db.ts applies to every test database and that drizzle-kit generates migrations from.
// Rules: relative imports only (no "@/"), reference core tables from "./core", snake_case SQL names.
// Do not commit files under apps/web/drizzle/: migrations are generated once after the areas merge.
//
// Privacy: no card data, no emails and no raw report tokens are stored here. Stripe keeps the
// payment details; report links keep only a SHA-256 hash of the token.
import { boolean, index, integer, pgTable, text, timestamp, uniqueIndex, uuid } from "drizzle-orm/pg-core";
import { clients, users } from "./core";

const createdAt = () => timestamp("created_at", { withTimezone: true }).notNull().defaultNow();
const updatedAt = () => timestamp("updated_at", { withTimezone: true }).notNull().defaultNow();

export const SUBSCRIPTION_PLANS = ["care", "agency"] as const;
export type SubscriptionPlan = (typeof SUBSCRIPTION_PLANS)[number];

export const PURCHASE_KINDS = ["fixnow", "reservation"] as const;
export type PurchaseKind = (typeof PURCHASE_KINDS)[number];

export const PURCHASE_STATUSES = ["paid", "refunded"] as const;
export type PurchaseStatus = (typeof PURCHASE_STATUSES)[number];

/** The Stripe customer for a user. One per user; created by Checkout. */
export const customers = pgTable(
  "customers",
  {
    userId: uuid("user_id")
      .primaryKey()
      .references(() => users.id, { onDelete: "cascade" }),
    stripeCustomerId: text("stripe_customer_id").notNull(),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex("customers_stripe_customer_id_key").on(t.stripeCustomerId)],
);

/**
 * A Care or Agency subscription, mirrored from Stripe webhooks. status is Stripe's own value
 * (active, trialing, past_due, canceled, unpaid, incomplete, incomplete_expired, paused).
 */
export const subscriptions = pgTable(
  "subscriptions",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    stripeSubscriptionId: text("stripe_subscription_id").notNull(),
    stripeCustomerId: text("stripe_customer_id").notNull(),
    stripePriceId: text("stripe_price_id"),
    plan: text("plan", { enum: SUBSCRIPTION_PLANS }).notNull(),
    status: text("status").notNull(),
    currentPeriodEnd: timestamp("current_period_end", { withTimezone: true }),
    /** True when the customer cancelled and the plan ends at cancelAt (or the period end). */
    cancelAtPeriodEnd: boolean("cancel_at_period_end").notNull().default(false),
    cancelAt: timestamp("cancel_at", { withTimezone: true }),
    /** On the founding price right now ($19/month for life on Care). */
    founding: boolean("founding").notNull().default(false),
    /**
     * First time this subscription was live on the founding price. Never cleared, so a founding
     * customer who cancels or moves to Agency still holds one of the 50 seats ("first 50").
     */
    foundingClaimedAt: timestamp("founding_claimed_at", { withTimezone: true }),
    /** Set by invoice.payment_failed, cleared when a later event shows the plan active again. */
    lastPaymentFailedAt: timestamp("last_payment_failed_at", { withTimezone: true }),
    /** `created` time of the newest Stripe event applied, so older events that arrive late are skipped. */
    stripeEventAt: timestamp("stripe_event_at", { withTimezone: true }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    uniqueIndex("subscriptions_stripe_subscription_id_key").on(t.stripeSubscriptionId),
    index("subscriptions_user_idx").on(t.userId),
    index("subscriptions_founding_idx").on(t.founding, t.status),
    index("subscriptions_founding_claimed_idx").on(t.foundingClaimedAt),
  ],
);

/**
 * One-off payments. fixnow: one private repo for 30 days (repoFullName may be picked after paying,
 * and changed until the pass is first used; see lockedAt). reservation: the $5 refundable
 * licence-key reservation (no sign-in, so userId is often null).
 */
export const purchases = pgTable(
  "purchases",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    /** Kept as null if the user is deleted, so the payment record stays. */
    userId: uuid("user_id").references(() => users.id, { onDelete: "set null" }),
    kind: text("kind", { enum: PURCHASE_KINDS }).notNull(),
    status: text("status", { enum: PURCHASE_STATUSES }).notNull().default("paid"),
    stripeCheckoutSessionId: text("stripe_checkout_session_id").notNull(),
    stripePaymentIntentId: text("stripe_payment_intent_id"),
    stripeCustomerId: text("stripe_customer_id"),
    /** Smallest currency unit, as Stripe reports it (500 = $5.00). */
    amountTotal: integer("amount_total"),
    currency: text("currency"),
    /** Fix-now only: "owner/name" of the private repo the pass covers. */
    repoFullName: text("repo_full_name"),
    /** Fix-now only: the pass ends at this time. */
    expiresAt: timestamp("expires_at", { withTimezone: true }),
    /**
     * Fix-now only: first time the pass was used (its repo added to the dashboard, scanned or
     * fixed). From then on the pass stays with repoFullName, even if the project is removed.
     */
    lockedAt: timestamp("locked_at", { withTimezone: true }),
    paidAt: timestamp("paid_at", { withTimezone: true }).notNull(),
    refundedAt: timestamp("refunded_at", { withTimezone: true }),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex("purchases_checkout_session_key").on(t.stripeCheckoutSessionId),
    index("purchases_user_kind_idx").on(t.userId, t.kind),
    index("purchases_payment_intent_idx").on(t.stripePaymentIntentId),
  ],
);

/** Stripe event ids already handled. Makes the webhook idempotent. */
export const stripeEvents = pgTable("stripe_events", {
  id: text("id").primaryKey(),
  type: text("type").notNull(),
  stripeCreatedAt: timestamp("stripe_created_at", { withTimezone: true }),
  processedAt: timestamp("processed_at", { withTimezone: true }).notNull().defaultNow(),
});

/**
 * How a user's client reports look. agencyName shows on Care and Agency reports. logoUrl and
 * accentColor are white-label fields: saved and shown only on the Agency plan.
 */
export const reportSettings = pgTable("report_settings", {
  userId: uuid("user_id")
    .primaryKey()
    .references(() => users.id, { onDelete: "cascade" }),
  agencyName: text("agency_name"),
  /** https URL only. Shown with <img>, never fetched by the server. */
  logoUrl: text("logo_url"),
  /** "#rrggbb" */
  accentColor: text("accent_color"),
  updatedAt: updatedAt(),
});

/**
 * A private, revocable link to a client report. Only a SHA-256 hash of the token is stored.
 * clientId null means "all projects". Deleting the client deletes its links (cascade), so a link
 * can never widen to all projects by accident.
 */
export const reportLinks = pgTable(
  "report_links",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    clientId: uuid("client_id").references(() => clients.id, { onDelete: "cascade" }),
    /** base64url SHA-256 of the token. */
    tokenHash: text("token_hash").notNull(),
    createdAt: createdAt(),
    revokedAt: timestamp("revoked_at", { withTimezone: true }),
  },
  (t) => [uniqueIndex("report_links_token_hash_key").on(t.tokenHash), index("report_links_user_idx").on(t.userId)],
);

export type Customer = typeof customers.$inferSelect;
export type Subscription = typeof subscriptions.$inferSelect;
export type NewSubscription = typeof subscriptions.$inferInsert;
export type Purchase = typeof purchases.$inferSelect;
export type NewPurchase = typeof purchases.$inferInsert;
export type ReportSettings = typeof reportSettings.$inferSelect;
export type ReportLink = typeof reportLinks.$inferSelect;
