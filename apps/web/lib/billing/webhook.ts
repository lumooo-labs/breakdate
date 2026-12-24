// Stripe webhook: verify, record once, update subscriptions and purchases. Owner: web-billing-reports.
//
// - The signature is checked on the raw body with STRIPE_WEBHOOK_SECRET (stripe.webhooks.constructEvent).
// - Each event id is stored in stripe_events inside the same transaction as its changes, so a
//   repeated delivery changes nothing, and a failed one is retried by Stripe (we answer 500).
// - Events can arrive out of order. A subscription row remembers the `created` time of the newest
//   event applied to it and skips older ones.
// - Handled: checkout.session.completed, checkout.session.async_payment_succeeded,
//   customer.subscription.created|updated|deleted, invoice.payment_failed, charge.refunded.
//   Other types are recorded and ignored.
// - applyCheckoutSession runs the same checkout code when the buyer comes back from Checkout
//   (app/api/billing/return/handler.ts), so the plan shows at once. Both paths are idempotent.
import "server-only";
import { eq } from "drizzle-orm";
import type Stripe from "stripe";
import { bodyText, readBodyLimited } from "@/lib/auth/request";
import { getDb, type Db } from "@/lib/db";
import { customers, purchases, stripeEvents, subscriptions, users } from "@/lib/db/schema";
import { count } from "@/lib/metrics";
import { foundingCouponId, planForPrice, stripeSecretKey, stripeWebhookSecret } from "./config";
import { fixNowExpiry } from "./fixnow";
import { isActiveStatus } from "./limits";
import { parseRepoFullName } from "./repo";
import { constructWebhookEvent, describeStripeError, getStripe, type StripeApi } from "./stripe";

type Tx = Parameters<Parameters<Db["transaction"]>[0]>[0];

export interface WebhookDeps {
  /** Stripe client for fetching the subscription after checkout. Return null to skip the fetch. */
  stripe?: () => StripeApi | null;
}

/** Stripe events are small (well under 1 MB). Bigger bodies are refused before parsing. */
export const MAX_WEBHOOK_BYTES = 1_000_000;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const json = (body: unknown, status = 200) => Response.json(body, { status, headers: { "Cache-Control": "no-store" } });

/** POST /api/stripe/webhook */
export async function handleStripeWebhook(req: Request, deps: WebhookDeps = {}): Promise<Response> {
  const secret = stripeWebhookSecret();
  if (!secret) return json({ error: "not-configured", message: "STRIPE_WEBHOOK_SECRET is not set." }, 503);
  const signature = req.headers.get("stripe-signature");
  if (!signature) return json({ error: "missing-signature" }, 400);
  // Streams with a hard cap, so a chunked body with no Content-Length cannot be buffered whole.
  const body = await readBodyLimited(req, MAX_WEBHOOK_BYTES);
  if (!body.ok) return json({ error: body.error }, body.error === "too-large" ? 413 : 400);
  const raw = bodyText(body.bytes);

  let event: Stripe.Event;
  try {
    event = constructWebhookEvent(raw, signature, secret);
  } catch {
    return json({ error: "invalid-signature" }, 400);
  }

  try {
    const result = await processStripeEvent(event, deps);
    return json({ received: true, ...result });
  } catch (err) {
    console.warn(`[breakdate] stripe webhook ${event.type} failed:`, err instanceof Error ? err.message : describeStripeError(err));
    return json({ error: "processing-failed" }, 500);
  }
}

export interface ProcessResult {
  duplicate: boolean;
  /** What happened, for logs and tests. */
  outcome?: string;
}

function idOf(value: unknown): string | undefined {
  if (typeof value === "string" && value) return value;
  if (value && typeof value === "object" && typeof (value as { id?: unknown }).id === "string") return (value as { id: string }).id;
  return undefined;
}

function defaultStripe(): StripeApi | null {
  if (!stripeSecretKey()) return null;
  try {
    return getStripe();
  } catch {
    return null;
  }
}

/** Apply one verified event. Exported for tests and for replaying events by hand. */
export async function processStripeEvent(event: Stripe.Event, deps: WebhookDeps = {}): Promise<ProcessResult> {
  const db = getDb();
  const [seen] = await db.select({ id: stripeEvents.id }).from(stripeEvents).where(eq(stripeEvents.id, event.id)).limit(1);
  if (seen) return { duplicate: true };

  const eventAt = new Date(event.created * 1000);

  // Network calls happen before the transaction opens.
  let fetched: Stripe.Subscription | undefined;
  if (event.type === "checkout.session.completed" && event.data.object.mode === "subscription") {
    const subId = idOf(event.data.object.subscription);
    const stripe = (deps.stripe ?? defaultStripe)();
    if (subId && stripe) {
      try {
        fetched = await stripe.subscriptions.retrieve(subId);
      } catch (err) {
        // customer.subscription.created carries the same data; it will fill the row.
        console.warn("[breakdate] could not fetch subscription after checkout:", describeStripeError(err));
      }
    }
  }

  const metrics: string[] = [];
  const outcome = await db.transaction(async (tx) => {
    const inserted = await tx
      .insert(stripeEvents)
      .values({ id: event.id, type: event.type, stripeCreatedAt: eventAt })
      .onConflictDoNothing()
      .returning({ id: stripeEvents.id });
    if (inserted.length === 0) return null; // Another delivery of the same event got here first.

    switch (event.type) {
      case "checkout.session.completed":
      case "checkout.session.async_payment_succeeded":
        return checkoutCompleted(tx, event.data.object, eventAt, fetched, metrics, "webhook");
      case "customer.subscription.created":
      case "customer.subscription.updated":
      case "customer.subscription.deleted":
        return upsertSubscription(tx, event.data.object, eventAt);
      case "invoice.payment_failed":
        return paymentFailed(tx, event.data.object, eventAt, metrics);
      case "charge.refunded":
        return chargeRefunded(tx, event.data.object, eventAt);
      default:
        return "ignored";
    }
  });

  if (outcome === null) return { duplicate: true };
  for (const m of metrics) await count(m);
  return { duplicate: false, outcome };
}

async function resolveUserId(tx: Tx, candidate: unknown): Promise<string | undefined> {
  if (typeof candidate !== "string" || !UUID.test(candidate)) return undefined;
  const [row] = await tx.select({ id: users.id }).from(users).where(eq(users.id, candidate)).limit(1);
  return row?.id;
}

async function linkCustomer(tx: Tx, userId: string, stripeCustomerId: string): Promise<void> {
  // First customer wins: Checkout reuses it, so a second one should not appear.
  await tx.insert(customers).values({ userId, stripeCustomerId }).onConflictDoNothing();
}

/**
 * Apply a finished Checkout Session fetched from Stripe (expand: ["subscription"]) when the buyer
 * comes back to the site, so the plan shows at once instead of when the webhook lands. Same code as
 * the webhook. Idempotent: a purchase is keyed by its session id, and a subscription row takes the
 * subscription's own `created` time as its event time, so any later webhook event still wins.
 * Exported for app/api/billing/return/handler.ts and tests.
 */
export async function applyCheckoutSession(session: Stripe.Checkout.Session, now: Date = new Date()): Promise<string> {
  if (session.status !== "complete") return "not-complete";
  const expanded = session.subscription && typeof session.subscription === "object" ? session.subscription : undefined;
  if (session.mode === "subscription" && !expanded) return "subscription:not-expanded";
  const eventAt = expanded?.created ? new Date(expanded.created * 1000) : now;
  const metrics: string[] = [];
  const outcome = await getDb().transaction((tx) => checkoutCompleted(tx, session, eventAt, expanded, metrics, "return"));
  for (const m of metrics) await count(m);
  return outcome;
}

async function checkoutCompleted(
  tx: Tx,
  session: Stripe.Checkout.Session,
  eventAt: Date,
  fetched: Stripe.Subscription | undefined,
  metrics: string[],
  source: "webhook" | "return",
): Promise<string> {
  const userId = await resolveUserId(tx, session.client_reference_id ?? session.metadata?.user_id);
  const customerId = idOf(session.customer);
  if (userId && customerId) await linkCustomer(tx, userId, customerId);

  if (session.mode === "subscription") {
    // Counted once, by the webhook (one event id). The return path would count it twice.
    if (session.status === "complete" && source === "webhook") metrics.push("checkout_completed");
    if (fetched) return `subscription:${await upsertSubscription(tx, fetched, eventAt, userId)}`;
    return "subscription:waiting-for-subscription-event";
  }

  if (session.mode !== "payment") return "ignored-mode";
  // Delayed payment methods finish later with checkout.session.async_payment_succeeded.
  if (session.payment_status !== "paid") return "payment:not-paid-yet";

  const kind = session.metadata?.kind;
  if (kind !== "fixnow" && kind !== "reservation") return "payment:unknown-kind";
  const paidAt = eventAt;
  const rows = await tx
    .insert(purchases)
    .values({
      userId: userId ?? null,
      kind,
      status: "paid",
      stripeCheckoutSessionId: session.id,
      stripePaymentIntentId: idOf(session.payment_intent) ?? null,
      stripeCustomerId: customerId ?? null,
      amountTotal: session.amount_total ?? null,
      currency: session.currency ?? null,
      repoFullName: kind === "fixnow" ? parseRepoFullName(session.metadata?.repo) : null,
      expiresAt: kind === "fixnow" ? fixNowExpiry(paidAt) : null,
      paidAt,
    })
    .onConflictDoNothing()
    .returning({ id: purchases.id });
  if (rows.length === 0) return `${kind}:already-recorded`;
  metrics.push("checkout_completed");
  if (kind === "reservation") metrics.push("reservation_paid");
  return `${kind}:recorded`;
}

/** True when the subscription carries the founding coupon (metadata from our Checkout, or an expanded discount). */
export function hasFoundingMarker(sub: Stripe.Subscription): boolean {
  if (sub.metadata?.founding === "true") return true;
  const coupon = foundingCouponId();
  if (!coupon) return false;
  return (sub.discounts ?? []).some((d) => typeof d === "object" && d !== null && idOf(d.source?.coupon) === coupon);
}

async function upsertSubscription(tx: Tx, sub: Stripe.Subscription, eventAt: Date, userIdHint?: string): Promise<string> {
  const customerId = idOf(sub.customer);
  const item = sub.items?.data?.[0];
  const priceId = item?.price?.id ?? null;
  const metaPlan = sub.metadata?.plan;
  const plan = planForPrice(priceId) ?? (metaPlan === "care" || metaPlan === "agency" ? metaPlan : null);
  if (!plan || !customerId) return "ignored-unknown-price";

  const [existing] = await tx.select().from(subscriptions).where(eq(subscriptions.stripeSubscriptionId, sub.id)).limit(1);
  if (existing?.stripeEventAt && existing.stripeEventAt.getTime() > eventAt.getTime()) return "stale";

  let userId = userIdHint ?? (await resolveUserId(tx, sub.metadata?.user_id));
  if (!userId) {
    const [c] = await tx.select({ userId: customers.userId }).from(customers).where(eq(customers.stripeCustomerId, customerId)).limit(1);
    userId = c?.userId ?? existing?.userId;
  }
  if (!userId) return "ignored-no-user";

  const ok = sub.status === "active" || sub.status === "trialing";
  const founding = plan === "care" && hasFoundingMarker(sub);
  const values = {
    userId,
    stripeSubscriptionId: sub.id,
    stripeCustomerId: customerId,
    stripePriceId: priceId,
    plan,
    status: sub.status,
    currentPeriodEnd: item?.current_period_end ? new Date(item.current_period_end * 1000) : null,
    cancelAtPeriodEnd: Boolean(sub.cancel_at_period_end || sub.cancel_at),
    cancelAt: sub.cancel_at ? new Date(sub.cancel_at * 1000) : null,
    founding,
    // A seat is taken the first time the founding price is live, and never given back.
    foundingClaimedAt: existing?.foundingClaimedAt ?? (founding && isActiveStatus(sub.status) ? eventAt : null),
    lastPaymentFailedAt: ok ? null : (existing?.lastPaymentFailedAt ?? null),
    stripeEventAt: eventAt,
    updatedAt: new Date(),
  };
  await tx.insert(subscriptions).values(values).onConflictDoUpdate({ target: subscriptions.stripeSubscriptionId, set: values });
  await linkCustomer(tx, userId, customerId);
  return existing ? "updated" : "created";
}

async function paymentFailed(tx: Tx, invoice: Stripe.Invoice, eventAt: Date, metrics: string[]): Promise<string> {
  const legacy = (invoice as unknown as { subscription?: unknown }).subscription;
  const subId = idOf(invoice.parent?.subscription_details?.subscription) ?? idOf(legacy);
  if (!subId) return "ignored-no-subscription";
  const rows = await tx
    .update(subscriptions)
    .set({ lastPaymentFailedAt: eventAt, updatedAt: new Date() })
    .where(eq(subscriptions.stripeSubscriptionId, subId))
    .returning({ id: subscriptions.id });
  metrics.push("payment_failed");
  return rows.length ? "marked" : "unknown-subscription";
}

async function chargeRefunded(tx: Tx, charge: Stripe.Charge, eventAt: Date): Promise<string> {
  const pi = idOf(charge.payment_intent);
  if (!pi || !charge.refunded) return "ignored-partial-or-unknown";
  const rows = await tx
    .update(purchases)
    .set({ status: "refunded", refundedAt: eventAt })
    .where(eq(purchases.stripePaymentIntentId, pi))
    .returning({ id: purchases.id });
  return rows.length ? "refunded" : "unknown-payment";
}
