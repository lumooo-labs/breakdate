// The four plans side by side. Prices and limits come from lib/site.ts.
// Owner: web-public. Pass the founding count in; the only billing read here is whether a plan can be sold. Other pages use
// the one-line PlanSummary.
// Care and Agency buttons start checkout. The Fix-now button goes to /app/billing?plan=fixnow first,
// where the buyer picks the repo and sees the free counts-only check before paying.
import { ButtonLink } from "@/components/ui/Button";
import { FOUNDING, formatUsd, PLANS, type Plan } from "@/lib/site";
import { onSale } from "@/lib/billing/config";
import { NotOnSale, PlanButton } from "./PlanButton";
import styles from "./PlanCards.module.css";

/** Where the Fix-now button goes: sign in if needed, pick the repo, see the counts, then pay. */
export const FIXNOW_START = "/app/billing?plan=fixnow";

function Price({ plan }: { plan: Plan }) {
  if (plan.priceUsd === 0) return <p className={styles.price}>$0</p>;
  return (
    <p className={styles.price}>
      ${plan.priceUsd}
      <span className={styles.per}>{plan.interval === "month" ? " a month" : " once"}</span>
    </p>
  );
}

export interface PlanCardsProps {
  /**
   * Founding seats left while the offer is real (lib/public/billing.ts getFoundingSeatsLeft), or
   * null when it is not set up or the count is unknown. The founding price shows only for a number
   * above 0, so a page never promises a price checkout would not charge.
   */
  foundingLeft: number | null;
  headingLevel?: 2 | 3;
}

export function PlanCards({ foundingLeft, headingLevel = 2 }: PlanCardsProps) {
  const H = `h${headingLevel}` as const;
  const { free, care, agency, fixnow } = PLANS;
  const foundingOpen = foundingLeft !== null && foundingLeft > 0;
  return (
    <div className={styles.grid}>
      <section className={styles.plan} aria-labelledby="plan-free">
        <H id="plan-free" className={styles.name}>
          {free.name}
        </H>
        <Price plan={free} />
        <p className={styles.summary}>{free.summary}</p>
        <ul className={styles.features}>
          {free.features.map((f) => (
            <li key={f}>{f}</li>
          ))}
        </ul>
        <div className={styles.action}>
          <ButtonLink href="/check" variant="secondary" fullWidth>
            Check a repo
          </ButtonLink>
        </div>
      </section>

      <section className={`${styles.plan} ${styles.featured} on-ink`} aria-labelledby="plan-care">
        <H id="plan-care" className={styles.name}>
          {care.name}
        </H>
        <Price plan={care} />
        {foundingOpen && (
          <p className={styles.founding}>
            Founding price: ${FOUNDING.priceUsd} a month for life for the first {FOUNDING.seats} customers. {foundingLeft} of{" "}
            {FOUNDING.seats} seats left.
          </p>
        )}
        <p className={styles.summary}>{care.summary}</p>
        <ul className={styles.features}>
          {care.features.map((f) => (
            <li key={f}>{f}</li>
          ))}
        </ul>
        <p className={styles.note}>A project is one repo. Connect only the repos that call an AI model, not every repo a client has.</p>
        <p className={styles.note}>One GitHub login per plan.</p>
        <p className={styles.note}>
          <a href="/r/example">See an example report</a>
        </p>
        <div className={styles.action}>
          <PlanButton plan="care" variant="primary">
            {`Start ${care.name}`}
          </PlanButton>
        </div>
      </section>

      <section className={styles.plan} aria-labelledby="plan-agency">
        <H id="plan-agency" className={styles.name}>
          {agency.name}
        </H>
        <Price plan={agency} />
        <p className={styles.summary}>{agency.summary}</p>
        <ul className={styles.features}>
          {agency.features.map((f) => (
            <li key={f}>{f}</li>
          ))}
        </ul>
        <p className={styles.note}>One GitHub login per plan.</p>
        <p className={styles.note}>
          <a href="/r/example/white-label">See an example white-label report</a>
        </p>
        <div className={styles.action}>
          <PlanButton plan="agency">{`Start ${agency.name}`}</PlanButton>
        </div>
      </section>

      <section className={`${styles.plan} ${styles.once}`} aria-labelledby="plan-fixnow">
        <div>
          <H id="plan-fixnow" className={styles.name}>
            {fixnow.name}
          </H>
          <Price plan={fixnow} />
          <p className={styles.summary}>{fixnow.summary}</p>
        </div>
        <div>
          <ul className={styles.features}>
            {fixnow.features.map((f) => (
              <li key={f}>{f}</li>
            ))}
          </ul>
          {foundingOpen && FOUNDING.priceUsd === fixnow.priceUsd && (
            <p className={styles.note}>
              Pay once, no subscription. For the same ${FOUNDING.priceUsd}, a month of founding {care.name} covers {care.projects} projects
              instead of 1, private repos included, and you can cancel any time.
            </p>
          )}
        </div>
        <div>
          <p className={styles.note}>
            See what it can fix first, free. Install the app on the repo and Breakdate shows how many lines it can change safely. Pay{" "}
            {formatUsd(fixnow.priceUsd)} only if you want the pull request.
          </p>
          {onSale("fixnow") ? (
            <ButtonLink href={FIXNOW_START} variant="secondary" fullWidth>
              {`Buy ${fixnow.name} for ${formatUsd(fixnow.priceUsd)}`}
            </ButtonLink>
          ) : (
            <NotOnSale />
          )}
          <p className={styles.note}>
            If {fixnow.name} cannot scan or fix your repo, ask within {fixnow.days} days for a full refund.
          </p>
        </div>
      </section>
    </div>
  );
}
