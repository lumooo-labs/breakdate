// Stripe webhook: signature, idempotency, and what each event changes. Stripe is never called.
import { eq } from "drizzle-orm";
import Stripe from "stripe";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { POST } from "@/app/api/stripe/webhook/route";
import { customers, metricsDaily, purchases, stripeEvents, subscriptions } from "@/lib/db/schema";
import { useTestDb } from "@/test/helpers/db";
import { foundingSeatsLeft } from "./founding";
import { getActiveFixNowPasses, getPlan } from "./limits";
import { setStripeForTests } from "./stripe";
import {
  clearStripeEnv,
  fakeStripe,
  makeUser,
  setStripeEnv,
  signedWebhookRequest,
  stripeEvent,
  subscriptionObject,
} from "./test-helpers";
import { handleStripeWebhook } from "./webhook";

const t = useTestDb();

beforeEach(() => setStripeEnv());
afterEach(() => {
  clearStripeEnv();
  setStripeForTests(null);
});

async function metrics() {
  return Object.fromEntries((await t.db.select().from(metricsDaily)).map((m) => [m.event, m.count]));
}

describe("signature", () => {
  it("accepts a correctly signed event and records it once", async () => {
    const event = stripeEvent("customer.created", { id: "cus_x", object: "customer" });
    const res = await POST(signedWebhookRequest(event));
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ received: true, duplicate: false, outcome: "ignored" });
    expect(await t.db.select().from(stripeEvents)).toHaveLength(1);
  });

  it("rejects a body signed with another secret", async () => {
    const event = stripeEvent("customer.created", { id: "cus_x" });
    const res = await POST(signedWebhookRequest(event, { secret: "whsec_someone_else" }));
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: "invalid-signature" });
    expect(await t.db.select().from(stripeEvents)).toHaveLength(0);
  });

  it("rejects a body changed after signing", async () => {
    const event = stripeEvent("customer.created", { id: "cus_x" });
    const good = signedWebhookRequest(event);
    const tampered = new Request(good.url, {
      method: "POST",
      headers: good.headers,
      body: JSON.stringify({ ...event, type: "customer.subscription.deleted" }),
    });
    expect((await POST(tampered)).status).toBe(400);
  });

  it("rejects an old signature (replay outside Stripe's tolerance)", async () => {
    const event = stripeEvent("customer.created", { id: "cus_x" });
    const payload = JSON.stringify(event);
    const old = Math.floor(Date.now() / 1000) - 3600;
    const signature = Stripe.webhooks.generateTestHeaderString({ payload, secret: setStripeEnvSecret(), timestamp: old });
    const res = await POST(signedWebhookRequest(event, { signature }));
    expect(res.status).toBe(400);
  });

  it("rejects a missing signature header", async () => {
    const req = new Request("http://localhost:3000/api/stripe/webhook", { method: "POST", body: "{}" });
    expect((await POST(req)).status).toBe(400);
  });

  it("answers 503 when STRIPE_WEBHOOK_SECRET is not set", async () => {
    setStripeEnv({ STRIPE_WEBHOOK_SECRET: undefined });
    const res = await POST(signedWebhookRequest(stripeEvent("customer.created", {})));
    expect(res.status).toBe(503);
    expect((await res.json()).error).toBe("not-configured");
  });

  it("refuses very large bodies", async () => {
    const req = new Request("http://localhost:3000/api/stripe/webhook", {
      method: "POST",
      headers: { "stripe-signature": "t=1,v1=x", "content-length": String(2_000_000) },
      body: "{}",
    });
    expect((await POST(req)).status).toBe(413);
  });
});

function setStripeEnvSecret() {
  return process.env.STRIPE_WEBHOOK_SECRET!;
}

describe("idempotency", () => {
  it("a repeated delivery changes nothing and is reported as a duplicate", async () => {
    const user = await makeUser(t.db);
    const event = stripeEvent(
      "customer.subscription.created",
      subscriptionObject({ metadata: { user_id: user.id, plan: "care" } }),
      { id: "evt_dup" },
    );
    const first = await (await POST(signedWebhookRequest(event))).json();
    expect(first).toMatchObject({ duplicate: false, outcome: "created" });
    // Change the row by hand; a replay must not overwrite it.
    await t.db.update(subscriptions).set({ status: "canceled" });
    const second = await (await POST(signedWebhookRequest(event))).json();
    expect(second).toMatchObject({ received: true, duplicate: true });
    const [row] = await t.db.select().from(subscriptions);
    expect(row!.status).toBe("canceled");
    expect(await t.db.select().from(stripeEvents)).toHaveLength(1);
  });

  it("parallel deliveries of the same event apply it once", async () => {
    const user = await makeUser(t.db);
    const session = {
      id: "cs_parallel",
      object: "checkout.session",
      mode: "payment",
      status: "complete",
      payment_status: "paid",
      client_reference_id: user.id,
      customer: "cus_p",
      payment_intent: "pi_p",
      amount_total: 1900,
      currency: "usd",
      metadata: { kind: "fixnow", user_id: user.id },
    };
    const event = stripeEvent("checkout.session.completed", session, { id: "evt_parallel" });
    const results = await Promise.all([POST(signedWebhookRequest(event)), POST(signedWebhookRequest(event))]);
    expect(results.map((r) => r.status)).toEqual([200, 200]);
    expect(await t.db.select().from(purchases)).toHaveLength(1);
    expect((await metrics()).checkout_completed).toBe(1);
  });

  it("a failure rolls back so Stripe's retry is applied", async () => {
    const user = await makeUser(t.db);
    const event = stripeEvent("customer.subscription.created", subscriptionObject({ metadata: { user_id: user.id, plan: "care" } }), {
      id: "evt_retry",
    });
    // Break the table for one call: drop the unique index the upsert needs.
    await t.client.exec("DROP INDEX subscriptions_stripe_subscription_id_key");
    const failed = await POST(signedWebhookRequest(event));
    expect(failed.status).toBe(500);
    expect(await t.db.select().from(stripeEvents)).toHaveLength(0);
    await t.client.exec("CREATE UNIQUE INDEX subscriptions_stripe_subscription_id_key ON subscriptions (stripe_subscription_id)");
    const retried = await POST(signedWebhookRequest(event));
    expect(retried.status).toBe(200);
    expect(await t.db.select().from(subscriptions)).toHaveLength(1);
  });
});

describe("subscriptions", () => {
  it("checkout.session.completed links the customer and stores the plan with its founding flag", async () => {
    const user = await makeUser(t.db);
    const sub = subscriptionObject({ id: "sub_care", customer: "cus_9", metadata: { user_id: user.id, plan: "care", founding: "true" } });
    const stripe = fakeStripe({ subscription: sub });
    const event = stripeEvent("checkout.session.completed", {
      id: "cs_1",
      object: "checkout.session",
      mode: "subscription",
      status: "complete",
      payment_status: "paid",
      client_reference_id: user.id,
      customer: "cus_9",
      subscription: "sub_care",
      metadata: { user_id: user.id, kind: "subscription", plan: "care" },
    });
    const res = await handleStripeWebhook(signedWebhookRequest(event), { stripe: () => stripe });
    expect(await res.json()).toMatchObject({ outcome: "subscription:created" });
    expect(stripe.subscriptions.retrieve).toHaveBeenCalledWith("sub_care");

    const [c] = await t.db.select().from(customers);
    expect(c).toMatchObject({ userId: user.id, stripeCustomerId: "cus_9" });
    const [row] = await t.db.select().from(subscriptions);
    expect(row).toMatchObject({ userId: user.id, plan: "care", status: "active", founding: true, stripePriceId: "price_care" });
    expect(row!.currentPeriodEnd!.toISOString()).toBe(new Date(1_800_000_000 * 1000).toISOString());
    expect((await getPlan(user.id)).id).toBe("care");
    expect(await foundingSeatsLeft()).toBe(49);
    expect((await metrics()).checkout_completed).toBe(1);
  });

  it("checkout.session.completed still links the customer when the subscription cannot be fetched", async () => {
    const user = await makeUser(t.db);
    const event = stripeEvent("checkout.session.completed", {
      id: "cs_2",
      object: "checkout.session",
      mode: "subscription",
      status: "complete",
      client_reference_id: user.id,
      customer: "cus_10",
      subscription: "sub_unknown",
      metadata: {},
    });
    const res = await handleStripeWebhook(signedWebhookRequest(event), { stripe: () => fakeStripe() });
    expect(await res.json()).toMatchObject({ outcome: "subscription:waiting-for-subscription-event" });
    expect(await t.db.select().from(customers)).toHaveLength(1);
    // The subscription event arrives later and finds the user through the customer.
    await POST(signedWebhookRequest(stripeEvent("customer.subscription.created", subscriptionObject({ id: "sub_unknown", customer: "cus_10", price: "price_agency" }))));
    expect((await getPlan(user.id)).id).toBe("agency");
  });

  it("updated changes the plan (switching price in the portal) and drops the founding flag off Care", async () => {
    const user = await makeUser(t.db);
    const meta = { user_id: user.id, plan: "care", founding: "true" };
    await POST(signedWebhookRequest(stripeEvent("customer.subscription.created", subscriptionObject({ metadata: meta }), { created: 100 })));
    expect((await t.db.select().from(subscriptions))[0]!.founding).toBe(true);
    await POST(signedWebhookRequest(stripeEvent("customer.subscription.updated", subscriptionObject({ metadata: meta, price: "price_agency" }), { created: 200 })));
    const [row] = await t.db.select().from(subscriptions);
    expect(row).toMatchObject({ plan: "agency", founding: false });
    expect((await getPlan(user.id)).id).toBe("agency");
    // The seat stays taken: "first 50" counts people, and Stripe's coupon counter never goes down.
    expect(row!.foundingClaimedAt).not.toBeNull();
    expect(await foundingSeatsLeft()).toBe(49);
  });

  it("a founding seat is taken when the plan goes live, and kept after cancelling", async () => {
    const user = await makeUser(t.db);
    const meta = { user_id: user.id, plan: "care", founding: "true" };
    await POST(signedWebhookRequest(stripeEvent("customer.subscription.created", subscriptionObject({ metadata: meta, status: "incomplete" }), { created: 100 })));
    expect((await t.db.select().from(subscriptions))[0]!.foundingClaimedAt).toBeNull();
    expect(await foundingSeatsLeft()).toBe(50);
    await POST(signedWebhookRequest(stripeEvent("customer.subscription.updated", subscriptionObject({ metadata: meta, status: "active" }), { created: 200 })));
    const claimed = (await t.db.select().from(subscriptions))[0]!.foundingClaimedAt;
    expect(claimed?.toISOString()).toBe(new Date(200_000).toISOString());
    await POST(signedWebhookRequest(stripeEvent("customer.subscription.deleted", subscriptionObject({ metadata: meta, status: "canceled" }), { created: 300 })));
    expect((await t.db.select().from(subscriptions))[0]!.foundingClaimedAt?.toISOString()).toBe(claimed?.toISOString());
    expect(await foundingSeatsLeft()).toBe(49);
  });

  it("records a scheduled cancel and then the end of the plan", async () => {
    const user = await makeUser(t.db);
    const meta = { user_id: user.id, plan: "care" };
    await POST(signedWebhookRequest(stripeEvent("customer.subscription.created", subscriptionObject({ metadata: meta }), { created: 100 })));
    await POST(
      signedWebhookRequest(
        stripeEvent("customer.subscription.updated", subscriptionObject({ metadata: meta, cancelAtPeriodEnd: true }), { created: 200 }),
      ),
    );
    expect((await t.db.select().from(subscriptions))[0]!.cancelAtPeriodEnd).toBe(true);
    expect((await getPlan(user.id)).id).toBe("care");
    await POST(signedWebhookRequest(stripeEvent("customer.subscription.deleted", subscriptionObject({ metadata: meta, status: "canceled" }), { created: 300 })));
    expect((await t.db.select().from(subscriptions))[0]!.status).toBe("canceled");
    expect((await getPlan(user.id)).id).toBe("free");
  });

  it("skips an older event that arrives after a newer one", async () => {
    const user = await makeUser(t.db);
    const meta = { user_id: user.id, plan: "care" };
    await POST(signedWebhookRequest(stripeEvent("customer.subscription.deleted", subscriptionObject({ metadata: meta, status: "canceled" }), { created: 500 })));
    const res = await POST(signedWebhookRequest(stripeEvent("customer.subscription.updated", subscriptionObject({ metadata: meta, status: "active" }), { created: 400 })));
    expect(await res.json()).toMatchObject({ outcome: "stale" });
    expect((await t.db.select().from(subscriptions))[0]!.status).toBe("canceled");
  });

  it("ignores subscriptions for prices it does not know, and users it cannot find", async () => {
    const r1 = await POST(signedWebhookRequest(stripeEvent("customer.subscription.created", subscriptionObject({ price: "price_other" }))));
    expect(await r1.json()).toMatchObject({ outcome: "ignored-unknown-price" });
    const r2 = await POST(signedWebhookRequest(stripeEvent("customer.subscription.created", subscriptionObject({ customer: "cus_nobody" }))));
    expect(await r2.json()).toMatchObject({ outcome: "ignored-no-user" });
    expect(await t.db.select().from(subscriptions)).toHaveLength(0);
  });

  it("invoice.payment_failed marks the subscription; a later active update clears it", async () => {
    const user = await makeUser(t.db);
    const meta = { user_id: user.id, plan: "care" };
    await POST(signedWebhookRequest(stripeEvent("customer.subscription.created", subscriptionObject({ id: "sub_f", metadata: meta }), { created: 100 })));
    const invoice = { id: "in_1", object: "invoice", parent: { type: "subscription_details", subscription_details: { subscription: "sub_f", metadata: {} } } };
    const res = await POST(signedWebhookRequest(stripeEvent("invoice.payment_failed", invoice, { created: 200 })));
    expect(await res.json()).toMatchObject({ outcome: "marked" });
    expect((await t.db.select().from(subscriptions))[0]!.lastPaymentFailedAt).not.toBeNull();
    expect((await metrics()).payment_failed).toBe(1);
    await POST(signedWebhookRequest(stripeEvent("customer.subscription.updated", subscriptionObject({ id: "sub_f", metadata: meta, status: "past_due" }), { created: 300 })));
    expect((await t.db.select().from(subscriptions))[0]!.lastPaymentFailedAt).not.toBeNull();
    await POST(signedWebhookRequest(stripeEvent("customer.subscription.updated", subscriptionObject({ id: "sub_f", metadata: meta, status: "active" }), { created: 400 })));
    expect((await t.db.select().from(subscriptions))[0]!.lastPaymentFailedAt).toBeNull();
  });
});

describe("one-off purchases", () => {
  function paidSession(id: string, metadata: Record<string, string>, extra: Record<string, unknown> = {}) {
    return { id, object: "checkout.session", mode: "payment", status: "complete", payment_status: "paid", amount_total: 1900, currency: "usd", payment_intent: `pi_${id}`, metadata, ...extra };
  }

  it("records a Fix-now pass for 30 days with the repo named at checkout", async () => {
    const user = await makeUser(t.db);
    const created = Math.floor(new Date("2026-12-22T10:00:00Z").getTime() / 1000);
    const event = stripeEvent("checkout.session.completed", paidSession("cs_fix", { kind: "fixnow", user_id: user.id, repo: "acme/shop" }, { client_reference_id: user.id, customer: "cus_f" }), { created });
    const res = await POST(signedWebhookRequest(event));
    expect(await res.json()).toMatchObject({ outcome: "fixnow:recorded" });
    const [p] = await t.db.select().from(purchases);
    expect(p).toMatchObject({ userId: user.id, kind: "fixnow", status: "paid", repoFullName: "acme/shop", amountTotal: 1900, stripePaymentIntentId: "pi_cs_fix" });
    expect(p!.expiresAt!.toISOString()).toBe("2027-01-21T10:00:00.000Z");
    expect(await getActiveFixNowPasses(user.id, new Date("2027-01-21T09:59:00Z"))).toHaveLength(1);
    expect(await getActiveFixNowPasses(user.id, new Date("2027-01-21T10:00:00Z"))).toHaveLength(0);
    expect(await t.db.select().from(customers)).toHaveLength(1);
  });

  it("waits for async_payment_succeeded when the payment is not finished", async () => {
    const user = await makeUser(t.db);
    const pending = stripeEvent("checkout.session.completed", paidSession("cs_async", { kind: "fixnow", user_id: user.id }, { client_reference_id: user.id, payment_status: "unpaid" }));
    expect(await (await POST(signedWebhookRequest(pending))).json()).toMatchObject({ outcome: "payment:not-paid-yet" });
    expect(await t.db.select().from(purchases)).toHaveLength(0);
    const paid = stripeEvent("checkout.session.async_payment_succeeded", paidSession("cs_async", { kind: "fixnow", user_id: user.id }, { client_reference_id: user.id }));
    expect(await (await POST(signedWebhookRequest(paid))).json()).toMatchObject({ outcome: "fixnow:recorded" });
  });

  it("records a reservation without a user and counts it", async () => {
    const event = stripeEvent("checkout.session.completed", paidSession("cs_res", { kind: "reservation" }, { amount_total: 500 }));
    expect(await (await POST(signedWebhookRequest(event))).json()).toMatchObject({ outcome: "reservation:recorded" });
    const [p] = await t.db.select().from(purchases);
    expect(p).toMatchObject({ userId: null, kind: "reservation", amountTotal: 500, expiresAt: null, repoFullName: null });
    expect(await metrics()).toEqual({ checkout_completed: 1, reservation_paid: 1 });
  });

  it("charge.refunded marks the purchase refunded; a partial refund changes nothing", async () => {
    const user = await makeUser(t.db);
    await POST(signedWebhookRequest(stripeEvent("checkout.session.completed", paidSession("cs_r", { kind: "fixnow", user_id: user.id }, { client_reference_id: user.id }))));
    const partial = await POST(signedWebhookRequest(stripeEvent("charge.refunded", { id: "ch_1", object: "charge", payment_intent: "pi_cs_r", refunded: false })));
    expect(await partial.json()).toMatchObject({ outcome: "ignored-partial-or-unknown" });
    await POST(signedWebhookRequest(stripeEvent("charge.refunded", { id: "ch_1", object: "charge", payment_intent: "pi_cs_r", refunded: true })));
    const [p] = await t.db.select().from(purchases).where(eq(purchases.stripeCheckoutSessionId, "cs_r"));
    expect(p!.status).toBe("refunded");
    expect(await getActiveFixNowPasses(user.id)).toHaveLength(0);
  });

  it("ignores payments that are not ours", async () => {
    const event = stripeEvent("checkout.session.completed", paidSession("cs_other", {}));
    expect(await (await POST(signedWebhookRequest(event))).json()).toMatchObject({ outcome: "payment:unknown-kind" });
    expect(await t.db.select().from(purchases)).toHaveLength(0);
  });
});
