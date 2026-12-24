// Plan cards with plain HTML form posts to /api/billing/checkout (work without JavaScript).
// Prices come from lib/site.ts. Owner: web-billing-reports.
import Link from "next/link";
import type { ReactNode } from "react";
import { Button } from "@/components/ui/Button";
import { TextField } from "@/components/ui/Field";
import { FOUNDING, formatPlanPrice, formatUsd, PLANS } from "@/lib/site";
import { FULL_PRICE_FIELD } from "@/lib/billing/fields";
import styles from "./billing.module.css";

export interface PlanChoicesProps {
  /** The user has a live Care or Agency subscription: switching happens in the portal. */
  subscribed: boolean;
  /** The plan already covers private repos (no Fix-now needed). */
  privateRepos: boolean;
  /** Founding seats left, or null if the founding price is not on offer right now. */
  foundingSeatsLeft: number | null;
  /** Which checkouts can start (Stripe settings present). */
  available: { care: boolean; agency: boolean; fixnow: boolean };
  /**
   * The buyer was told the founding seats are gone: the Care form goes on at the normal price
   * instead of stopping again.
   */
  fullPrice?: boolean;
}

function CheckoutForm({ plan, label, disabled, children }: { plan: string; label: string; disabled: boolean; children?: ReactNode }) {
  return (
    <form method="post" action="/api/billing/checkout" className={styles.inlineForm}>
      <input type="hidden" name="plan" value={plan} />
      {children}
      <div>
        <Button type="submit" variant={plan === "care" ? "primary" : "secondary"} disabled={disabled}>
          {label}
        </Button>
      </div>
    </form>
  );
}

export function PlanChoices({ subscribed, privateRepos, foundingSeatsLeft, available, fullPrice = false }: PlanChoicesProps) {
  const { care, agency, fixnow } = PLANS;
  const founding = !fullPrice && foundingSeatsLeft !== null && foundingSeatsLeft > 0;
  return (
    <div className={styles.plans}>
      {!subscribed && (
        <>
          <article className={styles.plan} aria-labelledby="plan-care">
            <h3 id="plan-care">{care.name}</h3>
            <p className={styles.planPrice}>
              {founding ? (
                <>
                  {formatUsd(FOUNDING.priceUsd)}/month for life
                  <span className={styles.was}>
                    <span className="visually-hidden">instead of </span>
                    {formatPlanPrice(care)}
                  </span>
                </>
              ) : (
                formatPlanPrice(care)
              )}
            </p>
            {founding && (
              <p className={styles.small}>
                Founding price for the first {FOUNDING.seats} {care.name} customers. {foundingSeatsLeft} of {FOUNDING.seats} seats left.
              </p>
            )}
            <ul className={styles.features}>
              {care.features.map((f) => (
                <li key={f}>{f}</li>
              ))}
            </ul>
            <CheckoutForm plan="care" label={`Choose ${care.name}`} disabled={!available.care}>
              {fullPrice && <input type="hidden" name={FULL_PRICE_FIELD} value="1" />}
            </CheckoutForm>
          </article>
          <article className={styles.plan} aria-labelledby="plan-agency">
            <h3 id="plan-agency">{agency.name}</h3>
            <p className={styles.planPrice}>{formatPlanPrice(agency)}</p>
            <ul className={styles.features}>
              {agency.features.map((f) => (
                <li key={f}>{f}</li>
              ))}
            </ul>
            <CheckoutForm plan="agency" label={`Choose ${agency.name}`} disabled={!available.agency} />
          </article>
        </>
      )}
      {!privateRepos && (
        <article className={styles.plan} aria-labelledby="plan-fixnow">
          <h3 id="plan-fixnow">{fixnow.name}</h3>
          <p className={styles.planPrice}>{formatPlanPrice(fixnow)}</p>
          {founding && FOUNDING.priceUsd === fixnow.priceUsd && (
            <p className={styles.small}>
              Pay once, no subscription. For the same ${FOUNDING.priceUsd}, a month of founding {care.name} covers {care.projects} projects
              instead of {fixnow.projects}, private repos included, and you can cancel any time.
            </p>
          )}
          <ul className={styles.features}>
            {fixnow.features.map((f) => (
              <li key={f}>{f}</li>
            ))}
          </ul>
          <p className={styles.small}>
            Not sure it can fix your repo? <Link href="/app/projects/new?plan=fixnow">Check it first, free</Link>: you see how many lines
            Breakdate can change before you pay.
          </p>
          <CheckoutForm plan="fixnow" label={`Buy ${fixnow.name}, ${formatPlanPrice(fixnow)}`} disabled={!available.fixnow}>
            <TextField
              id="fixnow-repo"
              name="repo"
              label="Private repo"
              optional
              hint="owner/name. You can also pick it after paying."
              autoComplete="off"
              spellCheck={false}
            />
          </CheckoutForm>
        </article>
      )}
    </div>
  );
}
