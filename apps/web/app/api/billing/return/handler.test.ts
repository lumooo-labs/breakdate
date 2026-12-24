// GET /api/billing/return: the thank-you banner shows only for a real Checkout session that Stripe
// confirms belongs to the signed-in buyer. Anything else lands on the billing page without it.
import type Stripe from "stripe";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { GET as returnRoute } from "@/app/api/billing/return/route";
import { getActiveFixNowPasses, getPlan } from "@/lib/billing/limits";
import { setStripeForTests } from "@/lib/billing/stripe";
import { clearStripeEnv, fakeStripe, makeUser, setStripeEnv, subscriptionObject } from "@/lib/billing/test-helpers";
import { purchases, subscriptions, type User } from "@/lib/db/schema";
import { useTestDb } from "@/test/helpers/db";
import { BILLING_PATH, handleBillingReturn, SUCCESS_PATH } from "./handler";

const t = useTestDb();

beforeEach(() => setStripeEnv());
afterEach(() => {
  clearStripeEnv();
  setStripeForTests(null);
  vi.restoreAllMocks();
});

const SITE = "http://localhost:3000";
const BILLING = `/app/billing`;
const SUCCESS = `/app/billing?checkout=success`;
const as = (user: User | null) => ({ getUser: async () => user });
const back = (query = "?session_id=cs_test_abc123") => new Request(`${SITE}/api/billing/return${query}`);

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

function careSession(user: User, sub: Stripe.Subscription): Stripe.Checkout.Session {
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

describe("the route", () => {
  it("does not show the thank-you banner to a signed-out visitor with no session_id", async () => {
    const res = await returnRoute(back(""));
    expect(res.status).toBe(303);
    expect(res.headers.get("location")).toBe(BILLING);
    expect(res.headers.get("location")).not.toContain("checkout=success");
    expect(res.headers.get("cache-control")).toBe("no-store");
  });

  it("does not show it for a malformed id either", async () => {
    for (const q of ["?session_id=bad", "?session_id=", "?session_id={CHECKOUT_SESSION_ID}"]) {
      expect((await returnRoute(back(q))).headers.get("location")).toBe(BILLING);
    }
  });
});

describe("handleBillingReturn", () => {
  it("exports the two places it can send a buyer", () => {
    expect(BILLING_PATH).toBe("/app/billing");
    expect(SUCCESS_PATH).toBe("/app/billing?checkout=success");
  });

  it("never asks Stripe about a missing or malformed id, signed in or not", async () => {
    const user = await makeUser(t.db);
    const stripe = fakeStripe({ session: fixNowSession(user) });
    for (const q of ["", "?session_id=", "?session_id=pi_123", "?session_id=cs_test_", "?session_id=cs_test_abc%2F..", "?session_id={CHECKOUT_SESSION_ID}"]) {
      for (const who of [user, null]) {
        const res = await handleBillingReturn(back(q), { ...as(who), stripe: () => stripe });
        expect(res.headers.get("location"), q).toBe(BILLING);
      }
    }
    expect(stripe.checkout.sessions.retrieve).not.toHaveBeenCalled();
  });

  it("sends a signed-out buyer with a real-looking id to sign in, then back here to be checked", async () => {
    const stripe = fakeStripe();
    const res = await handleBillingReturn(back(), { ...as(null), stripe: () => stripe });
    expect(res.headers.get("location")).toBe(`/signin?returnTo=%2Fapi%2Fbilling%2Freturn%3Fsession_id%3Dcs_test_abc123`);
    expect(res.headers.get("location")).not.toContain("success");
    expect(stripe.checkout.sessions.retrieve).not.toHaveBeenCalled();
  });

  it("shows nothing when Stripe is not set up, because nothing can be confirmed", async () => {
    clearStripeEnv();
    const user = await makeUser(t.db);
    const res = await handleBillingReturn(back(), { ...as(user), stripe: () => fakeStripe({ session: fixNowSession(user) }) });
    expect(res.headers.get("location")).toBe(BILLING);
  });

  it("shows nothing and applies nothing for another user's session", async () => {
    const owner = await makeUser(t.db, "owner");
    const other = await makeUser(t.db, "other");
    const res = await handleBillingReturn(back(), { ...as(other), stripe: () => fakeStripe({ session: fixNowSession(owner) }) });
    expect(res.headers.get("location")).toBe(BILLING);
    expect(await t.db.select().from(purchases)).toHaveLength(0);
  });

  it("shows nothing for a session that is still open", async () => {
    const user = await makeUser(t.db);
    const stripe = fakeStripe({ session: fixNowSession(user, { status: "open", payment_status: "unpaid" }) });
    const res = await handleBillingReturn(back(), { ...as(user), stripe: () => stripe });
    expect(res.headers.get("location")).toBe(BILLING);
    expect(await t.db.select().from(purchases)).toHaveLength(0);
  });

  it("shows nothing for an unknown id or when Stripe cannot be reached", async () => {
    const user = await makeUser(t.db);
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const unknown = await handleBillingReturn(back(), { ...as(user), stripe: () => fakeStripe() });
    expect(unknown.headers.get("location")).toBe(BILLING);
    const down = fakeStripe();
    down.checkout.sessions.retrieve = vi.fn(async () => {
      throw Object.assign(new Error("connect ECONNREFUSED"), { type: "StripeConnectionError" });
    }) as typeof down.checkout.sessions.retrieve;
    const res = await handleBillingReturn(back(), { ...as(user), stripe: () => down });
    expect(res.headers.get("location")).toBe(BILLING);
  });

  it("thanks the buyer and records a Fix-now pass at once when Stripe confirms the session", async () => {
    const user = await makeUser(t.db);
    const now = new Date("2026-12-22T10:00:00Z");
    const stripe = fakeStripe({ session: fixNowSession(user) });
    const res = await handleBillingReturn(back(), { ...as(user), stripe: () => stripe, now: () => now });
    expect(res.status).toBe(303);
    expect(res.headers.get("location")).toBe(SUCCESS);
    expect(stripe.checkout.sessions.retrieve).toHaveBeenCalledWith("cs_test_abc123", { expand: ["subscription"] });
    const passes = await getActiveFixNowPasses(user.id, now);
    expect(passes).toHaveLength(1);
    expect(passes[0]).toMatchObject({ repoFullName: "acme/shop", stripeCheckoutSessionId: "cs_test_abc123" });
  });

  it("thanks the buyer and turns Care on at once when Stripe confirms the subscription", async () => {
    const user = await makeUser(t.db);
    const sub = subscriptionObject({ id: "sub_r", customer: "cus_r", metadata: { user_id: user.id, plan: "care" }, created: 1_766_000_100 });
    const res = await handleBillingReturn(back(), { ...as(user), stripe: () => fakeStripe({ session: careSession(user, sub), subscription: sub }) });
    expect(res.headers.get("location")).toBe(SUCCESS);
    expect((await getPlan(user.id)).id).toBe("care");
    expect(await t.db.select().from(subscriptions)).toHaveLength(1);
  });

  it("thanks a buyer whose complete session is still waiting for a delayed payment, and records nothing yet", async () => {
    // The billing page then says the payment went to Stripe and the plan shows once Stripe confirms it.
    const user = await makeUser(t.db);
    const stripe = fakeStripe({ session: fixNowSession(user, { payment_status: "unpaid" }) });
    const res = await handleBillingReturn(back(), { ...as(user), stripe: () => stripe });
    expect(res.headers.get("location")).toBe(SUCCESS);
    expect(await t.db.select().from(purchases)).toHaveLength(0);
  });
});
