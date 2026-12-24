// /for-freelancers: for people who look after many client apps. Owner: web-public.
// Dynamic so the counts from the dataset are measured from today.
import type { Metadata } from "next";
import Link from "next/link";
import { events } from "@breakdate/data";
import { daysBetween, formatDate } from "@breakdate/core";
import { CheckForm } from "@/components/checker/CheckForm";
import { CodeBlock } from "@/components/ui/CodeBlock";
import { todayUtc } from "@/components/ui/Countdown";
import { PlanButton } from "@/components/public/PlanButton";
import pub from "@/components/public/public.module.css";
import styles from "@/components/public/Freelancers.module.css";
import { foundingOpen, getFoundingSeatsLeft } from "@/lib/public/billing";
import { clientEmail } from "@/lib/public/client-email";
import { andList, headlineShutdown, nextBreakDates } from "@/lib/public/events";
import { officialModelShutdowns, providersWithShutdowns } from "@/lib/public/stats";
import { pageMetadata } from "@/lib/public/seo";
import { FOUNDING, formatPlanPrice, formatUsd, PLANS } from "@/lib/site";

export const dynamic = "force-dynamic";

export const metadata: Metadata = pageMetadata({
  title: "For freelancers and agencies with many client AI apps",
  description: `Watch every client app in one dashboard, fix model shutdowns with one-click pull requests, and send a monthly report. ${PLANS.care.name} ${formatPlanPrice(PLANS.care)}, ${PLANS.agency.name} ${formatPlanPrice(PLANS.agency)}.`,
  path: "/for-freelancers",
});

const HEADLINE = headlineShutdown(events);

function fromToday(days: number): string {
  if (days === 0) return "today";
  if (days === 1) return "tomorrow";
  return `${days} days from today`;
}

/**
 * "OpenAI shuts down gpt-4o, ... on 14 Jan 2027, 23 days from today." The headline shutdown while it
 * is ahead, then the next official shutdown date. From the dataset, never typed in.
 */
function nextBigDate(today: string): string | null {
  if (HEADLINE && HEADLINE.date >= today) {
    return `OpenAI shuts down ${andList(HEADLINE.models)} on ${formatDate(HEADLINE.date)}, ${fromToday(daysBetween(today, HEADLINE.date))}.`;
  }
  const next = nextBreakDates(events, today, 1)[0];
  if (!next) return null;
  const [first, ...rest] = next.events;
  const what = rest.length > 0 ? `${first!.title} and ${rest.length} more` : first!.title;
  return `${what} on ${formatDate(next.date)}, ${fromToday(daysBetween(today, next.date))}.`;
}

export default async function FreelancersPage() {
  const today = todayUtc();
  const shutdowns = officialModelShutdowns(events, today);
  const providers = providersWithShutdowns(events, today);
  const email = clientEmail();
  const foundingLeft = await getFoundingSeatsLeft();
  const { care, agency } = PLANS;
  const next = nextBigDate(today);
  // The price on the button is the one checkout charges: the founding price only while a seat is left.
  const careLabel = foundingOpen(foundingLeft)
    ? `Start ${care.name}, ${formatUsd(FOUNDING.priceUsd)} a month for life`
    : `Start ${care.name}, ${formatUsd(care.priceUsd)} a month`;

  return (
    <div className={`container ${pub.page}`}>
      <div className={pub.intro}>
        <h1>For freelancers and agencies with many client apps</h1>
        <p className={pub.lead}>
          You built AI features for clients. Every one of those apps calls a model that will be switched off one day. Breakdate watches them
          all, fixes the safe cases with a pull request you approve, and writes the report you send each month.
        </p>
      </div>

      <section className={styles.next} aria-label="Check a client repo">
        <p className={styles.nextDate}>
          {next ? `Next big date: ${next} ` : ""}Check a client repo now, free.
        </p>
        <CheckForm id="check-client" />
        <div className={styles.nextCare}>
          <PlanButton plan="care">{careLabel}</PlanButton>
        </div>
      </section>

      <section className={pub.section} aria-labelledby="problem">
        <h2 id="problem">The problem: the dates keep coming</h2>
        <div className={pub.split}>
          <p className={styles.bigNumber}>
            {shutdowns}
            <span className={styles.bigLabel}>
              official model shutdowns in the next 12 months, from {providers} {providers === 1 ? "provider" : "providers"}
            </span>
          </p>
          <div className={`${pub.stack} ${pub.measure}`}>
            <p>
              One app is a small job. Twenty client apps is a job that comes back all year, and each date is a chance for an app to break while
              you are busy with something else.
            </p>
            <p>
              The count is from Breakdate&apos;s own dataset, where every date links to the vendor page it was read on.{" "}
              <Link href="/calendar">See every date</Link>.
            </p>
          </div>
        </div>
      </section>

      <section className={pub.section} aria-labelledby="how">
        <h2 id="how">How it works</h2>
        <ol className={styles.steps}>
          <li>
            <h3>Connect the repos</h3>
            <p>
              Sign in with GitHub and install the Breakdate GitHub App on the repos you look after. Your own or your client&apos;s organisation
              both work. Group projects by client.
            </p>
          </li>
          <li>
            <h3>See every app on one page</h3>
            <p>Breakdate scans each repo every week. The overview shows each project&apos;s earliest break date and how many lines break.</p>
          </li>
          <li>
            <h3>Fix with a pull request you approve</h3>
            <p>
              Prepare a fix to see the diff. Click to open the pull request, from the Breakdate app. It never pushes to the default branch.
              Anything it cannot fix safely comes as a written step.
            </p>
          </li>
          <li>
            <h3>Send the monthly report</h3>
            <p>
              A printable page for each client: checks done, risks found, what was fixed, and the next dates. Share it with a private link. On{" "}
              {care.name} it carries Breakdate&apos;s name. On {agency.name} it carries yours: your agency name, logo and colour.{" "}
              <Link href="/r/example">See an example report</Link> or the <Link href="/r/example/white-label">white-label version</Link>.
            </p>
          </li>
        </ol>
      </section>

      {email && (
        <section className={pub.section} aria-labelledby="email">
          <h2 id="email">The email to send your client</h2>
          <p className={pub.measure}>
            Replace each part in double braces. Run <code>npx breakdate check</code> on the project first, so the counts are real. Send it from
            your own address, as yourself.
          </p>
          <div className={styles.email}>
            <CodeBlock code={email.subject} label="Subject" />
            <CodeBlock code={email.body} label="Email" />
          </div>
          <p className={pub.small}>
            The date and the replacement come from{" "}
            {email.sourceUrl ? (
              <a href={email.sourceUrl} rel="noopener">
                OpenAI&apos;s deprecations page
              </a>
            ) : (
              "OpenAI's deprecations page"
            )}
            . Check it again before you send. Do not promise the new model costs less: send the real figure from the bill after a week.
          </p>
        </section>
      )}

      <section className={pub.section} aria-labelledby="price">
        <h2 id="price">Pricing for client work</h2>
        <div className={styles.plans}>
          <div className={styles.plan}>
            <h3>
              {care.name}: {formatPlanPrice(care)}
            </h3>
            <p>
              {care.projects} projects, private repos included. Client reports with Breakdate branding. For freelancers.
            </p>
            <p className={pub.small}>
              A project is one repo. Connect only the repos that call an AI model, not every repo a client has. If you need more than{" "}
              {care.projects}, {agency.name} covers {agency.projects}.
            </p>
            {foundingOpen(foundingLeft) && (
              <p className={pub.small}>
                The first {FOUNDING.seats} customers pay ${FOUNDING.priceUsd} a month for life. {foundingLeft} of {FOUNDING.seats} seats left.
              </p>
            )}
            <PlanButton plan="care" variant="primary">{`Start ${care.name}`}</PlanButton>
          </div>
          <div className={styles.plan}>
            <h3>
              {agency.name}: {formatPlanPrice(agency)}
            </h3>
            <p>{agency.projects} projects, private repos included. White-label client reports with your name and logo. For small agencies.</p>
            <PlanButton plan="agency">{`Start ${agency.name}`}</PlanButton>
          </div>
        </div>
        <p className={pub.small}>
          Cancel any time from the billing page. <Link href="/pricing">All plans, including free</Link>.
        </p>
      </section>
    </div>
  );
}
