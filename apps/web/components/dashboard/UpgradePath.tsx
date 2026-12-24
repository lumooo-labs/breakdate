// What to buy when a plan limit blocks an action. Prices come from lib/site.ts. Owner: web-dashboard.
import { ButtonLink } from "@/components/ui/Button";
import { FOUNDING, formatPlanPrice, formatUsd, PLANS } from "@/lib/site";
import styles from "./dashboard.module.css";

/** foundingOpen: founding seats are left (lib/billing/founding.ts). The founding line shows only then. */
export function UpgradePath({ privateRepo = false, foundingOpen = false }: { privateRepo?: boolean; foundingOpen?: boolean }) {
  const { care, agency, fixnow } = PLANS;
  return (
    <div className={styles.inlineForm}>
      <ul className={styles.list}>
        <li>
          {care.name}, {formatPlanPrice(care)}: {care.projects} projects, private repos included.
          {foundingOpen && ` The first ${FOUNDING.seats} ${care.name} customers pay ${formatUsd(FOUNDING.priceUsd)}/month for life.`}
        </li>
        <li>
          {agency.name}, {formatPlanPrice(agency)}: {agency.projects} projects and white-label client reports.
        </li>
        {privateRepo && (
          <li>
            {fixnow.name}, {formatPlanPrice(fixnow)}: one private repo, a full scan and a fix pull request, for {fixnow.days} days.
          </li>
        )}
      </ul>
      <p className={styles.sub}>A project is one repo. Connect only the repos that call an AI model.</p>
      <div className={styles.actions}>
        <ButtonLink href="/app/billing" size="sm">
          See plans and upgrade
        </ButtonLink>
        <ButtonLink href="/pricing" size="sm" variant="ghost">
          Compare plans
        </ButtonLink>
      </div>
    </div>
  );
}
