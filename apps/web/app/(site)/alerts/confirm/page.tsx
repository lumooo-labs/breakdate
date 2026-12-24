// /alerts/confirm?token=...: the link in the confirm email. Owner: web-alerts.
// Opening the page changes nothing (mail scanners open every link in incoming mail). It shows the
// address, what the sign-up turns on and a Confirm button; the button posts to /api/alerts/confirm,
// which sends the browser back here with ?done=1.
import type { Metadata } from "next";
import Link from "next/link";
import { WatchForm } from "@/components/alerts/WatchForm";
import { Button, ButtonLink } from "@/components/ui/Button";
import { Callout } from "@/components/ui/Callout";
import { CONFIRM_VALID_DAYS } from "@/lib/alerts/subscribe";
import { findConfirm, type ConfirmInfo } from "@/lib/alerts/confirm";
import { errorCode } from "@/lib/alerts/http";
import { checkPath } from "@/lib/alerts/urls";
import { PLANS } from "@/lib/site";
import styles from "../alerts.module.css";

export const metadata: Metadata = { title: "Confirm email alerts", robots: { index: false, follow: false } };
export const dynamic = "force-dynamic";

type SearchParams = Promise<Record<string, string | string[] | undefined>>;

const one = (v: string | string[] | undefined) => (typeof v === "string" ? v : undefined);

function WhatYouGet({ info }: { info: ConfirmInfo }) {
  return (
    <ul className={styles.list}>
      {info.repos.map((repo) => (
        <li key={repo}>
          <strong>{repo}</strong>: one email 30, 7 and 1 day before its earliest break date, and one when a weekly check finds new lines
          that break. <Link href={checkPath(repo)}>See the latest check</Link>.
        </li>
      ))}
      {info.general && (
        <li>
          <strong>The Switch List</strong> goes out on Mondays.
        </li>
      )}
    </ul>
  );
}

function SignedUp({ info, already }: { info: ConfirmInfo; already: boolean }) {
  return (
    <>
      <Callout tone="success" role="status" title={already ? "Already confirmed" : "Your alerts are on"}>
        Every email has a one-click unsubscribe.
      </Callout>
      <WhatYouGet info={info} />
      <section className={styles.section} aria-labelledby="next-title">
        <h2 id="next-title">Fix it before the date</h2>
        <p>
          Run <code>npx breakdate fix</code> in your project to see the safe changes, then add <code>--write</code> to apply them.
          Look after many projects? The dashboard watches them in one place, free for up to {PLANS.free.projects} public repos.
        </p>
        <div className={styles.actions}>
          <ButtonLink href="/calendar" variant="secondary">
            See every break date
          </ButtonLink>
          <ButtonLink href="/pricing" variant="ghost">
            See pricing
          </ButtonLink>
        </div>
      </section>
    </>
  );
}

export default async function ConfirmPage({ searchParams }: { searchParams: SearchParams }) {
  const sp = await searchParams;
  const token = one(sp.token) ?? "";
  const done = one(sp.done) === "1";
  const failed = one(sp.error) === "1";

  let info: ConfirmInfo | null;
  try {
    info = await findConfirm(token);
  } catch (err) {
    console.error("[breakdate] alerts: confirm lookup failed:", errorCode(err));
    info = null;
  }

  if (!info) {
    return (
      <div className={`container-narrow ${styles.wrap}`}>
        <h1>Confirm email alerts</h1>
        <Callout tone="danger" role="alert" title="Something went wrong on our side">
          Your link is fine. Open it again in a few minutes.
        </Callout>
      </div>
    );
  }

  if (info.status === "already") {
    return (
      <div className={`container-narrow ${styles.wrap}`}>
        <h1>{done ? "You are signed up" : "You are already signed up"}</h1>
        <SignedUp info={info} already={!done} />
      </div>
    );
  }

  if (info.status === "pending") {
    return (
      <div className={`container-narrow ${styles.wrap}`}>
        <h1>Confirm email alerts</h1>
        {(failed || done) && (
          <Callout tone="danger" role="alert">
            That did not go through. Press the button again.
          </Callout>
        )}
        <p>
          Send these emails to <strong>{info.email}</strong>?
        </p>
        <WhatYouGet info={info} />
        <form method="post" action="/api/alerts/confirm" className={styles.actions}>
          <input type="hidden" name="token" value={token} />
          <Button type="submit">Confirm</Button>
        </form>
        <p className={styles.small}>Nothing is sent until you press Confirm. Did not ask for this? Close this page and nothing more will come.</p>
      </div>
    );
  }

  const expired = info.status === "expired";
  return (
    <div className={`container-narrow ${styles.wrap}`}>
      <h1>{expired ? "This link has expired" : "This link does not work"}</h1>
      <Callout tone="danger" role="alert">
        {expired
          ? `Confirm links work for ${CONFIRM_VALID_DAYS} days. Sign up again below and use the new link.`
          : `It may be cut short, replaced by a newer email, or older than ${CONFIRM_VALID_DAYS} days. Sign up again below.`}
      </Callout>
      <WatchForm id="watch" defaultRepo={info.repos[0]} />
    </div>
  );
}
