// Body of an /errors page: what you see, what it means, three checks in order, related dates.
// Owner: web-public.
import type { BreakEvent } from "@breakdate/data";
import { formatDate } from "@breakdate/core";
import Link from "next/link";
import { CheckForm } from "@/components/checker/CheckForm";
import { ConfidenceBadge } from "@/components/ui/Badge";
import { Callout } from "@/components/ui/Callout";
import { CodeBlock } from "@/components/ui/CodeBlock";
import type { ErrorPage } from "@/lib/public/errors";
import { eventHref } from "@/lib/public/events";
import { providerLabel } from "@/lib/public/providers";
import { AlertsSignup } from "./AlertsSignup";
import { FixNowOffer } from "./FixNowOffer";
import { SourceList } from "./SourceList";
import styles from "./ErrorGuide.module.css";
import pub from "./public.module.css";

function EventLinks({ events }: { events: readonly BreakEvent[] }) {
  return (
    <ul className={pub.rows}>
      {events.map((e) => (
        <li key={e.id} className={styles.eventRow}>
          <time dateTime={e.date} className={pub.serifDate}>
            {formatDate(e.date)}
          </time>
          <span>
            <Link href={eventHref(e)}>{e.title}</Link> <ConfidenceBadge confidence={e.confidence} sourceUrl={e.sources[0]?.url} />
          </span>
        </li>
      ))}
    </ul>
  );
}

export interface ErrorGuideProps {
  page: ErrorPage;
  upcoming: readonly BreakEvent[];
  recent: readonly BreakEvent[];
  /** Lines under the lead: the models shut down last and the next dates (errorDateSummaryText). */
  summary?: { past?: string; next?: string };
}

export function ErrorGuide({ page, upcoming, recent, summary }: ErrorGuideProps) {
  const vendor = providerLabel(page.provider);
  return (
    <div className={`container ${pub.page}`}>
      <div className={pub.intro}>
        <p className={pub.small}>
          <Link href="/errors">Errors</Link>
        </p>
        <h1>{page.title}</h1>
        <p className={pub.lead}>{page.description}</p>
        {summary && (summary.past || summary.next) && (
          <p className={pub.measure}>
            {summary.past && <strong>{summary.past}</strong>}
            {summary.past && summary.next ? " " : null}
            {summary.next}
          </p>
        )}
      </div>

      <section className={pub.section} aria-labelledby="sees">
        <h2 id="sees">What you see</h2>
        <dl className={`${pub.facts} ${styles.shows}`}>
          {page.shows.map((s) => (
            <div key={s.label} className={styles.showRow}>
              <dt>{s.label}</dt>
              <dd>
                <code>{s.text}</code>
              </dd>
            </div>
          ))}
        </dl>
        <p className={pub.small}>Quoted from {vendor}&apos;s docs. Sources are at the end of this page.</p>
      </section>

      <section className={pub.section} aria-labelledby="means">
        <h2 id="means">What it means</h2>
        <div className={`${pub.stack} ${pub.measure}`}>
          {page.meaning.map((p, i) => (
            <p key={i}>{p}</p>
          ))}
        </div>
      </section>

      <section className={pub.section} aria-labelledby="steps">
        <h2 id="steps">Check in this order</h2>
        <ol className={styles.steps}>
          {page.steps.map((s) => (
            <li key={s.title} className={styles.step}>
              <h3 className={styles.stepTitle}>{s.title}</h3>
              <div className={pub.stack}>
                {s.body.map((p, i) => (
                  <p key={i}>{p}</p>
                ))}
                {s.code && <CodeBlock code={s.code.text} label={s.code.label} />}
              </div>
            </li>
          ))}
        </ol>
      </section>

      {page.fixNow && <FixNowOffer id="fix-now" />}

      {(upcoming.length > 0 || recent.length > 0) && (
        <section className={pub.section} aria-labelledby="dates">
          <h2 id="dates">{vendor} dates to check against</h2>
          <div className={pub.grid2}>
            {recent.length > 0 && (
              <div className={pub.stack}>
                <h3>Recently shut down</h3>
                <EventLinks events={recent} />
              </div>
            )}
            {upcoming.length > 0 && (
              <div className={pub.stack}>
                <h3>Coming up</h3>
                <EventLinks events={upcoming} />
              </div>
            )}
          </div>
          <p>
            <Link href={`/calendar?provider=${encodeURIComponent(page.provider)}`}>Every {vendor} date</Link>
          </p>
        </section>
      )}

      <section className={pub.section} aria-labelledby="check">
        <h2 id="check">Find every line that uses a retired model</h2>
        <p className={pub.measure}>
          Paste a public GitHub repo. Breakdate lists each line that names a model with a shutdown date, and the date. For a private repo, run{" "}
          <code>npx breakdate check</code> in the project. It uploads nothing.
        </p>
        <CheckForm id={`check-${page.slug}`} />
      </section>

      <AlertsSignup id={`watch-${page.slug}`} />

      <section className={pub.section} aria-labelledby="sources">
        <h2 id="sources">Sources</h2>
        <SourceList sources={page.sources} />
        <Callout tone="info">
          <p>Error messages change. If yours reads differently, the steps above still apply: check the ID, then the date, then fix.</p>
        </Callout>
      </section>
    </div>
  );
}
