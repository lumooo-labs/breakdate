// The paid offer on search landing pages (/models/[id] and /errors/*). Owner: web-offers-legal.
//
// Rules:
// - Pages place it after the free steps (the fix, the free check), never above them. It is a plain
//   section: no pop-up, no dialog, no script.
// - Prices come from lib/site.ts. The founding price shows only through the founding helpers in
//   lib/public/billing.ts: LivePrivateRepoBox reads the seats with getFoundingSeatsLeft, and the
//   line shows only when foundingOpen says a real seat is left.
// - Fix-now is offered only where Breakdate can change the code (the gpt-6-luna rule). Elsewhere a
//   pull request would hold none of the page's lines, so the box offers Care alone (see the note in
//   FixNowOffer.tsx and the Azure test in pages.test.tsx).
// - The no-terminal reader with a public repo is told the free dashboard does the same (PLANS.free:
//   up to 3 public repos, fix pull requests), so nobody pays $19 for what Free already does.
// - Links go to the plan cards on /pricing, whose buttons start checkout (signed-out buyers sign in
//   first and come back with the plan picked).
import Link from "next/link";
import { foundingOpen, getFoundingSeatsLeft } from "@/lib/public/billing";
import { FOUNDING, formatPlanPrice, formatUsd, PLANS, type Plan } from "@/lib/site";
import styles from "./PrivateRepoBox.module.css";

export interface PrivateRepoBoxProps {
  /** Unique on the page. The base of the heading id. */
  id: string;
  /** True where Breakdate can change the code for this page's model or error. */
  fixable: boolean;
  /** The model ID the page is about, if any. Used in the Care line where Breakdate cannot fix it. */
  subject?: string;
  /** Founding seats left (getFoundingSeatsLeft), or null when the offer is off or the count is unknown. */
  foundingLeft: number | null;
  headingLevel?: 2 | 3;
  /** Class for the outer element. Default: none. */
  className?: string;
}

/** "$29 a month", from the plan's own price. */
function monthly(plan: Plan): string {
  return `${formatUsd(plan.priceUsd)} a month`;
}

export function PrivateRepoBox({ id, fixable, subject, foundingLeft, headingLevel = 2, className }: PrivateRepoBoxProps) {
  const H = `h${headingLevel}` as const;
  const { fixnow, care, free } = PLANS;
  const title = fixable ? "No terminal, or a private repo?" : "Look after private repos or client apps?";
  const lines = subject ? (
    <>
      lists every line that uses <code>{subject}</code> with a written step
    </>
  ) : (
    "lists every affected line with a written step"
  );
  return (
    <section className={[styles.box, className].filter(Boolean).join(" ")} aria-labelledby={`${id}-title`}>
      <H id={`${id}-title`} className={styles.title}>
        {title}
      </H>
      {fixable ? (
        <>
          <p>
            If your code is in a private repo, {fixnow.name} is {formatPlanPrice(fixnow)}: a full scan of the repo and a fix pull request for
            the lines Breakdate can change safely, with written steps for the rest. No subscription. You review and merge the pull request.
            Access lasts {fixnow.days} days. You see how many lines Breakdate can change before you pay. For a public repo, the free dashboard
            opens the same pull request, for up to {free.projects} repos.
          </p>
          <p>
            Look after client apps? {care.name} is {monthly(care)} for {care.projects} projects, private repos included, with a weekly scan,
            email before each break date and a monthly client report.
          </p>
        </>
      ) : (
        <p>
          {care.name} is {monthly(care)} for {care.projects} projects, private repos included. The dashboard scans each repo every week, {lines},
          emails you before each break date, and writes a monthly report you can send your client.
        </p>
      )}
      {foundingOpen(foundingLeft) && (
        <p className={styles.founding}>
          Founding price: the first {FOUNDING.seats} {care.name} customers pay {formatUsd(FOUNDING.priceUsd)} a month for life. {foundingLeft}{" "}
          of {FOUNDING.seats} seats left.
        </p>
      )}
      <ul className={styles.links}>
        {fixable && (
          <li>
            <Link href="/pricing#plan-fixnow">{fixnow.name} on the pricing page</Link>
          </li>
        )}
        <li>
          <Link href="/pricing#plan-care">{care.name} on the pricing page</Link>
        </li>
        <li>
          <Link href="/for-freelancers">How it works for freelancers</Link>
        </li>
      </ul>
    </section>
  );
}

/**
 * PrivateRepoBox with the founding seats read from billing. Async server component: wrap it in
 * <Suspense> with a plain <PrivateRepoBox foundingLeft={null} /> fallback, so the database read
 * never holds back the page (the model and error pages do this).
 */
export async function LivePrivateRepoBox(props: Omit<PrivateRepoBoxProps, "foundingLeft">) {
  const foundingLeft = await getFoundingSeatsLeft();
  return <PrivateRepoBox {...props} foundingLeft={foundingLeft} />;
}
