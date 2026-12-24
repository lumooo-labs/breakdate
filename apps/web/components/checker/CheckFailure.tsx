// Why a check could not run, and what to do instead. Server component. Owner: web-checker.
// Errors render inline (Callout role="alert"), never as a toast.
import Link from "next/link";
import { formatDate } from "@breakdate/core";
import { Callout } from "@/components/ui/Callout";
import { CodeBlock } from "@/components/ui/CodeBlock";
import { Countdown } from "@/components/ui/Countdown";
import { signInPath } from "@/lib/auth";
import type { CheckFailure as Failure } from "@/lib/checker";
import { waitText } from "@/lib/checker/github";
import type { Scan } from "@/lib/db/schema";
import { formatPlanPrice, PLANS } from "@/lib/site";
import { CheckForm } from "./CheckForm";
import { FreshCheckForm } from "./FreshCheckForm";
import styles from "./checker.module.css";

const TITLES: Record<Failure["reason"], string> = {
  invalid: "That is not a repo name",
  "not-found": "Repo not found",
  private: "This repo is private",
  "too-large": "Too large to check here",
  "rate-limited": "Too many checks right now",
  error: "Could not check this repo",
};

export interface CheckFailureProps {
  failure: Failure;
  /** "owner/name" when the name itself was valid. */
  repo?: string;
  /** What was typed, to put back in the form when it was not valid. */
  input?: string;
  /** The last finished check of this repo, shown when a new one could not run. */
  last?: Scan | null;
  today: string;
}

function LastCheck({ scan, today }: { scan: Scan; today: string }) {
  const day = scan.createdAt.toISOString().slice(0, 10);
  return (
    <div className={styles.checked}>
      <p>
        The last check, on <time dateTime={scan.createdAt.toISOString()}>{formatDate(day)}</time>
        {scan.commitSha ? (
          <>
            {" "}
            at commit <code>{scan.commitSha.slice(0, 7)}</code>
          </>
        ) : null}
        ,{" "}
        {scan.earliestDate ? (
          <>
            found {scan.breakingCount === 1 ? "1 line that breaks" : `${scan.breakingCount.toLocaleString("en-US")} lines that break`}. The first date
            is <Countdown date={scan.earliestDate} today={today} />.
          </>
        ) : (
          "found nothing that breaks."
        )}
      </p>
    </div>
  );
}

/**
 * The paid way to check a private repo. GitHub answers "not found" for a private repo when we ask
 * without access, so this shows for "not-found" too: someone pasting their own private repo.
 */
export function PrivateRepoOffer({ lead }: { lead: string }) {
  return (
    <p className={styles.offer}>
      {lead} {PLANS.fixnow.name} is {formatPlanPrice(PLANS.fixnow)} for a fix pull request on one repo, or {PLANS.care.name} is{" "}
      {formatPlanPrice(PLANS.care)} for {PLANS.care.projects} projects. <Link href={signInPath("/app/billing")}>Sign in with GitHub</Link> to
      choose one, or <Link href="/pricing">see pricing</Link>.
    </p>
  );
}

export function CheckFailure({ failure, repo, input, last, today }: CheckFailureProps) {
  const local = <CodeBlock label="Terminal" code={"npx breakdate check"} />;
  const again = (label: string) => (repo ? <FreshCheckForm repo={repo} label={label} /> : <Link href="/check">{label}</Link>);
  return (
    <div className={`container-narrow ${styles.problem}`}>
      <p className={styles.eyebrow}>
        <Link href="/check">Public repo check</Link>
        {repo ? ` / ${repo}` : ""}
      </p>
      <h1>{TITLES[failure.reason]}</h1>

      {failure.reason === "invalid" ? (
        <p>Use owner/name, for example lumooo-labs/breakdate, or paste a github.com link.</p>
      ) : (
        <Callout tone={failure.reason === "rate-limited" ? "warning" : "danger"} role="alert">
          <p>{failure.message}</p>
        </Callout>
      )}

      {last && <LastCheck scan={last} today={today} />}

      {failure.reason === "not-found" && (
        <ul className={styles.options}>
          <li>Check the spelling. The checker needs the name as it appears on github.com.</li>
          <li>Made the repo public a moment ago? {again("Check again")}</li>
          <li>For a private repo, run the check in your project instead:</li>
        </ul>
      )}
      {failure.reason === "private" && (
        <ul className={styles.options}>
          <li>Run the check in your project. It works offline and your code never leaves your machine.</li>
        </ul>
      )}
      {failure.reason === "too-large" && (
        <ul className={styles.options}>
          <li>Run the check in your project. The command line has no size limit and works offline.</li>
        </ul>
      )}
      {failure.reason === "rate-limited" && (
        <ul className={styles.options}>
          <li>
            Try again {waitText(failure.retryAfterSeconds ?? 60)}. {again("Check again")}
          </li>
          <li>Or run the check in your project. It has no limits.</li>
        </ul>
      )}
      {failure.reason === "error" && (
        <ul className={styles.options}>
          <li>
            {again("Try again")} If it keeps failing, run the check in your project.
          </li>
        </ul>
      )}
      {failure.reason !== "invalid" && local}
      {failure.reason === "not-found" && <PrivateRepoOffer lead="If this is your private repo:" />}
      {failure.reason === "private" && <PrivateRepoOffer lead="For a fix pull request on this repo:" />}

      <CheckForm
        id="check-retry"
        defaultValue={repo ?? input?.slice(0, 200)}
        error={failure.reason === "invalid" ? failure.message : undefined}
      />
    </div>
  );
}
