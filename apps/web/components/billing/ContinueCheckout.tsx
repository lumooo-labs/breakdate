// One "Continue to checkout" button for the plan someone picked before signing in (or before being
// told the founding seats are gone). A plain form post: works without JavaScript.
// Owner: web-billing-reports. Prices come from lib/site.ts.
// Fix-now leads with the free counts-only check on /app/projects/new (pick the repo, see how many
// lines Breakdate can change), so nobody pays $19 for a pull request that would hold no edit. Paying
// first stays as the second choice, for a buyer who already ran npx breakdate fix.
import { Button, ButtonLink } from "@/components/ui/Button";
import { Card } from "@/components/ui/Card";
import { FULL_PRICE_FIELD } from "@/lib/billing/fields";
import { FOUNDING, formatPlanPrice, formatUsd, PLANS } from "@/lib/site";
import styles from "./billing.module.css";

export interface ContinueCheckoutProps {
  plan: "care" | "agency" | "fixnow";
  /** Founding seats left, or null when the founding price is not on offer. Care only. */
  foundingSeatsLeft: number | null;
  /** Go on at the normal Care price (the founding seats are gone). */
  fullPrice?: boolean;
}

/** "Care, $19/month for life", "Agency, $79/month", "Fix-now, $19 once". */
export function continueLabel(plan: ContinueCheckoutProps["plan"], foundingSeatsLeft: number | null, fullPrice = false): string {
  const p = PLANS[plan];
  const founding = plan === FOUNDING.plan && !fullPrice && foundingSeatsLeft !== null && foundingSeatsLeft > 0;
  return founding ? `${p.name}, ${formatUsd(FOUNDING.priceUsd)}/month for life` : `${p.name}, ${formatPlanPrice(p)}`;
}

/** The free counts-only check for Fix-now buyers: /app/projects/new with the Fix-now note. */
export const FIXNOW_CHECK_PATH = "/app/projects/new?plan=fixnow";

export function ContinueCheckout({ plan, foundingSeatsLeft, fullPrice = false }: ContinueCheckoutProps) {
  const label = continueLabel(plan, foundingSeatsLeft, fullPrice);
  if (plan === "fixnow") {
    return (
      <section className={styles.section} aria-labelledby="continue">
        <h2 id="continue">Your pick</h2>
        <Card>
          <div className={styles.inlineForm}>
            <p className={styles.small}>Pick the repo first. You see the counts before you pay.</p>
            <div>
              <ButtonLink href={FIXNOW_CHECK_PATH} variant="primary">
                Pick the repo and see the counts
              </ButtonLink>
            </div>
          </div>
          <form method="post" action="/api/billing/checkout" className={styles.inlineForm}>
            <input type="hidden" name="plan" value={plan} />
            <div>
              <Button type="submit" variant="secondary">
                Pay first, pick the repo later: {label}
              </Button>
            </div>
          </form>
        </Card>
      </section>
    );
  }
  const after = "Stripe shows the price again before you pay. Cancel any time in Manage billing.";
  return (
    <section className={styles.section} aria-labelledby="continue">
      <h2 id="continue">Your pick</h2>
      <Card>
        <form method="post" action="/api/billing/checkout" className={styles.inlineForm}>
          <input type="hidden" name="plan" value={plan} />
          {fullPrice && plan === "care" && <input type="hidden" name={FULL_PRICE_FIELD} value="1" />}
          <p className={styles.small}>{after}</p>
          <div>
            <Button type="submit" variant="primary">
              Continue to checkout: {label}
            </Button>
          </div>
        </form>
      </Card>
    </section>
  );
}
