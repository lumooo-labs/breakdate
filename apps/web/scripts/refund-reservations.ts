// List the $5 licence-key reservations and refund them. Owner: web-billing-reports. Licence: AGPL-3.0-only.
// Run it if fewer than 10 people reserve by 25 Jan 2027, or with
// --only to refund one person who asked.
//
//   node --env-file=apps/web/.env.local apps/web/scripts/refund-reservations.ts                 # dry run: list only
//   node --env-file=apps/web/.env.local apps/web/scripts/refund-reservations.ts --apply         # refund every paid one
//   node --env-file=apps/web/.env.local apps/web/scripts/refund-reservations.ts --only cs_... --apply   # one (session or pi_ id); without --apply a dry run
//   --since 2026-12-01   only reservations paid on or after this day (default 2026-12-01)
//
// - Reservations are Checkout Sessions with metadata kind=reservation (set by /api/billing/reserve).
// - Refunds use an idempotency key per payment, so running --apply twice never refunds twice.
//   Already refunded payments are skipped.
// - Emails are shown masked (ab***@example.com). The API key is never printed.
// - Refuses to run under a test runner. Tests import the functions with a fake client.
// The database row is marked refunded by the charge.refunded webhook, not by this script.
import { pathToFileURL } from "node:url";
import Stripe from "stripe";

export interface ReservationSession {
  id: string;
  created: number;
  payment_status: string;
  amount_total: number | null;
  currency: string | null;
  metadata: Record<string, string> | null;
  payment_intent: string | { id: string } | null;
  customer_details: { email: string | null } | null;
}

/** The subset of the Stripe SDK this script uses. */
export interface RefundStripe {
  checkout: {
    sessions: {
      list(params: { limit: number; status: "complete"; created: { gte: number }; starting_after?: string }): Promise<{ data: ReservationSession[]; has_more: boolean }>;
    };
  };
  paymentIntents: {
    retrieve(id: string, params: { expand: string[] }): Promise<{ id: string; amount_received: number; latest_charge: string | { amount_refunded: number; refunded: boolean } | null }>;
  };
  refunds: {
    create(
      params: { payment_intent: string; reason: "requested_by_customer"; metadata: Record<string, string> },
      options: { idempotencyKey: string },
    ): Promise<{ id: string; status: string | null }>;
  };
}

export interface Reservation {
  sessionId: string;
  paymentIntentId: string | null;
  paidOn: string;
  amount: number | null;
  currency: string | null;
  email: string | null;
  refunded: boolean;
}

export interface RefundResult {
  reservations: Reservation[];
  refunded: { sessionId: string; refundId: string }[];
  skipped: { sessionId: string; reason: string }[];
}

/** "ab***@example.com" */
export function maskEmail(email: string | null): string {
  if (!email) return "(no email)";
  const at = email.indexOf("@");
  if (at < 1) return "***";
  return `${email.slice(0, Math.min(2, at))}***${email.slice(at)}`;
}

const idOf = (v: string | { id: string } | null) => (typeof v === "string" ? v : (v?.id ?? null));

/** Every paid reservation created on or after `since` (ISO day), newest first, with refund state. */
export async function listReservations(stripe: RefundStripe, since: string): Promise<Reservation[]> {
  const gte = Math.floor(Date.parse(`${since}T00:00:00Z`) / 1000);
  if (!Number.isFinite(gte)) throw new Error(`--since must be a day like 2026-12-01, got "${since}".`);
  const out: Reservation[] = [];
  let startingAfter: string | undefined;
  for (let page = 0; page < 200; page++) {
    const res = await stripe.checkout.sessions.list({ limit: 100, status: "complete", created: { gte }, ...(startingAfter ? { starting_after: startingAfter } : {}) });
    for (const s of res.data) {
      if (s.metadata?.kind !== "reservation" || s.payment_status !== "paid") continue;
      const pi = idOf(s.payment_intent);
      let refunded = false;
      if (pi) {
        const intent = await stripe.paymentIntents.retrieve(pi, { expand: ["latest_charge"] });
        const charge = intent.latest_charge;
        refunded = typeof charge === "object" && charge !== null && (charge.refunded || charge.amount_refunded >= intent.amount_received);
      }
      out.push({
        sessionId: s.id,
        paymentIntentId: pi,
        paidOn: new Date(s.created * 1000).toISOString().slice(0, 10),
        amount: s.amount_total,
        currency: s.currency,
        email: s.customer_details?.email ?? null,
        refunded,
      });
    }
    if (!res.has_more || res.data.length === 0) break;
    startingAfter = res.data[res.data.length - 1]!.id;
  }
  return out;
}

/** Refund the reservations (all, or the one matching `only`). Dry run unless apply is true. */
export async function refundReservations(
  stripe: RefundStripe,
  opts: { apply: boolean; since: string; only?: string; log?: (line: string) => void },
): Promise<RefundResult> {
  const log = opts.log ?? ((l: string) => console.log(l));
  let reservations = await listReservations(stripe, opts.since);
  if (opts.only) reservations = reservations.filter((r) => r.sessionId === opts.only || r.paymentIntentId === opts.only);
  const result: RefundResult = { reservations, refunded: [], skipped: [] };

  const fmt = (r: Reservation) =>
    `${r.paidOn}  ${r.sessionId.slice(0, 24)}  ${maskEmail(r.email)}  ${r.amount !== null ? `${(r.amount / 100).toFixed(2)} ${(r.currency ?? "").toUpperCase()}` : "?"}  ${r.refunded ? "refunded" : "paid"}`;
  log(reservations.length ? `${reservations.length} reservation(s):` : opts.only ? `No paid reservation matches ${opts.only}.` : "No paid reservations found.");
  for (const r of reservations) log(`  ${fmt(r)}`);

  const toRefund = reservations.filter((r) => !r.refunded);
  for (const r of reservations) if (r.refunded) result.skipped.push({ sessionId: r.sessionId, reason: "already refunded" });
  const total = toRefund.reduce((n, r) => n + (r.amount ?? 0), 0);

  if (!opts.apply) {
    log(toRefund.length ? `Dry run. With --apply, ${toRefund.length} payment(s) totalling ${(total / 100).toFixed(2)} would be refunded.` : "Nothing to refund.");
    return result;
  }

  for (const r of toRefund) {
    if (!r.paymentIntentId) {
      result.skipped.push({ sessionId: r.sessionId, reason: "no payment intent" });
      continue;
    }
    const refund = await stripe.refunds.create(
      { payment_intent: r.paymentIntentId, reason: "requested_by_customer", metadata: { breakdate: "licence-key-reservation", checkout_session: r.sessionId } },
      { idempotencyKey: `breakdate-reservation-refund-${r.paymentIntentId}` },
    );
    result.refunded.push({ sessionId: r.sessionId, refundId: refund.id });
    log(`  refunded ${r.sessionId.slice(0, 24)} (${refund.status ?? "pending"})`);
  }
  log(`Refunded ${result.refunded.length} payment(s).`);
  return result;
}

function argValue(name: string): string | undefined {
  const i = process.argv.indexOf(name);
  return i >= 0 ? process.argv[i + 1] : undefined;
}

/** Remove anything shaped like a Stripe key or webhook secret from a message before printing it. */
export function redact(text: string): string {
  return text.replace(/\b(sk|rk|pk)_(test|live)_[A-Za-z0-9*]+/g, "[key hidden]").replace(/\bwhsec_[A-Za-z0-9*]+/g, "[secret hidden]");
}

async function main(): Promise<void> {
  if (process.env.VITEST || process.env.NODE_ENV === "test") {
    console.error("refund-reservations will not run under a test runner.");
    process.exitCode = 1;
    return;
  }
  const key = process.env.STRIPE_SECRET_KEY?.trim();
  if (!key || !/^(sk|rk)_(test|live)_/.test(key)) {
    console.error("Set STRIPE_SECRET_KEY (sk_... or rk_...). Try: node --env-file=apps/web/.env.local apps/web/scripts/refund-reservations.ts");
    process.exitCode = 1;
    return;
  }
  const only = argValue("--only");
  if (process.argv.includes("--only") && !only) {
    console.error("--only needs a Checkout Session id (cs_...) or a PaymentIntent id (pi_...).");
    process.exitCode = 1;
    return;
  }
  console.log(`Using a ${/_live_/.test(key) ? "LIVE" : "test"} mode key.`);
  const stripe = new Stripe(key, { maxNetworkRetries: 2 }) as unknown as RefundStripe;
  await refundReservations(stripe, { apply: process.argv.includes("--apply"), since: argValue("--since") ?? "2026-12-01", only });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((err: unknown) => {
    const e = err as { type?: string; code?: string; message?: string };
    console.error(redact(`Refund run failed: ${e?.type ?? ""} ${e?.code ?? ""} ${e?.message ?? "unknown error"}`.trim()));
    process.exitCode = 1;
  });
}
