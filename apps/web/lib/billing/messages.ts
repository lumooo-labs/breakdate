// Fixed messages for billing errors. Owner: web-billing-reports.
// Routes redirect with ?error=<code>; pages show only these texts, never text from the URL.
import "server-only";
import { formatUsd, PLANS } from "@/lib/site";
import { notConfiguredMessage, type BillingAction } from "./config";

export const BILLING_ERRORS = {
  "not-configured": "You cannot buy a plan here right now. Everything on the Free plan works.",
  "bad-plan": "Pick Care, Agency or Fix-now.",
  "already-subscribed": "You already have a plan. To switch between Care and Agency, or to cancel, use Manage billing.",
  "plan-covers-private": "Your plan already covers private repos, so you do not need a Fix-now pass.",
  "founding-gone": `The founding seats are gone. ${PLANS.care.name} is ${formatUsd(PLANS.care.priceUsd)} a month. Nothing was charged.`,
  "bad-repo": "Enter the repo as owner/name, for example acme/shop.",
  "no-customer": "You have no billing account yet. Pick a plan first.",
  "stripe-error": "Stripe did not answer as expected. Nothing was charged. Please try again in a minute.",
  "rate-limited": "Too many tries. Please wait a few minutes and try again.",
  forbidden: "That request did not come from this site. Please use the buttons on this page.",
  unauthorized: "Please sign in first.",
} as const;

export type BillingErrorCode = keyof typeof BILLING_ERRORS;

export function isBillingErrorCode(code: unknown): code is BillingErrorCode {
  return typeof code === "string" && Object.prototype.hasOwnProperty.call(BILLING_ERRORS, code);
}

const ACTIONS: readonly BillingAction[] = ["care", "agency", "fixnow", "reservation", "portal"];

/** The message for an ?error= code, or null for unknown codes. `action` refines "not-configured". */
export function billingErrorMessage(code: unknown, action?: unknown): string | null {
  if (!isBillingErrorCode(code)) return null;
  if (code === "not-configured" && typeof action === "string" && (ACTIONS as readonly string[]).includes(action)) {
    return notConfiguredMessage(action as BillingAction);
  }
  return BILLING_ERRORS[code];
}
