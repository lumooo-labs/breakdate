// The Stripe client, created on first use from STRIPE_SECRET_KEY. Owner: web-billing-reports.
//
// Code calls getStripe() and uses only the methods in StripeApi, so tests can install a fake
// with setStripeForTests(). Tests never reach the real Stripe API: under Vitest getStripe() throws
// unless a fake was installed.
import "server-only";
import Stripe from "stripe";
import { isTest } from "@/lib/env";
import { stripeSecretKey } from "./config";

/** The part of the Stripe SDK this app uses. The real client satisfies it. */
export interface StripeApi {
  checkout: {
    sessions: {
      create(params: Stripe.Checkout.SessionCreateParams): Promise<Pick<Stripe.Checkout.Session, "id" | "url">>;
      /** Used when the buyer comes back from Checkout, to show the plan before the webhook lands. */
      retrieve(id: string, params?: Stripe.Checkout.SessionRetrieveParams): Promise<Stripe.Checkout.Session>;
    };
  };
  billingPortal: {
    sessions: {
      create(params: Stripe.BillingPortal.SessionCreateParams): Promise<Pick<Stripe.BillingPortal.Session, "url">>;
    };
  };
  subscriptions: {
    retrieve(id: string): Promise<Stripe.Subscription>;
  };
  coupons: {
    retrieve(id: string): Promise<Pick<Stripe.Coupon, "id" | "valid">>;
  };
}

/** Short, safe description of a Stripe error for the server log. Never includes keys or card data. */
export function describeStripeError(err: unknown): string {
  if (err && typeof err === "object") {
    const e = err as { type?: unknown; code?: unknown; statusCode?: unknown };
    const parts = [e.type, e.code, e.statusCode].filter((p) => typeof p === "string" || typeof p === "number");
    if (parts.length) return parts.join(" ");
  }
  return "unknown error";
}

/** True when Stripe says the object does not exist (deleted coupon, unknown session id). */
export function isStripeMissing(err: unknown): boolean {
  const e = err as { statusCode?: unknown; code?: unknown } | null;
  return Boolean(e && typeof e === "object" && (e.statusCode === 404 || e.code === "resource_missing"));
}

export class BillingNotConfiguredError extends Error {
  constructor() {
    super("STRIPE_SECRET_KEY is not set.");
    this.name = "BillingNotConfiguredError";
  }
}

const store = globalThis as typeof globalThis & { __breakdateStripe?: { key: string; client: StripeApi }; __breakdateStripeTest?: StripeApi | null };

/** The Stripe client. Throws BillingNotConfiguredError when STRIPE_SECRET_KEY is missing. */
export function getStripe(): StripeApi {
  if (isTest()) {
    if (store.__breakdateStripeTest) return store.__breakdateStripeTest;
    throw new Error("getStripe() was called in a test without a fake. Call setStripeForTests() first.");
  }
  const key = stripeSecretKey();
  if (!key) throw new BillingNotConfiguredError();
  if (store.__breakdateStripe?.key !== key) {
    const client = new Stripe(key, {
      maxNetworkRetries: 2,
      timeout: 20_000,
      appInfo: { name: "Breakdate", url: "https://github.com/lumooo-labs/breakdate" },
    });
    store.__breakdateStripe = { key, client };
  }
  return store.__breakdateStripe.client;
}

/** Tests only: make getStripe() return this fake. Pass null to clear it. */
export function setStripeForTests(fake: StripeApi | null): void {
  if (!isTest()) throw new Error("setStripeForTests() is for tests only.");
  store.__breakdateStripeTest = fake;
}

/**
 * Verify a webhook signature on the raw body and return the event. Throws on a bad or old
 * signature. Uses the SDK's static helper, so no API key is needed.
 */
export function constructWebhookEvent(rawBody: string, signature: string, secret: string): Stripe.Event {
  return Stripe.webhooks.constructEvent(rawBody, signature, secret);
}

export type { Stripe };
