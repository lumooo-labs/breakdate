// /check/owner/name/steps: every stored manual step of a check, 50 a page. Server component; reads
// only the stored result it is given. Owner: web-weight.
import Link from "next/link";
import type { CheckSuccess } from "@/lib/checker";
import { checkPath } from "@/lib/checker/repo-name";
import { diffPath, findingsPath, paginate, stepsPath } from "@/lib/checker/pages";
import { StoredMeta } from "./FindingsList";
import { StepList } from "./FixPreview";
import { fixNowFits, PaidSection } from "./PaidOptions";
import { Pager } from "./Pager";
import styles from "./checker.module.css";

const n = (x: number) => x.toLocaleString("en-US");

export function StepsList({ check, page, today }: { check: CheckSuccess; page?: string | string[]; today: string }) {
  const { repo, commitSha, fix } = check;
  const steps = fix?.manual ?? [];
  const paged = paginate(steps, page);
  const total = fix?.manualTotal ?? 0;
  return (
    <div className={`container ${styles.page}`}>
      <header className={styles.head}>
        <p className={styles.eyebrow}>
          <Link href="/check">Public repo check</Link> / <Link href={checkPath(repo)}>{repo}</Link>
        </p>
        <h1 className={styles.repo}>Steps to do by hand</h1>
        <StoredMeta check={check} today={today}>
          <p>
            {!fix
              ? "The fix plan is not available for this result. Run npx breakdate fix in the repo to see the steps."
              : total === 0
                ? "This check has no steps to do by hand."
                : `${n(total)} ${total === 1 ? "step" : "steps"} for ${repo}. Breakdate does not change these lines itself, because the change needs a person. `}
            {total > steps.length && `Breakdate keeps the first ${n(steps.length)}. `}
            {paged.total > 0 && `Showing ${n(paged.start + 1)} to ${n(paged.start + paged.items.length)} of ${n(paged.total)}.`}
          </p>
        </StoredMeta>
      </header>

      {paged.items.length > 0 && (
        <section className={styles.section} aria-labelledby="steps-title">
          <h2 id="steps-title" className="visually-hidden">
            Steps
          </h2>
          <StepList repo={repo} commitSha={commitSha} steps={paged.items} start={paged.start} />
          <Pager page={paged.page} pages={paged.pages} label="Step pages" href={(p) => stepsPath(repo, p)} />
        </section>
      )}

      <p className={styles.more}>
        {total > steps.length && (
          <>
            Run <code>npx breakdate fix</code> in the repo to see every step.{" "}
          </>
        )}
        {fix && fix.edits > 0 && (
          <>
            <a href={diffPath(repo)}>The safe edits as a diff</a>.{" "}
          </>
        )}
        <a href={findingsPath(repo)}>Every finding</a>.
      </p>

      {check.totalFindings > 0 && <PaidSection fixNow={fixNowFits(fix?.edits)} />}
    </div>
  );
}
