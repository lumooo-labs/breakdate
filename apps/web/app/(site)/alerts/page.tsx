// /alerts: sign up for repo alerts and the weekly Switch List. Owner: web-alerts.
// Form posts without JavaScript come back here as ?sent=1 or ?error=<code>&repo=owner/name.
import type { Metadata } from "next";
import Link from "next/link";
import { formatDate } from "@breakdate/core";
import { WatchForm } from "@/components/alerts/WatchForm";
import { ConfidenceBadge } from "@/components/ui/Badge";
import { Callout } from "@/components/ui/Callout";
import { Card } from "@/components/ui/Card";
import { Countdown, todayUtc } from "@/components/ui/Countdown";
import { Table, Td, Th } from "@/components/ui/Table";
import { buildDigest } from "@/lib/alerts/digest";
import { SUBSCRIBE_OK, subscribeErrorMessage } from "@/lib/alerts/messages";
import { FIELD_MESSAGES, normalizeRepo } from "@/lib/alerts/validate";
import { emailConfigured } from "@/lib/email/send";
import { pageMetadata } from "@/lib/public/seo";
import { PLANS } from "@/lib/site";
import styles from "./alerts.module.css";

export const metadata: Metadata = pageMetadata({
  title: "Email alerts",
  description:
    "Free email alerts before the AI models and developer services in your code shut down. Repo countdowns and a weekly Switch List.",
  path: "/alerts",
});

type SearchParams = Promise<Record<string, string | string[] | undefined>>;

const one = (v: string | string[] | undefined) => (typeof v === "string" ? v : undefined);

export default async function AlertsPage({ searchParams }: { searchParams: SearchParams }) {
  const sp = await searchParams;
  const code = one(sp.error);
  const sent = one(sp.sent) === "1";
  const defaultRepo = normalizeRepo(one(sp.repo)) ?? undefined;
  const today = todayUtc();
  const digest = buildDigest(today);
  const configured = emailConfigured();

  const fieldErrors =
    code === "invalid-email" ? { email: FIELD_MESSAGES.email } : code === "invalid-repo" ? { repo: FIELD_MESSAGES.repo } : undefined;
  const error = fieldErrors ? undefined : subscribeErrorMessage(code);

  return (
    <div className={`container-narrow ${styles.wrap}`}>
      <header className={styles.head}>
        <h1>Email alerts</h1>
        <p className={styles.lead}>
          Get an email before the AI models and developer services in your code switch off. Free. You confirm once, and every
          email has a one-click unsubscribe.
        </p>
      </header>

      <div className={styles.options}>
        <Card title="Watch a repo" titleLevel={2} compact>
          <p>
            One email 30, 7 and 1 day before the repo&apos;s earliest break date. One more when a weekly check finds new lines that
            break. Public GitHub repos only.
          </p>
        </Card>
        <Card title="The weekly Switch List" titleLevel={2} compact>
          <p>
            Every Monday: what switches off in the next 7, 30 and 90 days, OpenAI&apos;s dates included, each with its source.
            This week: {digest.next30} {digest.next30 === 1 ? "change" : "changes"} in the next 30 days.
          </p>
        </Card>
      </div>

      <section className={styles.section} aria-labelledby="signup-title">
        <h2 id="signup-title">Sign up</h2>
        {configured ? (
          <WatchForm id="watch" defaultRepo={defaultRepo} error={error} fieldErrors={fieldErrors} notice={sent ? SUBSCRIBE_OK : undefined} />
        ) : (
          <Callout tone="warning" title="Email alerts are not switched on for this site yet">
            The open source tools work without them: run <code>npx breakdate check</code> in your project, or add the GitHub
            Action.
          </Callout>
        )}
      </section>

      {digest.openai.length > 0 && (
        <section className={styles.section} aria-labelledby="openai-title">
          <h2 id="openai-title">Next OpenAI dates</h2>
          <Table caption="The next official OpenAI shutdown dates" hideCaption>
            <thead>
              <tr>
                <Th>Date</Th>
                <Th>What changes</Th>
                <Th numeric>Days left</Th>
              </tr>
            </thead>
            <tbody>
              {digest.openai.map((e) => (
                <tr key={`${e.date}-${e.label}`}>
                  <Th scope="row" nowrap>
                    <time dateTime={e.date}>{formatDate(e.date)}</time>
                  </Th>
                  <Td>
                    <div className={styles.what}>
                      <span>{e.label}</span>
                      <ConfidenceBadge confidence={e.confidence} sourceUrl={e.sourceUrl} />
                    </div>
                  </Td>
                  <Td numeric>
                    <Countdown date={e.date} today={today} showDate={false} />
                  </Td>
                </tr>
              ))}
            </tbody>
          </Table>
          <p className={styles.small}>
            Every date: <Link href="/calendar">the break calendar</Link>.
          </p>
        </section>
      )}

      <section className={styles.section} aria-labelledby="keep-title">
        <h2 id="keep-title">What we keep</h2>
        <ul className={styles.list}>
          <li>Your email address and the repos you watch. Nothing else about you.</li>
          <li>A log of which alerts went out and when, kept for 13 months. Not the emails themselves.</li>
          <li>Addresses that never confirm are deleted after 30 days.</li>
          <li>We do not add tracking pixels or tracked links to our emails.</li>
          <li>
            If you stop all emails, we keep the address only to make sure we never email it again by mistake.
          </li>
        </ul>
        <p className={styles.small}>
          More in the <Link href="/privacy">privacy notice</Link>. Look after many projects? The dashboard watches them in one
          place, free for up to {PLANS.free.projects} public repos. <Link href="/pricing">See pricing</Link>.
        </p>
      </section>
    </div>
  );
}
