// Test-only helpers for billing and reports tests. Owner: web-billing-reports. Not imported by app code.
import Stripe from "stripe";
import { vi } from "vitest";
import type { Db } from "@/lib/db";
import { purchases, subscriptions, users, type NewPurchase, type NewSubscription } from "@/lib/db/schema";
import { resetEnvCache } from "@/lib/env";
import type { StripeApi } from "./stripe";

export const WEBHOOK_SECRET = "whsec_test_breakdate_webhook_secret";

export const STRIPE_TEST_ENV: Record<string, string> = {
  STRIPE_SECRET_KEY: "sk_test_breakdate_fake_key",
  STRIPE_WEBHOOK_SECRET: WEBHOOK_SECRET,
  STRIPE_PRICE_CARE: "price_care",
  STRIPE_PRICE_AGENCY: "price_agency",
  STRIPE_PRICE_FIXNOW: "price_fixnow",
  STRIPE_PRICE_RESERVATION: "price_reservation",
  STRIPE_COUPON_FOUNDING: "breakdate-founding",
  NEXT_PUBLIC_SITE_URL: "http://localhost:3000",
};

export function setStripeEnv(overrides: Record<string, string | undefined> = {}): void {
  for (const [k, v] of Object.entries({ ...STRIPE_TEST_ENV, ...overrides })) {
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
  resetEnvCache();
}

export function clearStripeEnv(): void {
  for (const k of Object.keys(STRIPE_TEST_ENV)) delete process.env[k];
  resetEnvCache();
}

let githubId = 1000;

export async function makeUser(db: Db, login = "octocat", email: string | null = "octo@example.com") {
  const [user] = await db.insert(users).values({ githubId: githubId++, login, email }).returning();
  return user!;
}

export async function giveSubscription(db: Db, userId: string, values: Partial<NewSubscription> = {}) {
  const [row] = await db
    .insert(subscriptions)
    .values({
      userId,
      stripeSubscriptionId: `sub_${Math.random().toString(36).slice(2)}`,
      stripeCustomerId: "cus_test",
      plan: "care",
      status: "active",
      ...values,
    })
    .returning();
  return row!;
}

export async function giveFixNow(db: Db, userId: string, values: Partial<NewPurchase> = {}) {
  const paidAt = values.paidAt ?? new Date();
  const [row] = await db
    .insert(purchases)
    .values({
      userId,
      kind: "fixnow",
      status: "paid",
      stripeCheckoutSessionId: `cs_${Math.random().toString(36).slice(2)}`,
      paidAt,
      expiresAt: new Date(paidAt.getTime() + 30 * 86_400_000),
      ...values,
    })
    .returning();
  return row!;
}

export interface FakeStripe extends StripeApi {
  calls: { checkout: Stripe.Checkout.SessionCreateParams[]; portal: Stripe.BillingPortal.SessionCreateParams[] };
}

export interface FakeStripeOptions {
  couponValid?: boolean;
  /** Thrown by coupons.retrieve, e.g. a 404 or a network error. */
  couponError?: unknown;
  subscription?: Stripe.Subscription;
  failCheckout?: boolean;
  /** Returned by checkout.sessions.retrieve (with the asked id). Missing: a 404. */
  session?: Stripe.Checkout.Session;
}

/** A fake Stripe client that records calls and never touches the network. */
export function fakeStripe(opts: FakeStripeOptions = {}): FakeStripe {
  const calls: FakeStripe["calls"] = { checkout: [], portal: [] };
  return {
    calls,
    checkout: {
      sessions: {
        create: vi.fn(async (params: Stripe.Checkout.SessionCreateParams) => {
          if (opts.failCheckout) throw Object.assign(new Error("boom"), { type: "StripeAPIError", statusCode: 500 });
          calls.checkout.push(params);
          return { id: `cs_test_${calls.checkout.length}`, url: `https://checkout.stripe.com/c/pay/cs_test_${calls.checkout.length}` };
        }),
        retrieve: vi.fn(async (id: string) => {
          if (!opts.session) throw Object.assign(new Error("No such checkout.session"), { type: "StripeInvalidRequestError", statusCode: 404, code: "resource_missing" });
          return { ...opts.session, id };
        }),
      },
    },
    billingPortal: {
      sessions: {
        create: vi.fn(async (params: Stripe.BillingPortal.SessionCreateParams) => {
          calls.portal.push(params);
          return { url: "https://billing.stripe.com/p/session/test_1" };
        }),
      },
    },
    subscriptions: {
      retrieve: vi.fn(async (id: string) => {
        if (!opts.subscription) throw Object.assign(new Error("No such subscription"), { type: "StripeInvalidRequestError" });
        return { ...opts.subscription, id };
      }),
    },
    coupons: {
      retrieve: vi.fn(async (id: string) => {
        if (opts.couponError) throw opts.couponError;
        return { id, valid: opts.couponValid ?? true };
      }),
    },
  };
}

/** A Stripe Subscription object with only the fields the webhook reads. */
export function subscriptionObject(input: {
  id?: string;
  customer?: string;
  status?: Stripe.Subscription.Status;
  price?: string;
  periodEnd?: number;
  metadata?: Record<string, string>;
  cancelAtPeriodEnd?: boolean;
  cancelAt?: number | null;
  /** Unix seconds. */
  created?: number;
}): Stripe.Subscription {
  return {
    id: input.id ?? "sub_1",
    object: "subscription",
    created: input.created ?? 1_766_000_000,
    customer: input.customer ?? "cus_1",
    status: input.status ?? "active",
    metadata: input.metadata ?? {},
    cancel_at_period_end: input.cancelAtPeriodEnd ?? false,
    cancel_at: input.cancelAt ?? null,
    discounts: [],
    items: {
      object: "list",
      has_more: false,
      url: "/v1/subscription_items",
      data: [{ id: "si_1", object: "subscription_item", price: { id: input.price ?? "price_care" }, current_period_end: input.periodEnd ?? 1_800_000_000 }],
    },
  } as unknown as Stripe.Subscription;
}

let eventSeq = 0;

/** A Stripe event envelope. `created` is Unix seconds. */
export function stripeEvent(type: string, object: unknown, opts: { id?: string; created?: number } = {}): Record<string, unknown> {
  eventSeq += 1;
  return {
    id: opts.id ?? `evt_test_${eventSeq}`,
    object: "event",
    api_version: Stripe.API_VERSION,
    created: opts.created ?? 1_766_000_000 + eventSeq,
    livemode: false,
    pending_webhooks: 1,
    request: { id: null, idempotency_key: null },
    type,
    data: { object },
  };
}

/** A signed webhook request, as Stripe would send it. */
export function signedWebhookRequest(event: Record<string, unknown>, opts: { secret?: string; signature?: string } = {}): Request {
  const payload = JSON.stringify(event);
  const signature = opts.signature ?? Stripe.webhooks.generateTestHeaderString({ payload, secret: opts.secret ?? WEBHOOK_SECRET });
  return new Request("http://localhost:3000/api/stripe/webhook", {
    method: "POST",
    headers: { "content-type": "application/json", "stripe-signature": signature },
    body: payload,
  });
}
