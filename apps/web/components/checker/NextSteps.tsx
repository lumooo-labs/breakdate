// Calls to action under a check result. Owner: web-checker.
import { WatchForm } from "@/components/alerts/WatchForm";
import { ButtonLink } from "@/components/ui/Button";
import { Card } from "@/components/ui/Card";
import { CodeBlock } from "@/components/ui/CodeBlock";
import { signInPath } from "@/lib/auth";
import { badgePath, checkPath } from "@/lib/checker/repo-name";
import { absoluteUrl, PLANS } from "@/lib/site";
import { fixNowFits, PaidLines } from "./PaidOptions";
import styles from "./checker.module.css";

/**
 * Markdown for a README. Links to the shareable result page. Same form as `npx breakdate badge` and
 * the READMEs print: [![Breakdate](SITE/badge/OWNER/REPO.svg)](SITE/check/OWNER/REPO).
 */
export function badgeMarkdown(repo: string): string {
  return `[![Breakdate](${absoluteUrl(badgePath(repo))})](${absoluteUrl(checkPath(repo))})`;
}

export interface NextStepsProps {
  repo: string;
  hasFindings: boolean;
  /** Safe edits in the stored fix plan, or null when there is no plan for this result. */
  fixEdits?: number | null;
  /** The first break date has already passed. */
  brokeAlready?: boolean;
}

/** What to do when the first date is already past: fix first, then watch the next date. */
function brokeText(fixEdits: number | null): string {
  const first =
    fixEdits === null
      ? "Run npx breakdate fix in the repo to see what to change."
      : fixNowFits(fixEdits)
        ? "Follow the steps above, or let Breakdate open a pull request for the parts it can change."
        : "Follow the steps above.";
  return `${first} Then get an email before the next date. Free.`;
}

export function NextSteps({ repo, hasFindings, fixEdits = null, brokeAlready = false }: NextStepsProps) {
  const dashboard = signInPath(`/app?add=${encodeURIComponent(repo)}`);
  // A known plan with no safe edit: a pull request would be empty, so offer the free dashboard instead.
  const noEdits = fixEdits === 0;
  const watch = brokeAlready
    ? { title: "It already broke. Fix it today", text: brokeText(fixEdits), form: <WatchForm repo={repo} id="watch" submitLabel="Email me before the next date" /> }
    : { title: "Watch this repo", text: "Get an email before each break date. Free.", form: <WatchForm repo={repo} id="watch" /> };
  return (
    <section className={styles.section} aria-labelledby="next-title">
      <h2 id="next-title">Next steps</h2>
      <div className={styles.steps2}>
        {noEdits ? (
          <Card
            title="Keep this list in the dashboard"
            titleLevel={3}
            description={`Sign in with GitHub for a weekly check and an email before each date. Free for up to ${PLANS.free.projects} public repos.`}
          >
            <div className={styles.cardBody}>
              <ButtonLink href={dashboard} variant="secondary">
                Sign in to add this repo
              </ButtonLink>
            </div>
          </Card>
        ) : (
          <Card
            className={hasFindings ? "on-ink" : undefined}
            title="Open a fix pull request"
            titleLevel={3}
            description={`Sign in with GitHub. Free for up to ${PLANS.free.projects} public repos.`}
          >
            <div className={styles.cardBody}>
              <p>Breakdate shows you the diff first and opens the pull request only after you click. It never pushes to your default branch.</p>
              <ButtonLink href={dashboard} variant={hasFindings ? "primary" : "secondary"}>
                Sign in to open a pull request
              </ButtonLink>
            </div>
          </Card>
        )}
        {hasFindings ? (
          <Card title="Fix it or hand it off" titleLevel={3} description="For private repos and client work.">
            <div className={styles.cardBody}>
              <PaidLines fixNow={fixNowFits(fixEdits)} />
            </div>
          </Card>
        ) : (
          <Card title={watch.title} titleLevel={3} description={watch.text}>
            {watch.form}
          </Card>
        )}
      </div>
      <div className={styles.extras}>
        {hasFindings && (
          <section className={styles.sub} aria-labelledby="watch-title">
            <h3 id="watch-title">{watch.title}</h3>
            <p>{watch.text}</p>
            {watch.form}
          </section>
        )}
        <section className={styles.sub} aria-labelledby="local-title">
          <h3 id="local-title">Run it on your machine</h3>
          <CodeBlock label="Terminal" code={"npx breakdate check\nnpx breakdate fix"} />
          <p className={styles.note}>
            <code>fix</code> shows the diff. Add <code>--write</code> to apply it. Private repos work too.
          </p>
        </section>
        <section className={styles.sub} aria-labelledby="badge-title">
          <h3 id="badge-title">Add the badge</h3>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img className={styles.badgePreview} src={badgePath(repo)} alt={`Breakdate badge for ${repo}`} height={20} />
          <CodeBlock label="Markdown for your README" code={badgeMarkdown(repo)} />
        </section>
      </div>
    </section>
  );
}
