// Stripe Checkout and Customer Portal sessions. Owner: web-billing-reports.
// The route files in app/api/billing/* call these handlers; dependencies are injectable for tests.
import "server-only";
import { eq } from "drizzle-orm";
import type Stripe from "stripe";
import { getCurrentUser, isSameOriginRequest, signInPath } from "@/lib/auth";
import { getDb } from "@/lib/db";
import { customers, type User } from "@/lib/db/schema";
import { count } from "@/lib/metrics";
import { clientIp, rateLimit } from "@/lib/rate-limit";
import { absoluteUrl, localPath, RESERVATION } from "@/lib/site";
import { foundingCouponId, isConfigured, priceIdFor, type CheckoutPlan } from "./config";
import { FULL_PRICE_FIELD } from "./fields";
import { foundingSeatsLeft } from "./founding";
import { fail, goTo, readBody, type BodyKind } from "./http";
import { getEntitlements } from "./limits";
import { parseRepoFullName } from "./repo";
import { describeStripeError, getStripe, isStripeMissing, type StripeApi } from "./stripe";

export { describeStripeError };

export interface BillingDeps {
  getUser?: () => Promise<User | null>;
  stripe?: () => StripeApi;
}

const BILLING_PAGE = "/app/billing";
const RESERVE_PAGE = "/licence-keys";
const PLANS: readonly CheckoutPlan[] = ["care", "agency", "fixnow"];

export { FULL_PRICE_FIELD };

/** Stripe replaces {CHECKOUT_SESSION_ID} itself. app/api/billing/return/handler.ts applies the session. */
export const CHECKOUT_RETURN_PATH = "/api/billing/return?session_id={CHECKOUT_SESSION_ID}";

/** "care", "agency" or "fixnow" from an untrusted value, else undefined. */
export function checkoutPlanOf(value: unknown): CheckoutPlan | undefined {
  return PLANS.find((p) => p === value);
}

function kindOf(req: Request): BodyKind {
  return (req.headers.get("content-type") ?? "").toLowerCase().includes("application/json") ? "json" : "form";
}

/** The user's Stripe customer id from the customers table, if Checkout has made one. */
export async function getStripeCustomerId(userId: string): Promise<string | undefined> {
  const [row] = await getDb().select().from(customers).where(eq(customers.userId, userId)).limit(1);
  return row?.stripeCustomerId;
}

export type FoundingOffer = { kind: "none" } | { kind: "ok"; coupon: string } | { kind: "gone" } | { kind: "error" };

/**
 * Can Care checkout apply the founding price?
 * - none: no coupon set up, or no seats left by our count. Pages show $29 then, so nothing was promised.
 * - ok: apply this coupon.
 * - gone: our count shows a seat (so pages show $19), but Stripe refuses the coupon (used up or deleted).
 * - error: Stripe could not be asked. Checkout stops rather than risk charging $29 after showing $19.
 */
export async function foundingOffer(stripe: StripeApi): Promise<FoundingOffer> {
  const coupon = foundingCouponId();
  if (!coupon) return { kind: "none" };
  if ((await foundingSeatsLeft()) <= 0) return { kind: "none" };
  try {
    const c = await stripe.coupons.retrieve(coupon);
    return c.valid ? { kind: "ok", coupon: c.id } : { kind: "gone" };
  } catch (err) {
    if (isStripeMissing(err)) return { kind: "gone" };
    console.warn("[breakdate] founding coupon check failed:", describeStripeError(err));
    return { kind: "error" };
  }
}

/**
 * POST /api/billing/checkout  plan=care|agency|fixnow [repo=owner/name] [full_price=1]. Signed in.
 * A signed-out form post goes to sign-in and comes back to /app/billing?plan=<plan>, which offers
 * one "Continue to checkout" button for that plan.
 */
export async function handleCheckout(req: Request, deps: BillingDeps = {}): Promise<Response> {
  const kind = kindOf(req);
  if (!isSameOriginRequest(req)) return fail(req, kind, { status: 403, code: "forbidden", back: BILLING_PAGE });

  const { data } = await readBody(req);
  const plan = checkoutPlanOf(data.plan);

  const user = await (deps.getUser ?? getCurrentUser)();
  if (!user) {
    if (kind === "json") return fail(req, kind, { status: 401, code: "unauthorized", back: BILLING_PAGE });
    const back = plan ? `${BILLING_PAGE}?plan=${plan}` : BILLING_PAGE;
    return new Response(null, { status: 303, headers: { Location: localPath(signInPath(back)), "Cache-Control": "no-store" } });
  }

  if (!plan) return fail(req, kind, { status: 400, code: "bad-plan", back: BILLING_PAGE });
  if (!isConfigured(plan)) return fail(req, kind, { status: 503, code: "not-configured", back: BILLING_PAGE, action: plan });

  const rl = await rateLimit({ bucket: "billing-checkout", ip: clientIp(req.headers), limit: 20, windowSeconds: 3600 });
  if (!rl.ok) return fail(req, kind, { status: 429, code: "rate-limited", back: BILLING_PAGE, action: plan });

  const ent = await getEntitlements(user.id);
  if (plan !== "fixnow" && ent.subscription) {
    return fail(req, kind, { status: 409, code: "already-subscribed", back: BILLING_PAGE, action: plan });
  }
  if (plan === "fixnow" && ent.privateRepos) {
    return fail(req, kind, { status: 409, code: "plan-covers-private", back: BILLING_PAGE, action: plan });
  }

  let repo: string | undefined;
  if (plan === "fixnow" && data.repo?.trim()) {
    const parsed = parseRepoFullName(data.repo);
    if (!parsed) return fail(req, kind, { status: 400, code: "bad-repo", back: BILLING_PAGE, action: plan });
    repo = parsed;
  }

  const stripe = (deps.stripe ?? getStripe)();
  const customer = ent.subscription?.stripeCustomerId ?? (await getStripeCustomerId(user.id));
  const who: Partial<Stripe.Checkout.SessionCreateParams> = customer
    ? { customer }
    : user.email
      ? { customer_email: user.email }
      : {};
  const price = priceIdFor(plan)!;
  const successUrl = absoluteUrl(CHECKOUT_RETURN_PATH);
  const cancelUrl = absoluteUrl(`${BILLING_PAGE}?checkout=cancelled`);
  // Business buyers can add a VAT or other tax ID, so their invoices are correct. Stripe needs
  // permission to save the business name (and address) on a customer it already knows.
  const tax: Partial<Stripe.Checkout.SessionCreateParams> = {
    tax_id_collection: { enabled: true },
    ...USD_ONLY,
    ...(customer ? { customer_update: { name: "auto", address: "auto" } } : {}),
  };

  let params: Stripe.Checkout.SessionCreateParams;
  if (plan === "fixnow") {
    params = {
      mode: "payment",
      line_items: [{ price, quantity: 1 }],
      client_reference_id: user.id,
      ...who,
      ...(customer ? {} : { customer_creation: "always" as const }),
      ...tax,
      metadata: { user_id: user.id, kind: "fixnow", ...(repo ? { repo } : {}) },
      payment_intent_data: { metadata: { user_id: user.id, kind: "fixnow" } },
      success_url: successUrl,
      cancel_url: cancelUrl,
    };
  } else {
    let coupon: string | undefined;
    if (plan === "care") {
      const offer = await foundingOffer(stripe);
      if (offer.kind === "error") return fail(req, kind, { status: 502, code: "stripe-error", back: BILLING_PAGE, action: plan });
      if (offer.kind === "gone" && data[FULL_PRICE_FIELD] !== "1") {
        return fail(req, kind, { status: 409, code: "founding-gone", back: BILLING_PAGE, action: plan });
      }
      if (offer.kind === "ok") coupon = offer.coupon;
    }
    params = {
      mode: "subscription",
      line_items: [{ price, quantity: 1 }],
      client_reference_id: user.id,
      ...who,
      ...tax,
      ...(coupon ? { discounts: [{ coupon }] } : {}),
      metadata: { user_id: user.id, kind: "subscription", plan },
      subscription_data: { metadata: { user_id: user.id, plan, founding: coupon ? "true" : "false" } },
      success_url: successUrl,
      cancel_url: cancelUrl,
    };
  }

  let url: string | null = null;
  try {
    url = (await stripe.checkout.sessions.create(params)).url;
  } catch (err) {
    console.warn("[breakdate] checkout session failed:", describeStripeError(err));
  }
  if (!url) return fail(req, kind, { status: 502, code: "stripe-error", back: BILLING_PAGE, action: plan });
  await count("checkout_started");
  return goTo(kind, url);
}

/**
 * Charge the US dollar price the site shows. Without this, Stripe converts it to the buyer's
 * currency with its own fee on top, and a monthly price then moves with the exchange rate.
 */
const USD_ONLY = { adaptive_pricing: { enabled: false } } as const;

/** POST /api/billing/reserve  The $5 refundable licence-key reservation. No sign-in; Checkout asks for the email. */
export async function handleReserve(req: Request, deps: BillingDeps = {}): Promise<Response> {
  const kind = kindOf(req);
  if (!isSameOriginRequest(req)) return fail(req, kind, { status: 403, code: "forbidden", back: RESERVE_PAGE });
  if (!isConfigured("reservation")) return fail(req, kind, { status: 503, code: "not-configured", back: RESERVE_PAGE, action: "reservation" });

  const rl = await rateLimit({ bucket: "billing-reserve", ip: clientIp(req.headers), limit: 10, windowSeconds: 3600 });
  if (!rl.ok) return fail(req, kind, { status: 429, code: "rate-limited", back: RESERVE_PAGE });

  let user: User | null = null;
  try {
    user = await (deps.getUser ?? getCurrentUser)();
  } catch {
    user = null; // Signing in is optional here.
  }

  const stripe = (deps.stripe ?? getStripe)();
  const amount = `$${RESERVATION.priceUsd}`;
  const params: Stripe.Checkout.SessionCreateParams = {
    mode: "payment",
    line_items: [{ price: priceIdFor("reservation")!, quantity: 1 }],
    ...(user ? { client_reference_id: user.id } : {}),
    ...USD_ONLY,
    metadata: { kind: "reservation", ...(user ? { user_id: user.id } : {}) },
    payment_intent_data: { metadata: { kind: "reservation" } },
    custom_text: {
      submit: {
        message: `This ${amount} reserves a Breakdate licence key. It is refundable: ask any time and we send it back. If we do not build licence keys, we refund everyone.`,
      },
    },
    success_url: absoluteUrl(`${RESERVE_PAGE}?reserved=1`),
    cancel_url: absoluteUrl(`${RESERVE_PAGE}?cancelled=1`),
  };

  let url: string | null = null;
  try {
    url = (await stripe.checkout.sessions.create(params)).url;
  } catch (err) {
    console.warn("[breakdate] reservation checkout failed:", describeStripeError(err));
  }
  if (!url) return fail(req, kind, { status: 502, code: "stripe-error", back: RESERVE_PAGE });
  await count("checkout_started");
  return goTo(kind, url);
}

/** POST /api/billing/portal  Stripe Customer Portal: cancel, change card, invoices, switch plan. */
export async function handlePortal(req: Request, deps: BillingDeps = {}): Promise<Response> {
  const kind = kindOf(req);
  if (!isSameOriginRequest(req)) return fail(req, kind, { status: 403, code: "forbidden", back: BILLING_PAGE });

  const user = await (deps.getUser ?? getCurrentUser)();
  if (!user) {
    if (kind === "json") return fail(req, kind, { status: 401, code: "unauthorized", back: BILLING_PAGE });
    return new Response(null, { status: 303, headers: { Location: localPath(signInPath(BILLING_PAGE)), "Cache-Control": "no-store" } });
  }
  if (!isConfigured("portal")) return fail(req, kind, { status: 503, code: "not-configured", back: BILLING_PAGE, action: "portal" });

  const ent = await getEntitlements(user.id);
  const customer = ent.subscription?.stripeCustomerId ?? (await getStripeCustomerId(user.id));
  if (!customer) return fail(req, kind, { status: 400, code: "no-customer", back: BILLING_PAGE });

  let url: string | null = null;
  try {
    url = (await (deps.stripe ?? getStripe)().billingPortal.sessions.create({ customer, return_url: absoluteUrl(BILLING_PAGE) })).url;
  } catch (err) {
    console.warn("[breakdate] billing portal session failed:", describeStripeError(err));
  }
  if (!url) return fail(req, kind, { status: 502, code: "stripe-error", back: BILLING_PAGE, action: "portal" });
  return goTo(kind, url);
}
