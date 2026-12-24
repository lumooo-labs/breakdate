// The paid options under a public check result, and at the end of its findings and steps pages.
// Owner: web-checker. Server-safe: prices come from lib/site.ts, no billing reads (the founding price
// is left out here, because showing it needs a live seat count).
//
// Fix-now is offered only when the stored fix plan has at least one safe edit: elsewhere it would sell
// a list of manual steps. For this public repo the free pull request does
// the same, so the Fix-now line is about private repos.
import Link from "next/link";
import { formatPlanPrice, formatUsd, PLANS } from "@/lib/site";
import styles from "./checker.module.css";

/** True when Breakdate would change at least one line, so Fix-now has something to open. */
export function fixNowFits(edits: number | null | undefined): boolean {
  return typeof edits === "number" && edits > 0;
}

/** The two lines: Fix-now (only where it fits) and Care, with their links. */
export function PaidLines({ fixNow }: { fixNow: boolean }) {
  const { fixnow, care } = PLANS;
  return (
    <>
      {fixNow && (
        <p>
          Private repo? {fixnow.name} is {formatPlanPrice(fixnow)}: Breakdate opens a pull request for the lines it can change safely and
          lists the rest.
        </p>
      )}
      <p>
        Look after client apps? {care.name} is {formatUsd(care.priceUsd)} a month for {care.projects} repos, private ones included, with a
        weekly check and a monthly client report.
      </p>
      <ul className={styles.paidLinks}>
        {fixNow && (
          <li>
            <Link href="/pricing#plan-fixnow">See {fixnow.name}</Link>
          </li>
        )}
        <li>
          <a href="/r/example">See an example client report</a>
        </li>
      </ul>
    </>
  );
}

/** A plain section with the same lines, for the end of the findings and steps pages. */
export function PaidSection({ fixNow, id = "paid" }: { fixNow: boolean; id?: string }) {
  return (
    <section className={`${styles.section} ${styles.paid}`} aria-labelledby={`${id}-title`}>
      <h2 id={`${id}-title`}>Fix it or hand it off</h2>
      <div className={styles.paidBody}>
        <PaidLines fixNow={fixNow} />
      </div>
    </section>
  );
}
