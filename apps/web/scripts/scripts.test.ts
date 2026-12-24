// Owner scripts, run against fake Stripe clients only. The real API is never called in tests.
import { describe, expect, it, vi } from "vitest";
import { FOUNDING, PLANS } from "@/lib/site";
import { listReservations, maskEmail, redact as redactRefund, refundReservations, type RefundStripe, type ReservationSession } from "./refund-reservations";
import { CATALOG, envBlock, FOUNDING_COUPON, redact, runSetup, type SetupStripe } from "./stripe-setup";

function fakeSetupStripe() {
  const prices: { id: string; lookup_key: string; unit_amount: number; currency: string; recurring: { interval: string } | null; product: string }[] = [];
  const products: { id: string; name: string }[] = [];
  const coupons: { id: string; amount_off: number; currency: string; duration: string; max_redemptions: number; valid: boolean; applies_to: { products: string[] } }[] = [];
  const stripe: SetupStripe = {
    prices: {
      list: vi.fn(async ({ lookup_keys }) => ({ data: prices.filter((p) => lookup_keys.includes(p.lookup_key)) })),
      create: vi.fn(async (p) => {
        const row = { id: `price_${prices.length + 1}`, lookup_key: p.lookup_key, unit_amount: p.unit_amount, currency: p.currency, recurring: p.recurring ?? null, product: p.product };
        prices.push(row);
        return row;
      }),
    },
    products: {
      create: vi.fn(async (p) => {
        const row = { id: `prod_${products.length + 1}`, name: p.name };
        products.push(row);
        return row;
      }),
    },
    coupons: {
      retrieve: vi.fn(async (id: string) => {
        const c = coupons.find((x) => x.id === id);
        if (!c) throw Object.assign(new Error("No such coupon"), { statusCode: 404, code: "resource_missing" });
        return c;
      }),
      create: vi.fn(async (p) => {
        const row = { id: p.id, amount_off: p.amount_off, currency: p.currency, duration: p.duration, max_redemptions: p.max_redemptions, valid: true, applies_to: p.applies_to };
        coupons.push(row);
        return row;
      }),
    },
  };
  return { stripe, prices, products, coupons };
}

describe("stripe-setup", () => {
  it("uses the prices fixed in lib/site.ts", () => {
    const cents = Object.fromEntries(CATALOG.map((c) => [c.key, c.unitAmount]));
    expect(cents).toEqual({ care: PLANS.care.priceUsd * 100, agency: PLANS.agency.priceUsd * 100, fixnow: PLANS.fixnow.priceUsd * 100, reservation: 500 });
    expect(CATALOG.find((c) => c.key === "care")!.interval).toBe("month");
    expect(CATALOG.find((c) => c.key === "fixnow")!.interval).toBeNull();
    expect((PLANS.care.priceUsd * 100 - FOUNDING_COUPON.amountOff) / 100).toBe(FOUNDING.priceUsd);
    expect(FOUNDING_COUPON.maxRedemptions).toBe(FOUNDING.seats);
  });

  it("dry run creates nothing", async () => {
    const f = fakeSetupStripe();
    const log: string[] = [];
    const res = await runSetup(f.stripe, { apply: false, log: (l) => log.push(l) });
    expect(res.toCreate).toHaveLength(5);
    expect(res.created).toHaveLength(0);
    expect(f.stripe.products.create).not.toHaveBeenCalled();
    expect(f.stripe.prices.create).not.toHaveBeenCalled();
    expect(f.stripe.coupons.create).not.toHaveBeenCalled();
    expect(log.join("\n")).toContain("Dry run. Nothing was created.");
  });

  it("without a key it only prints the plan", async () => {
    const log: string[] = [];
    const res = await runSetup(null, { apply: false, log: (l) => log.push(l) });
    expect(res.toCreate).toHaveLength(5);
    expect(log[0]).toContain("nothing was read from Stripe");
  });

  it("--apply creates 4 products and prices and the founding coupon on Care, then prints env values", async () => {
    const f = fakeSetupStripe();
    const res = await runSetup(f.stripe, { apply: true, log: () => {} });
    expect(f.products.map((p) => p.name)).toEqual(["Breakdate Care", "Breakdate Agency", "Breakdate Fix-now", "Breakdate licence key reservation"]);
    expect(f.prices.map((p) => [p.lookup_key, p.unit_amount, p.recurring?.interval ?? null])).toEqual([
      ["breakdate_care_monthly", 2900, "month"],
      ["breakdate_agency_monthly", 7900, "month"],
      ["breakdate_fixnow_once", 1900, null],
      ["breakdate_licence_key_reservation", 500, null],
    ]);
    expect(f.coupons[0]).toMatchObject({ id: "breakdate-founding", amount_off: 1000, currency: "usd", duration: "forever", max_redemptions: 50, applies_to: { products: ["prod_1"] } });
    expect(envBlock(res.env)).toBe(
      ["STRIPE_PRICE_CARE=price_1", "STRIPE_PRICE_AGENCY=price_2", "STRIPE_PRICE_FIXNOW=price_3", "STRIPE_PRICE_RESERVATION=price_4", "STRIPE_COUPON_FOUNDING=breakdate-founding"].join("\n"),
    );
    // Every create carries an idempotency key.
    for (const call of [...vi.mocked(f.stripe.products.create).mock.calls, ...vi.mocked(f.stripe.prices.create).mock.calls]) {
      expect(call[1]?.idempotencyKey).toMatch(/^breakdate-setup-/);
    }
  });

  it("a second --apply creates nothing", async () => {
    const f = fakeSetupStripe();
    await runSetup(f.stripe, { apply: true, log: () => {} });
    vi.mocked(f.stripe.products.create).mockClear();
    const again = await runSetup(f.stripe, { apply: true, log: () => {} });
    expect(again.created).toHaveLength(0);
    expect(f.stripe.products.create).not.toHaveBeenCalled();
    expect(Object.keys(again.env)).toHaveLength(5);
  });

  it("stops when a price exists with a different amount", async () => {
    const f = fakeSetupStripe();
    f.prices.push({ id: "price_old", lookup_key: "breakdate_care_monthly", unit_amount: 3900, currency: "usd", recurring: { interval: "month" }, product: "prod_old" });
    const res = await runSetup(f.stripe, { apply: true, log: () => {} });
    expect(res.problems).toHaveLength(1);
    expect(f.stripe.products.create).not.toHaveBeenCalled();
  });

  it("hides keys in error messages", () => {
    expect(redact("Invalid API Key provided: sk_live_****abcd")).toBe("Invalid API Key provided: [key hidden]");
    expect(redactRefund("bad whsec_abc123 and rk_test_XYZ")).toBe("bad [secret hidden] and [key hidden]");
  });
});

function fakeRefundStripe(sessions: ReservationSession[], refunded: Set<string> = new Set()) {
  const stripe: RefundStripe = {
    checkout: {
      sessions: {
        list: vi.fn(async ({ starting_after }) => {
          const start = starting_after ? sessions.findIndex((s) => s.id === starting_after) + 1 : 0;
          const data = sessions.slice(start, start + 2);
          return { data, has_more: start + 2 < sessions.length };
        }),
      },
    },
    paymentIntents: {
      retrieve: vi.fn(async (id: string) => ({ id, amount_received: 500, latest_charge: { amount_refunded: refunded.has(id) ? 500 : 0, refunded: refunded.has(id) } })),
    },
    refunds: {
      create: vi.fn(async (p) => {
        refunded.add(p.payment_intent);
        return { id: `re_${p.payment_intent}`, status: "succeeded" };
      }),
    },
  };
  return stripe;
}

const session = (id: string, over: Partial<ReservationSession> = {}): ReservationSession => ({
  id,
  created: Math.floor(Date.parse("2026-12-23T10:00:00Z") / 1000),
  payment_status: "paid",
  amount_total: 500,
  currency: "usd",
  metadata: { kind: "reservation" },
  payment_intent: `pi_${id}`,
  customer_details: { email: "alice@example.com" },
  ...over,
});

describe("refund-reservations", () => {
  const sessions = [
    session("cs_1"),
    session("cs_2", { customer_details: { email: "bo@example.com" } }),
    session("cs_fixnow", { metadata: { kind: "fixnow" } }),
    session("cs_unpaid", { payment_status: "unpaid" }),
    session("cs_3"),
  ];

  it("lists only paid reservations, across pages, with refund state", async () => {
    const stripe = fakeRefundStripe(sessions, new Set(["pi_cs_3"]));
    const list = await listReservations(stripe, "2026-12-01");
    expect(list.map((r) => [r.sessionId, r.refunded])).toEqual([
      ["cs_1", false],
      ["cs_2", false],
      ["cs_3", true],
    ]);
    expect(vi.mocked(stripe.checkout.sessions.list).mock.calls.length).toBe(3);
    expect(vi.mocked(stripe.checkout.sessions.list).mock.calls[0]![0].created.gte).toBe(Date.parse("2026-12-01T00:00:00Z") / 1000);
  });

  it("dry run refunds nothing and masks emails", async () => {
    const stripe = fakeRefundStripe(sessions);
    const log: string[] = [];
    const res = await refundReservations(stripe, { apply: false, since: "2026-12-01", log: (l) => log.push(l) });
    expect(res.refunded).toHaveLength(0);
    expect(stripe.refunds.create).not.toHaveBeenCalled();
    const text = log.join("\n");
    expect(text).toContain("al***@example.com");
    expect(text).not.toContain("alice@example.com");
    expect(text).toContain("3 payment(s) totalling 15.00 would be refunded");
  });

  it("--apply refunds each unrefunded one once, with an idempotency key, and a rerun refunds nothing", async () => {
    const stripe = fakeRefundStripe(sessions, new Set(["pi_cs_3"]));
    const res = await refundReservations(stripe, { apply: true, since: "2026-12-01", log: () => {} });
    expect(res.refunded.map((r) => r.sessionId)).toEqual(["cs_1", "cs_2"]);
    expect(res.skipped).toEqual([{ sessionId: "cs_3", reason: "already refunded" }]);
    const calls = vi.mocked(stripe.refunds.create).mock.calls;
    expect(calls.map((c) => [c[0].payment_intent, c[0].reason, c[1].idempotencyKey])).toEqual([
      ["pi_cs_1", "requested_by_customer", "breakdate-reservation-refund-pi_cs_1"],
      ["pi_cs_2", "requested_by_customer", "breakdate-reservation-refund-pi_cs_2"],
    ]);
    const again = await refundReservations(stripe, { apply: true, since: "2026-12-01", log: () => {} });
    expect(again.refunded).toHaveLength(0);
  });

  it("--only refunds just one person", async () => {
    const stripe = fakeRefundStripe(sessions);
    const res = await refundReservations(stripe, { apply: true, since: "2026-12-01", only: "pi_cs_2", log: () => {} });
    expect(res.refunded.map((r) => r.sessionId)).toEqual(["cs_2"]);
  });

  it("masks emails", () => {
    expect(maskEmail("alice@example.com")).toBe("al***@example.com");
    expect(maskEmail("a@example.com")).toBe("a***@example.com");
    expect(maskEmail(null)).toBe("(no email)");
  });
});

describe("build-report-example", () => {
  it("lib/reports/example-files.ts matches the CLI fixtures (run the script again if this fails)", async () => {
    const { readFile } = await import("node:fs/promises");
    const { OUTPUT_FILE, renderExampleModule } = await import("./build-report-example");
    expect(await readFile(OUTPUT_FILE, "utf8")).toBe(await renderExampleModule());
  });
});
