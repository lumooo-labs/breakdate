// Checkout, reservation and portal handlers with a fake Stripe client and a real test database.
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { POST as checkoutRoute } from "@/app/api/billing/checkout/route";
import { customers, metricsDaily, type User } from "@/lib/db/schema";
import { useTestDb } from "@/test/helpers/db";
import { handleCheckout, handlePortal, handleReserve } from "./checkout";
import { billingErrorMessage } from "./messages";
import { setStripeForTests } from "./stripe";
import { clearStripeEnv, fakeStripe, giveSubscription, makeUser, setStripeEnv } from "./test-helpers";

const t = useTestDb();

beforeEach(() => setStripeEnv());
afterEach(() => {
  clearStripeEnv();
  setStripeForTests(null);
});

function formPost(path: string, fields: Record<string, string>, headers: Record<string, string> = {}) {
  return new Request(`http://localhost:3000${path}`, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded", "sec-fetch-site": "same-origin", ...headers },
    body: new URLSearchParams(fields).toString(),
  });
}

function jsonPost(path: string, body: unknown) {
  return new Request(`http://localhost:3000${path}`, {
    method: "POST",
    headers: { "content-type": "application/json", origin: "http://localhost:3000" },
    body: JSON.stringify(body),
  });
}

const as = (user: User | null) => ({ getUser: async () => user });

describe("POST /api/billing/checkout", () => {
  it("care: subscription mode, founding coupon while seats are left, user id as client_reference_id", async () => {
    const user = await makeUser(t.db);
    const stripe = fakeStripe();
    const res = await handleCheckout(formPost("/api/billing/checkout", { plan: "care" }), { ...as(user), stripe: () => stripe });
    expect(res.status).toBe(303);
    expect(res.headers.get("location")).toBe("https://checkout.stripe.com/c/pay/cs_test_1");
    const params = stripe.calls.checkout[0]!;
    expect(params).toMatchObject({
      mode: "subscription",
      line_items: [{ price: "price_care", quantity: 1 }],
      client_reference_id: user.id,
      customer_email: "octo@example.com",
      discounts: [{ coupon: "breakdate-founding" }],
      subscription_data: { metadata: { user_id: user.id, plan: "care", founding: "true" } },
      success_url: "http://localhost:3000/api/billing/return?session_id={CHECKOUT_SESSION_ID}",
      cancel_url: "http://localhost:3000/app/billing?checkout=cancelled",
      tax_id_collection: { enabled: true },
      adaptive_pricing: { enabled: false },
    });
    // A new customer: Stripe creates it, so there is nothing to update yet.
    expect(params.customer_update).toBeUndefined();
    const counted = await t.db.select().from(metricsDaily);
    expect(counted.map((m) => [m.event, m.count])).toEqual([["checkout_started", 1]]);
  });

  it("care: no coupon when every founding seat is taken", async () => {
    for (let i = 0; i < 50; i++) {
      const u = await makeUser(t.db, `founder${i}`);
      await giveSubscription(t.db, u.id, { founding: true });
    }
    const user = await makeUser(t.db);
    const stripe = fakeStripe();
    await handleCheckout(formPost("/api/billing/checkout", { plan: "care" }), { ...as(user), stripe: () => stripe });
    expect(stripe.calls.checkout[0]!.discounts).toBeUndefined();
    expect(stripe.calls.checkout[0]!.subscription_data?.metadata).toMatchObject({ founding: "false" });
    expect(stripe.coupons.retrieve).not.toHaveBeenCalled();
  });

  it("care: stops and says so when the page showed $19 but Stripe refuses the coupon, then goes on at $29 (CH-12)", async () => {
    const user = await makeUser(t.db);
    const stripe = fakeStripe({ couponValid: false });
    const stopped = await handleCheckout(formPost("/api/billing/checkout", { plan: "care" }), { ...as(user), stripe: () => stripe });
    expect(stopped.status).toBe(303);
    expect(stopped.headers.get("location")).toBe("/app/billing?error=founding-gone&plan=care");
    expect(stripe.calls.checkout).toHaveLength(0);
    expect(billingErrorMessage("founding-gone")).toBe("The founding seats are gone. Care is $29 a month. Nothing was charged.");

    const json = await handleCheckout(jsonPost("/api/billing/checkout", { plan: "care" }), { ...as(user), stripe: () => stripe });
    expect(json.status).toBe(409);
    expect((await json.json()).error).toBe("founding-gone");

    const goOn = await handleCheckout(formPost("/api/billing/checkout", { plan: "care", full_price: "1" }), { ...as(user), stripe: () => stripe });
    expect(goOn.headers.get("location")).toBe("https://checkout.stripe.com/c/pay/cs_test_1");
    expect(stripe.calls.checkout[0]!.discounts).toBeUndefined();
    expect(stripe.calls.checkout[0]!.subscription_data?.metadata).toMatchObject({ founding: "false" });
  });

  it("care: a deleted coupon counts as gone; a Stripe outage stops checkout instead of charging $29", async () => {
    const user = await makeUser(t.db);
    const missing = fakeStripe({ couponError: Object.assign(new Error("No such coupon"), { statusCode: 404, code: "resource_missing" }) });
    const gone = await handleCheckout(formPost("/api/billing/checkout", { plan: "care" }), { ...as(user), stripe: () => missing });
    expect(gone.headers.get("location")).toContain("error=founding-gone");
    const down = fakeStripe({ couponError: Object.assign(new Error("timeout"), { type: "StripeConnectionError" }) });
    const failed = await handleCheckout(formPost("/api/billing/checkout", { plan: "care" }), { ...as(user), stripe: () => down });
    expect(failed.headers.get("location")).toBe("/app/billing?error=stripe-error&plan=care");
    expect(down.calls.checkout).toHaveLength(0);
  });

  it("care: no founding check at all when the coupon is not set up", async () => {
    setStripeEnv({ STRIPE_COUPON_FOUNDING: undefined });
    const user = await makeUser(t.db);
    const stripe = fakeStripe({ couponValid: false });
    await handleCheckout(formPost("/api/billing/checkout", { plan: "care" }), { ...as(user), stripe: () => stripe });
    expect(stripe.coupons.retrieve).not.toHaveBeenCalled();
    expect(stripe.calls.checkout[0]!.discounts).toBeUndefined();
  });

  it("agency: no founding coupon, and reuses a known Stripe customer", async () => {
    const user = await makeUser(t.db);
    await t.db.insert(customers).values({ userId: user.id, stripeCustomerId: "cus_known" });
    const stripe = fakeStripe();
    const res = await handleCheckout(jsonPost("/api/billing/checkout", { plan: "agency" }), { ...as(user), stripe: () => stripe });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ url: "https://checkout.stripe.com/c/pay/cs_test_1" });
    const params = stripe.calls.checkout[0]!;
    expect(params).toMatchObject({ mode: "subscription", line_items: [{ price: "price_agency", quantity: 1 }], customer: "cus_known" });
    expect(params.customer_email).toBeUndefined();
    expect(params.discounts).toBeUndefined();
    // Tax IDs on a known customer need Stripe's permission to save the business name.
    expect(params).toMatchObject({ tax_id_collection: { enabled: true }, customer_update: { name: "auto", address: "auto" } });
  });

  it("fixnow: payment mode with the repo in metadata, or no repo to attach later", async () => {
    const user = await makeUser(t.db, "fixer", null);
    const stripe = fakeStripe();
    await handleCheckout(formPost("/api/billing/checkout", { plan: "fixnow", repo: "https://github.com/acme/shop" }), { ...as(user), stripe: () => stripe });
    expect(stripe.calls.checkout[0]).toMatchObject({
      mode: "payment",
      line_items: [{ price: "price_fixnow", quantity: 1 }],
      client_reference_id: user.id,
      customer_creation: "always",
      tax_id_collection: { enabled: true },
      adaptive_pricing: { enabled: false },
      metadata: { user_id: user.id, kind: "fixnow", repo: "acme/shop" },
      success_url: "http://localhost:3000/api/billing/return?session_id={CHECKOUT_SESSION_ID}",
    });
    await handleCheckout(formPost("/api/billing/checkout", { plan: "fixnow", repo: "" }), { ...as(user), stripe: () => stripe });
    expect(stripe.calls.checkout[1]!.metadata).toEqual({ user_id: user.id, kind: "fixnow" });
  });

  it("fixnow: a bad repo name comes back as an inline error", async () => {
    const user = await makeUser(t.db);
    const res = await handleCheckout(formPost("/api/billing/checkout", { plan: "fixnow", repo: "not a repo" }), { ...as(user), stripe: () => fakeStripe() });
    expect(res.status).toBe(303);
    expect(res.headers.get("location")).toBe("/app/billing?error=bad-repo&plan=fixnow");
  });

  it("refuses a second subscription and a Fix-now pass on a plan that covers private repos", async () => {
    const user = await makeUser(t.db);
    await giveSubscription(t.db, user.id, { plan: "care" });
    const stripe = fakeStripe();
    const again = await handleCheckout(jsonPost("/api/billing/checkout", { plan: "agency" }), { ...as(user), stripe: () => stripe });
    expect(again.status).toBe(409);
    expect((await again.json()).error).toBe("already-subscribed");
    const fix = await handleCheckout(jsonPost("/api/billing/checkout", { plan: "fixnow" }), { ...as(user), stripe: () => stripe });
    expect((await fix.json()).error).toBe("plan-covers-private");
    expect(stripe.calls.checkout).toHaveLength(0);
  });

  it("rejects unknown plans, cross-site posts and signed-out users", async () => {
    const user = await makeUser(t.db);
    const bad = await handleCheckout(jsonPost("/api/billing/checkout", { plan: "enterprise" }), as(user));
    expect(bad.status).toBe(400);
    const cross = await handleCheckout(formPost("/api/billing/checkout", { plan: "care" }, { "sec-fetch-site": "cross-site" }), as(user));
    expect(cross.status).toBe(303);
    expect(cross.headers.get("location")).toContain("error=forbidden");
    // The plan picked on /pricing comes back after sign-in (BIZ-14).
    const out = await handleCheckout(formPost("/api/billing/checkout", { plan: "agency" }), as(null));
    expect(out.headers.get("location")).toBe("/signin?returnTo=%2Fapp%2Fbilling%3Fplan%3Dagency");
    const outBad = await handleCheckout(formPost("/api/billing/checkout", { plan: "enterprise" }), as(null));
    expect(outBad.headers.get("location")).toBe("/signin?returnTo=%2Fapp%2Fbilling");
    const outJson = await handleCheckout(jsonPost("/api/billing/checkout", { plan: "care" }), as(null));
    expect(outJson.status).toBe(401);
  });

  it("says clearly which variables are missing when Stripe is not set up", async () => {
    setStripeEnv({ STRIPE_SECRET_KEY: undefined, STRIPE_PRICE_CARE: undefined });
    const user = await makeUser(t.db);
    const res = await handleCheckout(jsonPost("/api/billing/checkout", { plan: "care" }), as(user));
    expect(res.status).toBe(503);
    const body = await res.json();
    expect(body.error).toBe("not-configured");
    expect(body.message).toContain("STRIPE_SECRET_KEY, STRIPE_PRICE_CARE");
    expect(body.message).not.toMatch(/sk_|whsec_/);
    expect(billingErrorMessage("not-configured", "care")).toContain("STRIPE_PRICE_CARE");
  });

  it("treats a malformed key as missing and never echoes it", async () => {
    setStripeEnv({ STRIPE_SECRET_KEY: "pk_live_wrong_kind_of_key" });
    const user = await makeUser(t.db);
    const body = await (await handleCheckout(jsonPost("/api/billing/checkout", { plan: "care" }), as(user))).json();
    expect(body.error).toBe("not-configured");
    expect(JSON.stringify(body)).not.toContain("pk_live_wrong_kind_of_key");
  });

  it("reports a Stripe failure without charging", async () => {
    const user = await makeUser(t.db);
    const res = await handleCheckout(formPost("/api/billing/checkout", { plan: "agency" }), { ...as(user), stripe: () => fakeStripe({ failCheckout: true }) });
    expect(res.headers.get("location")).toBe("/app/billing?error=stripe-error&plan=agency");
  });

  it("the route file uses the real handler (cross-site JSON is refused before anything else)", async () => {
    const req = new Request("http://localhost:3000/api/billing/checkout", {
      method: "POST",
      headers: { "content-type": "application/json", origin: "https://evil.example" },
      body: JSON.stringify({ plan: "care" }),
    });
    const res = await checkoutRoute(req);
    expect(res.status).toBe(403);
    expect((await res.json()).error).toBe("forbidden");
  });
});

describe("POST /api/billing/reserve", () => {
  it("opens a $5 payment Checkout without sign-in", async () => {
    const stripe = fakeStripe();
    const res = await handleReserve(formPost("/api/billing/reserve", {}), { ...as(null), stripe: () => stripe });
    expect(res.status).toBe(303);
    expect(res.headers.get("location")).toMatch(/^https:\/\/checkout\.stripe\.com\//);
    const params = stripe.calls.checkout[0]!;
    expect(params).toMatchObject({
      adaptive_pricing: { enabled: false },
      mode: "payment",
      line_items: [{ price: "price_reservation", quantity: 1 }],
      metadata: { kind: "reservation" },
      payment_intent_data: { metadata: { kind: "reservation" } },
      success_url: "http://localhost:3000/licence-keys?reserved=1",
      cancel_url: "http://localhost:3000/licence-keys?cancelled=1",
    });
    expect(params.client_reference_id).toBeUndefined();
    expect(JSON.stringify(params.custom_text)).toContain("refundable");
  });

  it("is rate limited per IP", async () => {
    const stripe = fakeStripe();
    let last: Response | undefined;
    for (let i = 0; i < 11; i++) {
      last = await handleReserve(formPost("/api/billing/reserve", {}, { "x-forwarded-for": "203.0.113.7" }), { ...as(null), stripe: () => stripe });
    }
    expect(last!.headers.get("location")).toBe("/licence-keys?error=rate-limited");
    expect(stripe.calls.checkout).toHaveLength(10);
  });

  it("comes back to /licence-keys when Stripe is not set up", async () => {
    setStripeEnv({ STRIPE_PRICE_RESERVATION: undefined });
    const res = await handleReserve(formPost("/api/billing/reserve", {}), as(null));
    expect(res.headers.get("location")).toBe("/licence-keys?error=not-configured&plan=reservation");
  });
});

describe("POST /api/billing/portal", () => {
  it("opens the portal for the subscription's customer and returns to /app/billing", async () => {
    const user = await makeUser(t.db);
    await giveSubscription(t.db, user.id, { stripeCustomerId: "cus_sub" });
    const stripe = fakeStripe();
    const res = await handlePortal(formPost("/api/billing/portal", {}), { ...as(user), stripe: () => stripe });
    expect(res.status).toBe(303);
    expect(res.headers.get("location")).toBe("https://billing.stripe.com/p/session/test_1");
    expect(stripe.calls.portal[0]).toEqual({ customer: "cus_sub", return_url: "http://localhost:3000/app/billing" });
  });

  it("says so when there is no billing account yet", async () => {
    const user = await makeUser(t.db);
    const res = await handlePortal(jsonPost("/api/billing/portal", {}), { ...as(user), stripe: () => fakeStripe() });
    expect(res.status).toBe(400);
    expect((await res.json()).error).toBe("no-customer");
  });
});
