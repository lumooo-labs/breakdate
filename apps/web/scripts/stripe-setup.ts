// Create Breakdate's Stripe products, prices and founding coupon, then print the env values.
// Owner: web-billing-reports. Run it with your own key. Licence: AGPL-3.0-only.
//
//   node --env-file=apps/web/.env.local apps/web/scripts/stripe-setup.ts           # dry run (default)
//   node --env-file=apps/web/.env.local apps/web/scripts/stripe-setup.ts --apply   # create what is missing
//
// - Dry run reads only (with a key) or prints the plan (without one). It never creates anything.
// - Idempotent: prices are found by lookup_key and the coupon by its fixed id, so a second --apply
//   creates nothing. A price that exists with a different amount stops the run instead of being reused.
// - Prints price ids and the coupon id (not secrets). Never prints the API key or any secret.
// - Refuses to run under a test runner. Tests import the functions with a fake client.
// Self-contained on purpose: Node runs this file directly (type stripping), with no build step.
import { pathToFileURL } from "node:url";
import Stripe from "stripe";

export interface CatalogItem {
  key: "care" | "agency" | "fixnow" | "reservation";
  envVar: string;
  product: string;
  description: string;
  /** US cents. */
  unitAmount: number;
  interval: "month" | null;
  lookupKey: string;
}

/** Same prices as lib/site.ts: Care $29/mo, Agency $79/mo, Fix-now $19 once, reservation $5 once. */
export const CATALOG: readonly CatalogItem[] = [
  {
    key: "care",
    envVar: "STRIPE_PRICE_CARE",
    product: "Breakdate Care",
    description: "10 projects including private repos, and client reports with Breakdate branding.",
    unitAmount: 2900,
    interval: "month",
    lookupKey: "breakdate_care_monthly",
  },
  {
    key: "agency",
    envVar: "STRIPE_PRICE_AGENCY",
    product: "Breakdate Agency",
    description: "50 projects including private repos, and white-label client reports.",
    unitAmount: 7900,
    interval: "month",
    lookupKey: "breakdate_agency_monthly",
  },
  {
    key: "fixnow",
    envVar: "STRIPE_PRICE_FIXNOW",
    product: "Breakdate Fix-now",
    description: "One private repo: a full scan and a fix pull request, for 30 days.",
    unitAmount: 1900,
    interval: null,
    lookupKey: "breakdate_fixnow_once",
  },
  {
    key: "reservation",
    envVar: "STRIPE_PRICE_RESERVATION",
    product: "Breakdate licence key reservation",
    description: "Refundable reservation for Breakdate licence keys.",
    unitAmount: 500,
    interval: null,
    lookupKey: "breakdate_licence_key_reservation",
  },
];

/** $10 off Care forever, so the first 50 Care customers pay $19/month for life. */
export const FOUNDING_COUPON = {
  id: "breakdate-founding",
  envVar: "STRIPE_COUPON_FOUNDING",
  name: "Founding price",
  amountOff: 1000,
  currency: "usd",
  maxRedemptions: 50,
} as const;

/** The subset of the Stripe SDK this script uses. */
export interface SetupStripe {
  prices: {
    list(params: { lookup_keys: string[]; limit: number }): Promise<{
      data: { id: string; lookup_key: string | null; unit_amount: number | null; currency: string; recurring: { interval: string } | null; product: string | { id: string } }[];
    }>;
    create(
      params: {
        product: string;
        unit_amount: number;
        currency: string;
        lookup_key: string;
        nickname: string;
        recurring?: { interval: "month" };
      },
      options?: { idempotencyKey?: string },
    ): Promise<{ id: string }>;
  };
  products: {
    create(params: { name: string; description: string; metadata: Record<string, string> }, options?: { idempotencyKey?: string }): Promise<{ id: string }>;
  };
  coupons: {
    retrieve(id: string): Promise<{ id: string; amount_off: number | null; currency: string | null; duration: string; max_redemptions: number | null; valid: boolean }>;
    create(
      params: {
        id: string;
        name: string;
        amount_off: number;
        currency: string;
        duration: "forever";
        max_redemptions: number;
        applies_to: { products: string[] };
        metadata: Record<string, string>;
      },
      options?: { idempotencyKey?: string },
    ): Promise<{ id: string }>;
  };
}

export interface SetupResult {
  /** Env lines to paste into apps/web/.env.local or the host. */
  env: Record<string, string>;
  /** What was (apply) or would be (dry run) created. */
  toCreate: string[];
  created: string[];
  problems: string[];
}

const money = (cents: number) => `$${(cents / 100).toFixed(cents % 100 === 0 ? 0 : 2)}`;
const describe = (i: CatalogItem) => `${i.product}: ${money(i.unitAmount)}${i.interval ? `/${i.interval}` : " once"} (lookup key ${i.lookupKey})`;

function isMissing(err: unknown): boolean {
  const e = err as { statusCode?: number; code?: string } | null;
  return Boolean(e && (e.statusCode === 404 || e.code === "resource_missing"));
}

/** Look up what exists, then create what is missing when apply is true. */
export async function runSetup(stripe: SetupStripe | null, opts: { apply: boolean; log?: (line: string) => void }): Promise<SetupResult> {
  const log = opts.log ?? ((l: string) => console.log(l));
  const result: SetupResult = { env: {}, toCreate: [], created: [], problems: [] };

  if (!stripe) {
    log("No STRIPE_SECRET_KEY set, so nothing was read from Stripe. This is what --apply would create:");
    for (const item of CATALOG) result.toCreate.push(describe(item));
    result.toCreate.push(`Coupon ${FOUNDING_COUPON.id}: ${money(FOUNDING_COUPON.amountOff)} off Care forever, at most ${FOUNDING_COUPON.maxRedemptions} redemptions`);
    for (const line of result.toCreate) log(`  - ${line}`);
    return result;
  }

  const found = await stripe.prices.list({ lookup_keys: CATALOG.map((c) => c.lookupKey), limit: 10 });
  const byKey = new Map(found.data.map((p) => [p.lookup_key, p]));
  const productIds: Partial<Record<CatalogItem["key"], string>> = {};
  const missing: CatalogItem[] = [];

  for (const item of CATALOG) {
    const price = byKey.get(item.lookupKey);
    if (!price) {
      missing.push(item);
      result.toCreate.push(describe(item));
      continue;
    }
    const interval = price.recurring?.interval ?? null;
    if (price.unit_amount !== item.unitAmount || price.currency !== "usd" || interval !== item.interval) {
      result.problems.push(
        `${item.lookupKey} exists as ${price.id} with a different amount or interval. Archive it in Stripe or fix it there, then run again.`,
      );
      continue;
    }
    result.env[item.envVar] = price.id;
    productIds[item.key] = typeof price.product === "string" ? price.product : price.product.id;
  }

  let couponExists = false;
  try {
    const c = await stripe.coupons.retrieve(FOUNDING_COUPON.id);
    couponExists = true;
    if (c.amount_off !== FOUNDING_COUPON.amountOff || c.currency !== FOUNDING_COUPON.currency || c.duration !== "forever") {
      result.problems.push(`Coupon ${FOUNDING_COUPON.id} exists with different terms. Delete it in Stripe or fix it there, then run again.`);
    } else {
      result.env[FOUNDING_COUPON.envVar] = c.id;
      if (!c.valid) log(`Note: coupon ${c.id} exists but Stripe marks it as no longer valid (used up or deleted).`);
    }
  } catch (err) {
    if (!isMissing(err)) throw err;
  }
  if (!couponExists) {
    result.toCreate.push(`Coupon ${FOUNDING_COUPON.id}: ${money(FOUNDING_COUPON.amountOff)} off Care forever, at most ${FOUNDING_COUPON.maxRedemptions} redemptions`);
  }

  if (result.problems.length > 0) {
    for (const p of result.problems) log(`Problem: ${p}`);
    log("Nothing was created.");
    return result;
  }

  if (!opts.apply) {
    if (result.toCreate.length === 0) log("Everything already exists in Stripe.");
    else {
      log("Dry run. Nothing was created. With --apply this would create:");
      for (const line of result.toCreate) log(`  - ${line}`);
    }
    return result;
  }

  for (const item of missing) {
    const product = await stripe.products.create(
      { name: item.product, description: item.description, metadata: { breakdate_key: item.key } },
      { idempotencyKey: `breakdate-setup-product-${item.key}-v1` },
    );
    const price = await stripe.prices.create(
      {
        product: product.id,
        unit_amount: item.unitAmount,
        currency: "usd",
        lookup_key: item.lookupKey,
        nickname: describe(item),
        ...(item.interval ? { recurring: { interval: item.interval } } : {}),
      },
      { idempotencyKey: `breakdate-setup-price-${item.key}-v1` },
    );
    productIds[item.key] = product.id;
    result.env[item.envVar] = price.id;
    result.created.push(describe(item));
  }

  if (!couponExists) {
    const careProduct = productIds.care;
    if (!careProduct) throw new Error("The Care product is missing, so the founding coupon cannot be limited to it.");
    const coupon = await stripe.coupons.create(
      {
        id: FOUNDING_COUPON.id,
        name: FOUNDING_COUPON.name,
        amount_off: FOUNDING_COUPON.amountOff,
        currency: FOUNDING_COUPON.currency,
        duration: "forever",
        max_redemptions: FOUNDING_COUPON.maxRedemptions,
        applies_to: { products: [careProduct] },
        metadata: { breakdate_key: "founding" },
      },
      { idempotencyKey: `breakdate-setup-coupon-founding-v1` },
    );
    result.env[FOUNDING_COUPON.envVar] = coupon.id;
    result.created.push(`Coupon ${coupon.id}`);
  }

  log(result.created.length ? `Created ${result.created.length} item(s):` : "Everything already existed. Nothing was created.");
  for (const line of result.created) log(`  - ${line}`);
  return result;
}

export function envBlock(env: Record<string, string>): string {
  const order = [...CATALOG.map((c) => c.envVar), FOUNDING_COUPON.envVar];
  return order.filter((k) => env[k]).map((k) => `${k}=${env[k]}`).join("\n");
}

const NEXT_STEPS = `Next steps in the Stripe dashboard (they need a person, and the webhook secret must not be printed here):
  1. Developers > Webhooks > Add endpoint: <your site>/api/stripe/webhook
     Events: checkout.session.completed, checkout.session.async_payment_succeeded,
     customer.subscription.created, customer.subscription.updated, customer.subscription.deleted,
     invoice.payment_failed, charge.refunded. API version: ${Stripe.API_VERSION}.
     Copy its signing secret into STRIPE_WEBHOOK_SECRET.
  2. Settings > Billing > Customer portal: allow cancelling, updating the card, invoice history,
     and switching between the Care and Agency prices.`;

async function main(): Promise<void> {
  if (process.env.VITEST || process.env.NODE_ENV === "test") {
    console.error("stripe-setup will not run under a test runner.");
    process.exitCode = 1;
    return;
  }
  const apply = process.argv.includes("--apply");
  const key = process.env.STRIPE_SECRET_KEY?.trim();
  if (key && !/^(sk|rk)_(test|live)_/.test(key)) {
    console.error("STRIPE_SECRET_KEY does not look like a Stripe secret or restricted key.");
    process.exitCode = 1;
    return;
  }
  if (apply && !key) {
    console.error("--apply needs STRIPE_SECRET_KEY. Try: node --env-file=apps/web/.env.local apps/web/scripts/stripe-setup.ts --apply");
    process.exitCode = 1;
    return;
  }
  if (key) console.log(`Using a ${/_live_/.test(key) ? "LIVE" : "test"} mode key.`);
  const stripe = key ? (new Stripe(key, { maxNetworkRetries: 2 }) as unknown as SetupStripe) : null;
  const result = await runSetup(stripe, { apply });
  if (result.problems.length > 0) {
    process.exitCode = 1;
    return;
  }
  const block = envBlock(result.env);
  if (block) console.log(`\nEnv values (not secrets):\n${block}`);
  if (key) console.log(`\n${NEXT_STEPS}`);
}

/** Remove anything shaped like a Stripe key or webhook secret from a message before printing it. */
export function redact(text: string): string {
  return text.replace(/\b(sk|rk|pk)_(test|live)_[A-Za-z0-9*]+/g, "[key hidden]").replace(/\bwhsec_[A-Za-z0-9*]+/g, "[secret hidden]");
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((err: unknown) => {
    const e = err as { type?: string; code?: string; message?: string };
    console.error(redact(`Stripe setup failed: ${e?.type ?? ""} ${e?.code ?? ""} ${e?.message ?? "unknown error"}`.trim()));
    process.exitCode = 1;
  });
}
