// Landing page. Owner: web-public.
// Rendered per request so "days left" is right every day (a static page would freeze the count).
// The body reads only the bundled dataset. The one database read (founding seats left) sits in a
// Suspense boundary, so the page streams at once and the founding line fills in when it is known.
import type { Metadata } from "next";
import Link from "next/link";
import { Fragment, Suspense } from "react";
import { events, type BreakEvent } from "@breakdate/data";
import { daysBetween, formatDate, unifiedDiff } from "@breakdate/core";
import { CheckForm } from "@/components/checker/CheckForm";
import { ButtonLink } from "@/components/ui/Button";
import { CodeBlock } from "@/components/ui/CodeBlock";
import { Countdown, todayUtc } from "@/components/ui/Countdown";
import { AlertsSignup } from "@/components/public/AlertsSignup";
import { FaqList } from "@/components/public/FaqList";
import { LivePlanSummary, PlanSummary } from "@/components/public/PlanSummary";
import { Planner } from "@/components/public/Planner";
import { PlannerPreview } from "@/components/public/PlannerPreview";
import { UsageWays } from "@/components/public/UsageWays";
import styles from "@/components/public/Landing.module.css";
import pub from "@/components/public/public.module.css";
import { faqByIds } from "@/lib/public/faq";
import { andList, eventHref, headlineShutdown, nextBreakDates, upcomingEvents } from "@/lib/public/events";
import { LUNA, lunaExamples } from "@/lib/public/luna";
import { isBreakingKind } from "@/lib/public/providers";
import { pageMetadata } from "@/lib/public/seo";
import { PLANS, SITE } from "@/lib/site";

export const dynamic = "force-dynamic";

const headline = headlineShutdown(events);

export const metadata: Metadata = pageMetadata({
  title: `${SITE.name}: ${SITE.tagline}`,
  absoluteTitle: true,
  description: headline
    ? `OpenAI shuts down ${andList(headline.models)} on ${formatDate(headline.date)}. Breakdate finds every line in your code that breaks, shows the date, and fixes the safe cases. Free and open source.`
    : SITE.description,
  path: "/",
});

/** The first model page example as a diff. lib/public/luna.test.ts checks it against the real fixer. */
const SAMPLE = lunaExamples("gpt-4o")[0]!;
const SAMPLE_DIFF = unifiedDiff([{ path: SAMPLE.file, content: SAMPLE.before }], [{ path: SAMPLE.file, content: SAMPLE.after }])
  .split("\n")
  .filter((l) => !/^(diff |index |--- |\+\+\+ |@@)/.test(l))
  .join("\n")
  .trimEnd();

function whenWords(days: number): string {
  if (days === 0) return "That is today.";
  if (days === 1) return "That is tomorrow.";
  return `That is ${days} days from today.`;
}

function HeadlineFact({ today }: { today: string }) {
  if (!headline) return <p className={styles.fact}>{SITE.description}</p>;
  const days = daysBetween(today, headline.date);
  // One span per ID, with its comma inside, so a line never breaks in the middle of a model name.
  const last = headline.models.length - 1;
  const models = headline.models.map((m, i) => (
    <Fragment key={m}>
      {i > 0 && (i === last ? " and " : " ")}
      <span className={styles.model}>
        {m}
        {i < last - 1 && ","}
      </span>
    </Fragment>
  ));
  const date = formatDate(headline.date);
  return (
    <p className={styles.fact}>
      {days >= 0 ? (
        <>
          OpenAI shuts down {models} on{" "}
          <strong>
            <time dateTime={headline.date}>{date}</time>
          </strong>
          . {whenWords(days)}
        </>
      ) : (
        <>
          OpenAI shut down {models} on <time dateTime={headline.date}>{date}</time>. Apps that still call them are broken now.
        </>
      )}{" "}
      {headline.sourceUrl && (
        <a href={headline.sourceUrl} rel="noopener">
          OpenAI&apos;s notice
        </a>
      )}
    </p>
  );
}

/** The day the planner blows up: the headline shutdown while it is ahead, then the next official one. */
function plannerEvent(today: string): BreakEvent | undefined {
  const h = headline?.events.find((e) => e.models?.[0] === headline?.models[0]) ?? headline?.events[0];
  if (h && h.date >= today) return h;
  return upcomingEvents(events, today).find((e) => e.confidence === "official" && isBreakingKind(e.kind));
}

export default function Home() {
  const today = todayUtc();
  const main = plannerEvent(today);
  const upcoming = nextBreakDates(events, today, 3);
  const caption =
    main && headline && main.date === headline.date ? `OpenAI switches off ${headline.models.length} models` : (main?.title ?? "");

  return (
    <>
      <section className={`container ${styles.hero}`} aria-labelledby="hero-title">
        <div className={styles.copy}>
          <h1 id="hero-title" className={styles.title}>
            {SITE.tagline}
          </h1>
          <HeadlineFact today={today} />
          <CheckForm />
          <p className={styles.note}>
            Private repo? Run <code>npx breakdate check</code> on your machine. Nothing is uploaded.
          </p>
        </div>
        {main && (
          <div className={styles.plannerWrap}>
            <Planner today={today} date={main.date} caption={caption} events={events} />
            <p className={styles.plannerNote}>
              Red means a vendor switches something off that day. <Link href={eventHref(main)}>See what breaks on {formatDate(main.date)}</Link>
            </p>
          </div>
        )}
      </section>

      <section className={`container ${styles.back}`} aria-labelledby="back-title">
        <div className={styles.backText}>
          <h2 id="back-title">You get the line, the date and the fix</h2>
          <p>
            Paste a public GitHub repo. Breakdate lists every line that stops working when an AI model or dev service shuts down, with the
            date, and shows the safe fix.
          </p>
          <p>
            Swapping the name is not enough. {LUNA.model} thinks before it answers unless you turn that off, and some old settings then
            fail. Breakdate changes the settings too, from OpenAI&apos;s own guide.
          </p>
        </div>
        <CodeBlock code={SAMPLE_DIFF} label="app/chat.py" diff copy={false} ariaLabel="The fix for one call, old lines and new lines" />
      </section>

      <div className="on-ink">
        <section className={`container ${styles.clients}`} aria-labelledby="clients-title">
          <div className={styles.clientsText}>
            <h2 id="clients-title">You built it for a client. They will call you when it stops.</h2>
            <p>
              Put every client app on one planner. Breakdate checks them each week, prepares the fix, and writes a monthly report you can
              send.
            </p>
            <p className={styles.clientsActions}>
              <ButtonLink href="/for-freelancers">See it for client work</ButtonLink>
              <a href="/r/example">Example client report</a>
            </p>
            <p className={styles.clientsPrice}>
              {PLANS.care.name} is ${PLANS.care.priceUsd} a month for {PLANS.care.projects} projects, private repos included.
            </p>
          </div>
          <PlannerPreview today={today} />
        </section>
      </div>

      <section className={`container ${pub.section}`} aria-labelledby="next-title">
        <div className={pub.sectionHead}>
          <h2 id="next-title">Next break dates</h2>
          <Link href="/calendar">Full calendar</Link>
        </div>
        {upcoming.length > 0 ? (
          <ol className={styles.dates}>
            {upcoming.map(({ date, events: items }) => (
              <li key={date}>
                <p className={styles.dateHead}>
                  <time dateTime={date}>{formatDate(date)}</time>
                  <Countdown date={date} today={today} showDate={false} />
                </p>
                <ul className={styles.what}>
                  {items.slice(0, 4).map((e) => (
                    <li key={e.id}>
                      <Link href={eventHref(e)}>{e.title}</Link>
                    </li>
                  ))}
                  {items.length > 4 && (
                    <li>
                      <Link href="/calendar">
                        and {items.length - 4} more on {formatDate(date)}
                      </Link>
                    </li>
                  )}
                </ul>
              </li>
            ))}
          </ol>
        ) : (
          <p>No official shutdowns are listed after today. The calendar has the full history.</p>
        )}
      </section>

      <section className={`container ${pub.section}`} aria-labelledby="ways-title">
        <h2 id="ways-title">Three ways to use it</h2>
        <UsageWays />
      </section>

      <section className={`container ${pub.section}`} aria-labelledby="never-title">
        <h2 id="never-title">What it changes, and what it never does</h2>
        <div className={styles.never}>
          <div>
            <h3>It changes</h3>
            <ul>
              <li>Safe cases only: OpenAI calls in Python, JavaScript and TypeScript that move to the replacement OpenAI lists.</li>
              <li>The settings the new model needs, such as reasoning effort &quot;none&quot;.</li>
              <li>Nothing until you ask. You see the diff first.</li>
            </ul>
          </div>
          <div>
            <h3>It never</h3>
            <ul>
              <li>Uploads code from the CLI or the GitHub Action.</li>
              <li>Guesses. Fine-tunes, Azure deployments and anything unclear get a written step, not an edit.</li>
              <li>Pushes to your default branch, or opens a pull request you did not click.</li>
            </ul>
          </div>
        </div>
      </section>

      <section className={`container ${pub.section}`} aria-labelledby="price-title">
        <div className={pub.sectionHead}>
          <h2 id="price-title">Free for your own repos. Paid for client work.</h2>
          <Link href="/pricing">Pricing and plans</Link>
        </div>
        <Suspense fallback={<PlanSummary foundingLeft={null} />}>
          <LivePlanSummary />
        </Suspense>
      </section>

      <div className={`container ${pub.section} ${styles.end}`}>
        <section className={pub.stack} aria-labelledby="faq-title">
          <h2 id="faq-title">Questions</h2>
          <FaqList items={faqByIds(["upload", "what-it-changes", "model-not-found", "fine-tunes"])} />
          <p>
            <Link href="/faq">All questions</Link>
          </p>
        </section>
        <AlertsSignup id="landing-watch" title="Get an email before your repo breaks" className={styles.watch}>
          <p className="muted">
            Free. An email 30, 7 and 1 day before the first date that breaks your public repo. Leave the repo empty to get only the weekly
            Switch List. <Link href="/alerts">More about alerts</Link>.
          </p>
        </AlertsSignup>
      </div>
    </>
  );
}
