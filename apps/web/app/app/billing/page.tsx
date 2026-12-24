// /app/billing  Current plan, usage against limits, upgrades, Fix-now passes, Manage billing.
// Owner: web-billing-reports. No dark patterns: prices up front, cancel is one button away
// (Manage billing opens Stripe's portal). Errors from the billing routes show inline here.
import type { Metadata } from "next";
import Link from "next/link";
import { AttachRepoForm } from "@/components/billing/AttachRepoForm";
import { ContinueCheckout } from "@/components/billing/ContinueCheckout";
import { PlanChoices } from "@/components/billing/PlanChoices";
import styles from "@/components/billing/billing.module.css";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { Callout } from "@/components/ui/Callout";
import { Card } from "@/components/ui/Card";
import { requireUser } from "@/lib/auth";
import { checkoutPlanOf, getStripeCustomerId } from "@/lib/billing/checkout";
import { foundingCouponId, isConfigured, notConfiguredMessage, supportEmail } from "@/lib/billing/config";
import { foundingSeatsLeft } from "@/lib/billing/founding";
import { getEntitlements, getProjectUsage } from "@/lib/billing/limits";
import { billingErrorMessage } from "@/lib/billing/messages";
import { clientReportsText, passEndText, passUsedText, priceText, subscriptionStatusText } from "@/lib/billing/view";
import { attachRepoAction } from "./actions";

export const metadata: Metadata = { title: "Billing", robots: { index: false, follow: false } };
export const dynamic = "force-dynamic";

type SearchParams = Promise<Record<string, string | string[] | undefined>>;
const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);

async function seatsLeft(): Promise<number | null> {
  if (!foundingCouponId()) return null;
  try {
    return await foundingSeatsLeft();
  } catch {
    return null;
  }
}

function Meter({ used, limit }: { used: number; limit: number }) {
  const pct = Math.min(100, Math.round((used / Math.max(1, limit)) * 100));
  return (
    <span className={`${styles.meter} ${used >= limit ? styles.meterFull : ""}`} aria-hidden="true">
      <span style={{ width: `${pct}%` }} />
    </span>
  );
}

export default async function BillingPage({ searchParams }: { searchParams: SearchParams }) {
  const params = await searchParams;
  // The plan picked on /pricing survives sign-in: /api/billing/checkout sends signed-out buyers to
  // sign in with returnTo /app/billing?plan=<plan>.
  const picked = checkoutPlanOf(one(params.plan));
  const user = await requireUser({ returnTo: picked ? `/app/billing?plan=${picked}` : "/app/billing" });
  const [ent, usage, seats, customerId] = await Promise.all([
    getEntitlements(user.id),
    getProjectUsage(user.id),
    seatsLeft(),
    getStripeCustomerId(user.id),
  ]);
  const { plan, subscription } = ent;
  const hasBillingAccount = Boolean(subscription || customerId);
  const counted = plan.privateRepos ? usage.total : usage.public;
  const available = { care: isConfigured("care"), agency: isConfigured("agency"), fixnow: isConfigured("fixnow") };
  const anyAvailable = available.care || available.agency || available.fixnow;

  const errorCode = one(params.error);
  const error = billingErrorMessage(errorCode, one(params.plan));
  const checkout = one(params.checkout);
  const support = supportEmail();
  // Stripe refused the founding coupon: show Care at the normal price and let the buyer go on.
  const foundingGone = errorCode === "founding-gone";
  const cardSeats = foundingGone ? null : seats;
  const canBuy = (p: "care" | "agency" | "fixnow") => available[p] && (p === "fixnow" ? !plan.privateRepos : !subscription);
  const showContinue = Boolean(picked && !checkout && (!error || foundingGone) && canBuy(picked));
  const now = Date.now();
  const newPass = ent.fixNowPasses.find((p) => now - p.paidAt.getTime() < 3_600_000);

  return (
    <div className={`container ${styles.page}`}>
      <div className={styles.head}>
        <h1>Billing</h1>
        <p className={styles.lead}>Prices are shown before you pay. Cancel any time in Manage billing. Payments go through Stripe; Breakdate never sees your card.</p>
      </div>

      <div className={styles.messages}>
        {error &&
          (foundingGone ? (
            <Callout tone="warning" role="alert">
              {error}
            </Callout>
          ) : (
            <Callout tone="danger" role="alert" title="That did not work">
              {error}
            </Callout>
          ))}
        {checkout === "success" &&
          (subscription ? (
            <Callout tone="success" role="status" title="Thank you">
              Your {plan.name} plan is on.
            </Callout>
          ) : newPass ? (
            <Callout tone="success" role="status" title="Thank you">
              {newPass.repoFullName
                ? `Your Fix-now pass for ${newPass.repoFullName} is ready. Add the repo from Add project.`
                : "Your Fix-now pass is ready. Pick its private repo below, or add the repo from Add project."}
            </Callout>
          ) : (
            <Callout tone="success" role="status" title="Thank you">
              Your payment went to Stripe. Your plan shows here once Stripe confirms it, usually within a minute. Refresh the page to check.
            </Callout>
          ))}
        {checkout === "cancelled" && (
          <Callout tone="info" role="status">
            Checkout was cancelled. Nothing was charged.
          </Callout>
        )}
        {subscription?.lastPaymentFailedAt && subscription.status !== "active" && (
          <Callout tone="warning" role="alert" title="Payment failed">
            Your last payment did not go through. Stripe will try again. Update your card in Manage billing to keep your plan.
          </Callout>
        )}
        {!anyAvailable && !subscription && (
          <Callout tone="warning" title="Paid plans are not open yet">
            {notConfiguredMessage("care")}
          </Callout>
        )}
      </div>

      {showContinue && picked && <ContinueCheckout plan={picked} foundingSeatsLeft={cardSeats} fullPrice={foundingGone} />}

      <section className={styles.section} aria-labelledby="your-plan">
        <h2 id="your-plan">Your plan</h2>
        <Card>
          <div className={styles.planLine}>
            <span className={styles.planName}>{plan.name}</span>
            <span className={styles.price}>{priceText(plan, Boolean(subscription?.founding))}</span>
            {subscription?.founding && <Badge tone="accent">Founding customer</Badge>}
          </div>
          <p className={styles.status}>{subscriptionStatusText(subscription)}</p>
          <dl className={styles.ledger}>
            <div>
              <dt>{plan.privateRepos ? "Projects" : "Public repos"}</dt>
              <dd>
                {counted} of {plan.projects}
                <Meter used={counted} limit={plan.projects} />
              </dd>
            </div>
            <div>
              <dt>Private repos</dt>
              <dd>
                {plan.privateRepos
                  ? "Included"
                  : ent.fixNowPasses.length > 0
                    ? `${ent.fixNowPasses.length} Fix-now ${ent.fixNowPasses.length === 1 ? "pass" : "passes"}`
                    : "Not included"}
              </dd>
            </div>
            <div>
              <dt>Client reports</dt>
              <dd>{clientReportsText(plan.clientReports)}</dd>
            </div>
          </dl>
          {hasBillingAccount && (
            <div className={`${styles.actions} ${styles.manage}`}>
              <form method="post" action="/api/billing/portal">
                <Button type="submit" variant="secondary">
                  Manage billing
                </Button>
              </form>
              <p className={styles.small}>Cancel, change your card, switch plans or download invoices on Stripe&apos;s page.</p>
            </div>
          )}
        </Card>
      </section>

      {ent.fixNowPasses.length > 0 && (
        <section className={styles.section} aria-labelledby="passes">
          <h2 id="passes">Fix-now passes</h2>
          <ul className={styles.passes}>
            {ent.fixNowPasses.map((p) => (
              <li key={p.id} className={styles.pass}>
                <p>
                  <strong>{p.repoFullName ?? "No repo picked yet"}</strong> <span className={styles.small}>{passEndText(p.expiresAt)}</span>
                </p>
                {p.lockedAt ? (
                  <p className={styles.small}>In use since {passUsedText(p.lockedAt)}. A pass covers one private repo, so it stays with this one.</p>
                ) : (
                  <AttachRepoForm action={attachRepoAction} purchaseId={p.id} current={p.repoFullName} />
                )}
              </li>
            ))}
          </ul>
        </section>
      )}

      {(!subscription || !plan.privateRepos) && (
        <section className={styles.section} aria-labelledby="plans">
          <h2 id="plans">{subscription ? "Add a private repo" : "Plans"}</h2>
          {subscription && <p className={styles.small}>To switch between Care and Agency, use Manage billing.</p>}
          <PlanChoices
            subscribed={Boolean(subscription)}
            privateRepos={plan.privateRepos}
            foundingSeatsLeft={cardSeats}
            available={available}
            fullPrice={foundingGone}
          />
        </section>
      )}
      {subscription && plan.privateRepos && (
        <p className={styles.small}>To switch between Care and Agency, or to cancel, use Manage billing above.</p>
      )}

      <p className={styles.small}>
        Questions about a payment?{" "}
        {support ? (
          <>
            Email <a href={`mailto:${support}`}>{support}</a>.
          </>
        ) : (
          <>
            See the <Link href="/faq">FAQ</Link>.
          </>
        )}
      </p>
    </div>
  );
}
