// The three ways to use Breakdate, as ruled rows with a snippet each. Owner: web-public.
import Link from "next/link";
import { ButtonLink } from "@/components/ui/Button";
import { CodeBlock } from "@/components/ui/CodeBlock";
import { PLANS, SITE } from "@/lib/site";
import styles from "./UsageWays.module.css";

export const CLI_SNIPPET = `npx breakdate check
npx breakdate fix          # shows the diff, changes nothing
npx breakdate fix --write  # applies the safe fixes`;

export const ACTION_SNIPPET = `- uses: ${SITE.actionRepo}@v0
  with:
    fail-within: 30d`;

export function UsageWays({ headingLevel = 3 }: { headingLevel?: 3 | 4 }) {
  const H = `h${headingLevel}` as const;
  return (
    <ol className={styles.ways}>
      <li className={styles.way}>
        <div className={styles.text}>
          <H className={styles.name}>In your terminal</H>
          <p>Lists every line that breaks, grouped by date, with days left. Then fixes the safe cases. Runs on your machine and uploads nothing.</p>
          <p className={styles.small}>
            Node 20 or later. Package <a href={SITE.npmUrl}>{SITE.npmPackage}</a> on npm.
          </p>
        </div>
        <CodeBlock code={CLI_SNIPPET} label="Terminal" />
      </li>
      <li className={styles.way}>
        <div className={styles.text}>
          <H className={styles.name}>In CI, with the GitHub Action</H>
          <p>Marks each line that breaks. The build fails 30 days before a break date, so nobody finds out from users.</p>
          <p className={styles.small}>
            Add one step after checkout. No API key, no network calls. <a href={SITE.actionUrl}>Full workflow file</a>.
          </p>
        </div>
        <CodeBlock code={ACTION_SNIPPET} label="Workflow step" />
      </li>
      <li className={styles.way}>
        <div className={styles.text}>
          <H className={styles.name}>In the dashboard</H>
          <p>
            Sign in with GitHub and pick repos. Breakdate checks them every week and prepares a fix pull request that you open with one
            click. Free for up to {PLANS.free.projects} public repos.
          </p>
        </div>
        <div className={styles.cta}>
          <ButtonLink href="/signin?returnTo=%2Fapp" variant="secondary">
            Sign in with GitHub
          </ButtonLink>
          <p className={styles.small}>
            Many client apps? <Link href="/for-freelancers">How it works for freelancers</Link>.
          </p>
        </div>
      </li>
    </ol>
  );
}
