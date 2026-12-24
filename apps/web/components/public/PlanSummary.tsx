// The plans in one line each, for pages that are not the pricing page. Owner: web-public.
// Prices and limits come from lib/site.ts. The founding price shows only for a known count above 0.
import { getFoundingSeatsLeft } from "@/lib/public/billing";
import { FOUNDING, PLANS } from "@/lib/site";
import styles from "./PlanSummary.module.css";

const ORDER = [PLANS.free, PLANS.care, PLANS.agency, PLANS.fixnow] as const;

export function PlanSummary({ foundingLeft }: { foundingLeft: number | null }) {
  const founding = foundingLeft !== null && foundingLeft > 0;
  return (
    <ul className={styles.list}>
      {ORDER.map((p) => (
        <li key={p.id} className={p.id === "care" ? styles.main : undefined}>
          <h3 className={styles.name}>{p.name}</h3>
          <p className={styles.price}>
            ${p.priceUsd}
            {p.interval && <span className={styles.per}>{p.interval === "month" ? " a month" : " once"}</span>}
          </p>
          <p className={styles.text}>{p.summary}</p>
          {p.id === "care" && founding && (
            <p className={styles.text}>
              Founding price: ${FOUNDING.priceUsd} a month for life. {foundingLeft} of {FOUNDING.seats} seats left.
            </p>
          )}
        </li>
      ))}
    </ul>
  );
}

/** Reads the founding count: wrap it in <Suspense> with a plain <PlanSummary foundingLeft={null} />. */
export async function LivePlanSummary() {
  return <PlanSummary foundingLeft={await getFoundingSeatsLeft()} />;
}
