// Coming back from Checkout: the plan shows at once (BIZ-14), and the webhook then changes nothing.
// Tests the real handler behind GET /api/billing/return (app/api/billing/return/handler.ts), together
// with the Stripe webhook. app/api/billing/return/handler.test.ts covers each redirect case.
import type Stripe from "stripe";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { handleBillingReturn } from "@/app/api/billing/return/handler";
import { GET as returnRoute } from "@/app/api/billing/return/route";
import { POST as webhookRoute } from "@/app/api/stripe/webhook/route";
import { metricsDaily, purchases, subscriptions, type User } from "@/lib/db/schema";
import { useTestDb } from "@/test/helpers/db";
import { getActiveFixNowPasses, getPlan } from "./limits";
import { setStripeForTests } from "./stripe";
import { clearStripeEnv, fakeStripe, makeUser, setStripeEnv, signedWebhookRequest, stripeEvent, subscriptionObject } from "./test-helpers";

const t = useTestDb();

beforeEach(() => setStripeEnv());
afterEach(() => {
  clearStripeEnv();
  setStripeForTests(null);
});

const as = (user: User | null) => ({ getUser: async () => user });
const back = (id = "cs_test_abc123") => new Request(`http://localhost:3000/api/billing/return?session_id=${id}`);

async function metrics() {
  return Object.fromEntries((await t.db.select().from(metricsDaily)).map((m) => [m.event, m.count]));
}

function subscriptionSession(user: User, sub: Stripe.Subscription): Stripe.Checkout.Session {
  return {
    id: "cs_test_abc123",
    object: "checkout.session",
    mode: "subscription",
    status: "complete",
    payment_status: "paid",
    client_reference_id: user.id,
    customer: "cus_r",
    subscription: sub,
    metadata: { user_id: user.id, kind: "subscription", plan: "care" },
  } as unknown as Stripe.Checkout.Session;
}

function fixNowSession(user: User, extra: Record<string, unknown> = {}): Stripe.Checkout.Session {
  return {
    id: "cs_test_abc123",
    object: "checkout.session",
    mode: "payment",
    status: "complete",
    payment_status: "paid",
    client_reference_id: user.id,
    customer: "cus_f",
    payment_intent: "pi_f",
    amount_total: 1900,
    currency: "usd",
    metadata: { kind: "fixnow", user_id: user.id, repo: "acme/shop" },
    ...extra,
  } as unknown as Stripe.Checkout.Session;
}

describe("GET /api/billing/return", () => {
  it("applies a Care subscription at once; the webhook later adds nothing and counts the checkout once", async () => {
    const user = await makeUser(t.db);
    const sub = subscriptionObject({ id: "sub_r", customer: "cus_r", metadata: { user_id: user.id, plan: "care", founding: "true" }, created: 1_766_000_100 });
    const stripe = fakeStripe({ session: subscriptionSession(user, sub), subscription: sub });

    const res = await handleBillingReturn(back(), { ...as(user), stripe: () => stripe });
    expect(res.status).toBe(303);
    expect(res.headers.get("location")).toBe("/app/billing?checkout=success");
    expect(stripe.checkout.sessions.retrieve).toHaveBeenCalledWith("cs_test_abc123", { expand: ["subscription"] });
    expect((await getPlan(user.id)).id).toBe("care");
    const [row] = await t.db.select().from(subscriptions);
    expect(row).toMatchObject({ founding: true, stripeEventAt: new Date(1_766_000_100 * 1000) });
    expect(row!.foundingClaimedAt).not.toBeNull();
    expect(await metrics()).toEqual({});

    // The webhook events arrive afterwards.
    setStripeForTests(stripe);
    const completed = { ...subscriptionSession(user, sub), subscription: "sub_r" };
    await webhookRoute(signedWebhookRequest(stripeEvent("checkout.session.completed", completed, { created: 1_766_000_101 })));
    await webhookRoute(signedWebhookRequest(stripeEvent("customer.subscription.created", sub, { created: 1_766_000_100 })));
    expect(await t.db.select().from(subscriptions)).toHaveLength(1);
    expect((await metrics()).checkout_completed).toBe(1);

    // A newer event still wins over what the return page stored.
    await webhookRoute(signedWebhookRequest(stripeEvent("customer.subscription.updated", { ...sub, status: "canceled" }, { created: 1_766_000_500 })));
    expect((await getPlan(user.id)).id).toBe("free");
  });

  it("records a Fix-now pass at once; the webhook then finds it already recorded", async () => {
    const user = await makeUser(t.db);
    const now = new Date("2026-12-22T10:00:00Z");
    const stripe = fakeStripe({ session: fixNowSession(user) });
    await handleBillingReturn(back(), { ...as(user), stripe: () => stripe, now: () => now });
    const passes = await getActiveFixNowPasses(user.id, now);
    expect(passes).toHaveLength(1);
    expect(passes[0]).toMatchObject({ repoFullName: "acme/shop", stripeCheckoutSessionId: "cs_test_abc123" });
    expect(passes[0]!.expiresAt!.toISOString()).toBe("2027-01-21T10:00:00.000Z");
    expect((await metrics()).checkout_completed).toBe(1);

    const res = await webhookRoute(signedWebhookRequest(stripeEvent("checkout.session.completed", fixNowSession(user))));
    expect(await res.json()).toMatchObject({ outcome: "fixnow:already-recorded" });
    expect(await t.db.select().from(purchases)).toHaveLength(1);
    expect((await metrics()).checkout_completed).toBe(1);
  });

  it("applies nothing for another user's session, an unpaid session or an unknown id", async () => {
    const owner = await makeUser(t.db, "owner");
    const other = await makeUser(t.db, "other");
    await handleBillingReturn(back(), { ...as(other), stripe: () => fakeStripe({ session: fixNowSession(owner) }) });
    await handleBillingReturn(back(), { ...as(owner), stripe: () => fakeStripe({ session: fixNowSession(owner, { status: "open", payment_status: "unpaid" }) }) });
    const res = await handleBillingReturn(back(), { ...as(owner), stripe: () => fakeStripe() });
    expect(res.headers.get("location")).toBe("/app/billing");
    expect(await t.db.select().from(purchases)).toHaveLength(0);
  });

  it("never calls Stripe for a malformed id, and sends signed-out buyers to sign in first", async () => {
    const user = await makeUser(t.db);
    const stripe = fakeStripe({ session: fixNowSession(user) });
    for (const id of ["", "pi_123", "cs_test_", "cs_test_abc%2F..", "{CHECKOUT_SESSION_ID}"]) {
      const res = await handleBillingReturn(back(id), { ...as(user), stripe: () => stripe });
      expect(res.headers.get("location")).toBe("/app/billing");
    }
    expect(stripe.checkout.sessions.retrieve).not.toHaveBeenCalled();
    const out = await handleBillingReturn(back(), { ...as(null), stripe: () => stripe });
    expect(out.headers.get("location")).toBe("/signin?returnTo=%2Fapi%2Fbilling%2Freturn%3Fsession_id%3Dcs_test_abc123");
  });

  it("the route file uses the real handler", async () => {
    const res = await returnRoute(back("bad"));
    expect(res.status).toBe(303);
    expect(res.headers.get("location")).toBe("/app/billing");
  });
});
