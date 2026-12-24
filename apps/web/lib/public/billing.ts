// Safe reads of billing numbers for public pages. Owner: web-public.
// Rule: show a real number or nothing. Any failure returns null and the page leaves the number out.
import "server-only";
import { foundingCouponId } from "@/lib/billing/config";
import { foundingSeatsLeft, reservationCount } from "@/lib/billing/founding";
import { env } from "@/lib/env";
import { FOUNDING } from "@/lib/site";

/**
 * Longest a public page waits for a count. A database that is waking up (Neon scales to zero)
 * must not hold a page back: past this, the page renders without the number.
 */
export const BILLING_READ_TIMEOUT_MS = 1500;

function wholeNumber(n: unknown, max = Number.MAX_SAFE_INTEGER): number | null {
  return typeof n === "number" && Number.isInteger(n) && n >= 0 && n <= max ? n : null;
}

/** Resolves like `p`, or rejects after `ms`. The timer never keeps the process alive. */
function withTimeout<T>(p: Promise<T>, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error("billing read timed out")), ms);
    if (typeof timer === "object" && timer && "unref" in timer) timer.unref();
  });
  return Promise.race([p, timeout]).finally(() => clearTimeout(timer));
}

/**
 * Founding seats left (0 to 50) while the founding offer is real, else null.
 *
 * The offer is real only when checkout can apply it: STRIPE_COUPON_FOUNDING is set (see
 * foundingOffer in lib/billing/checkout.ts) and the seat count can be read. Founding seats count every
 * founding subscription that ever went live, so the number only goes down. Null means
 * "do not show the founding price": a page must never promise $19 that checkout would not charge.
 */
export async function getFoundingSeatsLeft(timeoutMs = BILLING_READ_TIMEOUT_MS): Promise<number | null> {
  try {
    if (!foundingCouponId()) return null;
    return wholeNumber(await withTimeout(foundingSeatsLeft(), timeoutMs), FOUNDING.seats);
  } catch {
    return null;
  }
}

/**
 * True when the founding coupon is set up (STRIPE_COUPON_FOUNDING). For static pages that cannot
 * read the seat count, such as /faq, which then says "while founding seats last". Never throws.
 */
export function foundingOfferSetUp(): boolean {
  try {
    return Boolean(foundingCouponId());
  } catch {
    return false;
  }
}

/** True when the founding line should show: the offer is real and a seat is left. */
export function foundingOpen(left: number | null): left is number {
  return left !== null && left > 0;
}

/** Paid, unrefunded licence-keys reservations (counted by the billing area), or null if unknown. */
export async function getReservationCount(timeoutMs = BILLING_READ_TIMEOUT_MS): Promise<number | null> {
  try {
    return wholeNumber(await withTimeout(reservationCount(), timeoutMs));
  } catch {
    return null;
  }
}

/** SUPPORT_EMAIL if set and valid, else undefined. Never throws. */
export function supportEmail(): string | undefined {
  try {
    return env().SUPPORT_EMAIL;
  } catch {
    return undefined;
  }
}
