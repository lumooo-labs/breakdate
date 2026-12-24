// /alerts/unsubscribe?token=...: the unsubscribe link in every alert email. Owner: web-alerts.
// Opening the page changes nothing (mail scanners open links); one button press unsubscribes.
// Mail apps use the one-click List-Unsubscribe header instead (POST /api/alerts/unsubscribe).
import type { Metadata } from "next";
import type { ReactNode } from "react";
import Link from "next/link";
import { Button } from "@/components/ui/Button";
import { Callout } from "@/components/ui/Callout";
import { errorCode } from "@/lib/alerts/http";
import { findUnsubscribe, type UnsubscribeInfo } from "@/lib/alerts/unsubscribe";
import styles from "../alerts.module.css";

export const metadata: Metadata = { title: "Unsubscribe", robots: { index: false, follow: false } };
export const dynamic = "force-dynamic";

type SearchParams = Promise<Record<string, string | string[] | undefined>>;

const one = (v: string | string[] | undefined) => (typeof v === "string" ? v : undefined);

function what(info: UnsubscribeInfo): string {
  if (info.kind === "repo" && info.repo) return `alerts for ${info.repo}`;
  if (info.kind === "general") return "the weekly Switch List";
  return "these emails";
}

export default async function UnsubscribePage({ searchParams }: { searchParams: SearchParams }) {
  const sp = await searchParams;
  const token = one(sp.token) ?? "";
  const done = one(sp.done);
  const failed = one(sp.error) === "1";

  let info: UnsubscribeInfo | null;
  let lookupFailed = false;
  try {
    info = await findUnsubscribe(token);
  } catch (err) {
    console.error("[breakdate] alerts: unsubscribe lookup failed:", errorCode(err));
    info = null;
    lookupFailed = true;
  }

  if (lookupFailed || failed) {
    return (
      <div className={`container-narrow ${styles.wrap}`}>
        <h1>Unsubscribe</h1>
        <Callout tone="danger" role="alert" title="Something went wrong on our side">
          Nothing changed yet. Open the link again in a few minutes, or use the unsubscribe button in your mail app.
        </Callout>
      </div>
    );
  }

  if (!info) {
    return (
      <div className={`container-narrow ${styles.wrap}`}>
        <h1>This link does not work</h1>
        <Callout tone="danger" role="alert">
          It may be cut short. Open the unsubscribe link from the email again, or use the unsubscribe button your mail app shows
          next to the sender.
        </Callout>
      </div>
    );
  }

  if (info.allStopped) {
    return (
      <div className={`container-narrow ${styles.wrap}`}>
        <h1>You are unsubscribed</h1>
        <Callout tone="success" role="status">
          Breakdate will not send any more emails to this address.
        </Callout>
        <p className={styles.small}>
          Changed your mind? <Link href="/alerts">Sign up again</Link>.
        </p>
      </div>
    );
  }

  const form = (children: ReactNode) => (
    <form method="post" action="/api/alerts/unsubscribe" className={styles.actions}>
      <input type="hidden" name="token" value={token} />
      {children}
    </form>
  );

  if (!info.watchActive) {
    return (
      <div className={`container-narrow ${styles.wrap}`}>
        <h1>You are unsubscribed</h1>
        <Callout tone="success" role="status">
          You will not get {what(info)} any more.
        </Callout>
        <section className={styles.section} aria-labelledby="all-title">
          <h2 id="all-title">Stop everything</h2>
          <p>If you get other emails from Breakdate, you can stop all of them too.</p>
          {form(
            <Button type="submit" name="scope" value="all" variant="secondary">
              Stop all emails from Breakdate
            </Button>,
          )}
        </section>
      </div>
    );
  }

  return (
    <div className={`container-narrow ${styles.wrap}`}>
      <h1>Unsubscribe</h1>
      {done && (
        <Callout tone="warning" role="status">
          That did not go through. Press the button again.
        </Callout>
      )}
      <p>Stop {what(info)}? One press and it is done.</p>
      {form(
        <>
          <Button type="submit" name="scope" value="watch">
            Unsubscribe
          </Button>
          <Button type="submit" name="scope" value="all" variant="ghost">
            Stop all emails from Breakdate
          </Button>
        </>,
      )}
    </div>
  );
}
