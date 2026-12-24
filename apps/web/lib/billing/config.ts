// Which Stripe settings are present, and plain messages when they are not. Owner: web-billing-reports.
// Reads env only through lib/env.ts. Never returns or prints a secret value.
import "server-only";
import { EnvError, env, isProduction, type EnvKey } from "@/lib/env";
import { siteUrl } from "@/lib/site";

export type CheckoutPlan = "care" | "agency" | "fixnow";
export type BillingAction = CheckoutPlan | "reservation" | "portal" | "webhook";

const NEEDS: Record<BillingAction, EnvKey[]> = {
  care: ["STRIPE_SECRET_KEY", "STRIPE_PRICE_CARE"],
  agency: ["STRIPE_SECRET_KEY", "STRIPE_PRICE_AGENCY"],
  fixnow: ["STRIPE_SECRET_KEY", "STRIPE_PRICE_FIXNOW"],
  reservation: ["STRIPE_SECRET_KEY", "STRIPE_PRICE_RESERVATION"],
  portal: ["STRIPE_SECRET_KEY"],
  webhook: ["STRIPE_WEBHOOK_SECRET"],
};

/** Read one variable. Malformed values count as missing (lib/env.ts throws a named error for them). */
function read(key: EnvKey): string | undefined {
  try {
    const v = env()[key];
    return typeof v === "string" && v ? v : undefined;
  } catch (err) {
    if (err instanceof EnvError) return undefined;
    throw err;
  }
}

/** With a live Stripe key nothing is sold until buyers can see who they pay and how to reach them. */
const LIVE_SALE_NEEDS: EnvKey[] = ["SUPPORT_EMAIL", "LEGAL_ENTITY_NAME", "LEGAL_COUNTRY"];

/**
 * A public site never sells with a Stripe test key: anyone could get a paid plan with Stripe's
 * published test card. A production build on localhost may, so the whole flow can be tested.
 */
function testKeyOnPublicSite(): boolean {
  if (!isProduction() || !/^(sk|rk)_test_/.test(read("STRIPE_SECRET_KEY") ?? "")) return false;
  return !/^https?:\/\/(localhost|127\.0\.0\.1|\[::1\])(:|$)/i.test(siteUrl());
}

/** Names of the variables this action needs that are not set or not valid. Empty when ready. */
export function missingFor(action: BillingAction): EnvKey[] {
  const sells = action !== "portal" && action !== "webhook";
  if (sells && testKeyOnPublicSite()) return ["STRIPE_SECRET_KEY"];
  const live = /^(sk|rk)_live_/.test(read("STRIPE_SECRET_KEY") ?? "");
  return [...NEEDS[action], ...(sells && live ? LIVE_SALE_NEEDS : [])].filter((k) => read(k) === undefined);
}

/** False on a production site that cannot take this payment yet, so pages show a note and no button. */
export function onSale(action: CheckoutPlan | "reservation"): boolean {
  return !isProduction() || isConfigured(action);
}

export function isConfigured(action: BillingAction): boolean {
  return missingFor(action).length === 0;
}

/**
 * Message for a person when billing is not set up. In development it names the variables to set
 * (names, never values). In production it stays short.
 */
export function notConfiguredMessage(action: BillingAction): string {
  if (isProduction()) return "You cannot buy a plan here right now. Everything on the Free plan works.";
  const missing = missingFor(action);
  const list = missing.length ? missing.join(", ") : "the Stripe variables";
  return `Billing is not set up on this server. Set ${list} in apps/web/.env.local (see .env.example), then restart.`;
}

export interface StripePrices {
  care?: string;
  agency?: string;
  fixnow?: string;
  reservation?: string;
}

export function stripePrices(): StripePrices {
  return {
    care: read("STRIPE_PRICE_CARE"),
    agency: read("STRIPE_PRICE_AGENCY"),
    fixnow: read("STRIPE_PRICE_FIXNOW"),
    reservation: read("STRIPE_PRICE_RESERVATION"),
  };
}

export function priceIdFor(plan: CheckoutPlan | "reservation"): string | undefined {
  return stripePrices()[plan];
}

/** "care" or "agency" for a subscription price id, else null (unknown prices are ignored). */
export function planForPrice(priceId: string | null | undefined): "care" | "agency" | null {
  if (!priceId) return null;
  const p = stripePrices();
  if (p.care && priceId === p.care) return "care";
  if (p.agency && priceId === p.agency) return "agency";
  return null;
}

export function foundingCouponId(): string | undefined {
  return read("STRIPE_COUPON_FOUNDING");
}

export function stripeSecretKey(): string | undefined {
  return read("STRIPE_SECRET_KEY");
}

export function stripeWebhookSecret(): string | undefined {
  return read("STRIPE_WEBHOOK_SECRET");
}

export function supportEmail(): string | undefined {
  return read("SUPPORT_EMAIL");
}
