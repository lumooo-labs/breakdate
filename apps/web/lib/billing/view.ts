// Plain-English lines for the billing page. Owner: web-billing-reports. Pure; unit tested.
// Billing dates come from Stripe through the webhook (they are the customer's own billing dates,
// not break dates, so they carry no dataset source).
import { formatDate } from "@breakdate/core";
import type { Subscription } from "@/lib/db/schema";
import { FOUNDING, formatPlanPrice, formatUsd, PLANS, type Plan } from "@/lib/site";

const iso = (d: Date | null | undefined) => (d ? formatDate(d.toISOString().slice(0, 10)) : null);

/** "$19/month (founding price, for life)" or "$29/month". */
export function priceText(plan: Plan, founding: boolean): string {
  if (founding && plan.id === FOUNDING.plan) return `${formatUsd(FOUNDING.priceUsd)}/month (founding price, for life)`;
  return formatPlanPrice(plan);
}

/** One or two short sentences about where the subscription stands. */
export function subscriptionStatusText(sub: Pick<Subscription, "status" | "currentPeriodEnd" | "cancelAtPeriodEnd" | "cancelAt"> | null): string {
  if (!sub) return `${PLANS.free.name} plan. Public repos only.`;
  const end = iso(sub.cancelAt ?? sub.currentPeriodEnd);
  const renew = iso(sub.currentPeriodEnd);
  if (sub.status === "past_due") return "Your last payment did not go through. Stripe is trying again. Update your card in Manage billing to keep the plan.";
  if (sub.cancelAtPeriodEnd) return end ? `Cancelled. The plan stays on until ${end}, and you will not be charged again.` : "Cancelled. You will not be charged again.";
  if (sub.status === "trialing") return renew ? `Trial. The first charge is on ${renew}.` : "Trial.";
  return renew ? `Active. Renews on ${renew}.` : "Active.";
}

/** "Ends 21 Jan 2027 (30 days left)" */
export function passEndText(expiresAt: Date | null, now: Date = new Date()): string {
  if (!expiresAt) return "";
  const days = Math.max(0, Math.ceil((expiresAt.getTime() - now.getTime()) / 86_400_000));
  return `Ends ${iso(expiresAt)} (${days === 1 ? "1 day" : `${days} days`} left)`;
}

/** "22 Dec 2026": the day a Fix-now pass was first used. */
export function passUsedText(lockedAt: Date): string {
  return iso(lockedAt) ?? "";
}

export function clientReportsText(kind: Plan["clientReports"]): string {
  if (kind === "white-label") return "White-label";
  if (kind === "branded") return "With Breakdate branding";
  return "Not included";
}
