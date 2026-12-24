// Founding price seats. Owner: web-billing-reports.
//
// The first 50 Care customers pay $19/month for life. A seat is taken the first time a Care
// subscription is live (active, trialing or past_due) on the founding price, and it stays taken
// when that customer cancels or moves to Agency. So seats only ever go down, like Stripe's own
// redemption counter on the founding coupon (max 50 redemptions, never goes back down). Seats are
// counted per subscription, as Stripe counts redemptions.
//
// Stripe can still refuse the coupon while this count says a seat is left (for example a
// subscription that redeemed the coupon but never got paid). Checkout then stops and says so
// inline before charging $29 (foundingOffer in lib/billing/checkout.ts).
import "server-only";
import { and, count, eq, inArray, isNotNull, or } from "drizzle-orm";
import { getDb } from "@/lib/db";
import { purchases, subscriptions } from "@/lib/db/schema";
import { FOUNDING } from "@/lib/site";
import { ACTIVE_STATUSES } from "./limits";

/** Founding seats taken: subscriptions that were live on the founding price at least once, whatever their status now. */
export async function foundingSeatsTaken(): Promise<number> {
  const [row] = await getDb()
    .select({ n: count() })
    .from(subscriptions)
    .where(
      or(
        isNotNull(subscriptions.foundingClaimedAt),
        // Rows written before founding_claimed_at existed.
        and(eq(subscriptions.founding, true), inArray(subscriptions.status, [...ACTIVE_STATUSES])),
      ),
    );
  return row?.n ?? 0;
}

/** 50 minus the seats ever taken, never below 0. */
export async function foundingSeatsLeft(): Promise<number> {
  return Math.max(0, FOUNDING.seats - (await foundingSeatsTaken()));
}

/**
 * Paid licence-key reservations that have not been refunded. The /licence-keys page shows this
 * against the "10 by 25 Jan" test.
 */
export async function reservationCount(): Promise<number> {
  const [row] = await getDb()
    .select({ n: count() })
    .from(purchases)
    .where(and(eq(purchases.kind, "reservation"), eq(purchases.status, "paid")));
  return row?.n ?? 0;
}
