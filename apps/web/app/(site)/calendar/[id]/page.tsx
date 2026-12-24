// /calendar/[id]: one event with every detail: date and days left, confidence and source, who is
// affected, what to do, replacements, where to move, model pages and every source. The /calendar
// list keeps one line per event and links here. Owner: web-weight.
// Rendered per request so the day count is right every day; it reads only the bundled dataset.
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { getEvent, type BreakEvent } from "@breakdate/data";
import { formatDate } from "@breakdate/core";
import { CheckForm } from "@/components/checker/CheckForm";
import { ConfidenceBadge } from "@/components/ui/Badge";
import { Countdown, todayUtc } from "@/components/ui/Countdown";
import { SourceList } from "@/components/public/SourceList";
import pub from "@/components/public/public.module.css";
import { affectedText, labelledTitle } from "@/lib/public/events";
import { kindLabel, providerLabel } from "@/lib/public/providers";
import { pageMetadata } from "@/lib/public/seo";
import { modelHref } from "@/lib/public/slugs";

export const dynamic = "force-dynamic";

type Params = Promise<{ id: string }>;

/** Event ids are lowercase slugs; anything else is not an event. */
function findEvent(id: string): BreakEvent | undefined {
  return /^[a-z0-9][a-z0-9.-]{0,199}$/.test(id) ? getEvent(id) : undefined;
}

export async function generateMetadata({ params }: { params: Params }): Promise<Metadata> {
  const { id } = await params;
  const e = findEvent(id);
  if (!e) return { title: "Not in the calendar", robots: { index: false, follow: true } };
  const claim = e.confidence === "tracker" ? `Reported, check vendor. ${e.summary}` : e.summary;
  return pageMetadata({
    title: `${labelledTitle(e)}: ${formatDate(e.date)}`,
    description: claim,
    path: `/calendar/${e.id}`,
  });
}

export default async function EventPage({ params }: { params: Params }) {
  const { id } = await params;
  const e = findEvent(id);
  if (!e) notFound();
  const today = todayUtc();
  const past = e.date < today;
  const affected = affectedText(e, 12);
  const reps = e.replacements ?? [];
  const modelLinks = (e.models ?? []).map((m) => ({ id: m, href: modelHref(m) })).filter((m): m is { id: string; href: string } => Boolean(m.href));
  const sourceUrl = e.sources[0]?.url;

  return (
    <div className={`container ${pub.page}`}>
      <div className={pub.intro}>
        <p className={pub.small}>
          <Link href="/calendar">Break calendar</Link>
        </p>
        <h1>{e.title}</h1>
        <p className={pub.lead}>{affected ?? e.summary}</p>
      </div>

      <Countdown
        variant="leaf"
        date={e.date}
        today={today}
        caption={`${providerLabel(e.provider)}, ${kindLabel(e.kind).toLowerCase()}`}
        confidence={e.confidence}
        sourceUrl={sourceUrl}
      />

      <section className={pub.section} aria-labelledby="facts">
        <h2 id="facts">At a glance</h2>
        <dl className={pub.facts}>
          <dt>Provider</dt>
          <dd>{providerLabel(e.provider)}</dd>
          <dt>Kind</dt>
          <dd>{kindLabel(e.kind)}</dd>
          <dt>{past ? "Took effect" : "Takes effect"}</dt>
          <dd>
            <time dateTime={e.date}>{formatDate(e.date)}</time>
          </dd>
          {e.noticeDate && (
            <>
              <dt>Announced</dt>
              <dd>
                <time dateTime={e.noticeDate}>{formatDate(e.noticeDate)}</time>
              </dd>
            </>
          )}
          {e.kind === "model-retirement" && (
            <>
              <dt>Replacement</dt>
              <dd>{reps.length ? <code>{reps.join(", ")}</code> : "None listed by the vendor"}</dd>
            </>
          )}
          {e.versions && e.versions.length > 0 && (
            <>
              <dt>Versions</dt>
              <dd>{e.versions.join(", ")}</dd>
            </>
          )}
          {e.endpoints && e.endpoints.length > 0 && (
            <>
              <dt>Endpoints</dt>
              <dd>
                <code>{e.endpoints.join(", ")}</code>
              </dd>
            </>
          )}
          <dt>Confidence</dt>
          <dd>
            <ConfidenceBadge confidence={e.confidence} sourceUrl={sourceUrl} />
          </dd>
        </dl>
      </section>

      <section className={pub.section} aria-labelledby="todo">
        <h2 id="todo">What to do</h2>
        <div className={`${pub.stack} ${pub.measure}`}>
          {affected && <p>{e.summary}</p>}
          {e.kind !== "model-retirement" && reps.length > 0 && (
            <p>
              Listed replacement: <code>{reps.join(", ")}</code>
            </p>
          )}
          {e.alternatives && e.alternatives.length > 0 && (
            <p>
              Where to move:{" "}
              {e.alternatives.map((a, i) => (
                <span key={a.url}>
                  {i > 0 ? ", " : ""}
                  <a href={a.url} rel="noopener">
                    {a.name}
                  </a>
                  {a.note ? ` (${a.note})` : ""}
                </span>
              ))}
              .
            </p>
          )}
          {e.fineTunesAffected && <p>Fine-tunes of these models stop on the same day.</p>}
          {!affected && (
            <p>
              {past
                ? "Check your code, config and scheduled jobs for anything that still uses it."
                : "Check your code, config and scheduled jobs for anything that uses it, and move before the date."}
            </p>
          )}
        </div>
      </section>

      {modelLinks.length > 0 && (
        <section className={pub.section} aria-labelledby="models">
          <h2 id="models">Model pages</h2>
          <p className={pub.small}>The date, the replacement, what breaks and the safe fix for each model ID.</p>
          <ul className={pub.inlineList}>
            {modelLinks.map((m) => (
              <li key={m.id}>
                <Link href={m.href}>{m.id}</Link>
              </li>
            ))}
          </ul>
        </section>
      )}

      <section className={pub.section} aria-labelledby="check">
        <h2 id="check">Does your code use it?</h2>
        <p className={pub.measure}>
          Paste a public GitHub repo to see every line that breaks on this date or another one. For a private repo, run{" "}
          <code>npx breakdate check</code> in the project. It uploads nothing.
        </p>
        <CheckForm id="event-check" />
      </section>

      <section className={pub.section} aria-labelledby="sources">
        <h2 id="sources">Sources</h2>
        <SourceList sources={e.sources} />
        <p className={pub.small}>
          {e.confidence === "tracker"
            ? "This date comes from a community list, not the vendor's own page. Check it with the vendor before you plan around it."
            : "We read this date on the vendor's own page."}{" "}
          <Link href="/calendar">Back to the calendar</Link>.
        </p>
      </section>
    </div>
  );
}
