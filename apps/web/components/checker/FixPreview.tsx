// Safe fixes (the diff, open, and it can be folded away) and the steps a person has to do. Owner: web-checker; page weight: web-weight.
// The result page shows the start of the diff and the first steps. The whole stored diff is plain
// text at /check/owner/name/fix.diff and every stored step is on /check/owner/name/steps.
import type { ManualStep } from "@breakdate/core";
import { CodeBlock } from "@/components/ui/CodeBlock";
import type { CheckFix } from "@/lib/checker";
import { safeExternalUrl, visibleText } from "@/lib/checker/links";
import { changedLineCount, diffPath, diffPreview, STEPS_SHOWN, stepsPath } from "@/lib/checker/pages";
import { FindingLocation } from "./FindingGroups";
import styles from "./checker.module.css";

export { STEPS_SHOWN } from "@/lib/checker/pages";

const plural = (n: number, one: string, many: string) => `${n.toLocaleString("en-US")} ${n === 1 ? one : many}`;

/** Manual steps, numbered from `start` + 1. Docs links only when they are plain https. */
export function StepList({ repo, commitSha, steps, start = 0 }: { repo: string; commitSha: string; steps: readonly ManualStep[]; start?: number }) {
  return (
    <ol className={styles.steps} start={start + 1}>
      {steps.map((step, i) => {
        const docs = safeExternalUrl(step.docsUrl);
        return (
          <li key={`${step.file}:${step.line}:${step.ruleId}:${start + i}`}>
            <FindingLocation repo={repo} commitSha={commitSha} file={step.file} line={step.line} />
            <p>{step.message}</p>
            {docs && (
              <p className={styles.note}>
                <a href={docs} rel="noopener noreferrer" target="_blank">
                  Read the guide
                  <span className="visually-hidden"> (opens in a new tab)</span>
                </a>
              </p>
            )}
          </li>
        );
      })}
    </ol>
  );
}

export function FixPreview({ repo, commitSha, fix }: { repo: string; commitSha: string; fix: CheckFix | null }) {
  if (!fix) {
    return (
      <p className={styles.sectionIntro}>
        The fix preview is not available for this result. Run <code>npx breakdate fix</code> in the repo to see the safe edits.
      </p>
    );
  }
  const changedLines = changedLineCount(fix.diff);
  const preview = diffPreview(fix.diff);
  const steps = fix.manual.slice(0, STEPS_SHOWN);
  const storedSteps = fix.manual.length;
  return (
    <>
      {fix.edits > 0 ? (
        <>
          <p className={styles.sectionIntro}>
            Breakdate can make {plural(fix.edits, "safe edit", "safe edits")} in {plural(fix.filesChanged, "file", "files")}, following the
            vendor&apos;s own migration rules. {steps.length > 0 && "Anything less certain is a step for you, listed below."}
          </p>
          <details className={styles.details} open>
            <summary>Fix preview, {plural(changedLines, "changed line", "changed lines")}</summary>
            <div className={styles.detailsBody}>
              <CodeBlock
                diff
                copy={!preview.cut}
                code={visibleText(preview.text)}
                ariaLabel="Fix preview, unified diff"
              />
              {preview.cut && (
                <p className={styles.note}>
                  This is the first part. <a href={diffPath(repo)}>See the whole diff as plain text</a>.
                </p>
              )}
              {fix.diffTruncated && (
                <p className={styles.note}>
                  The preview is cut short. Run <code>npx breakdate fix</code> in the repo to see every edit.
                </p>
              )}
            </div>
          </details>
        </>
      ) : (
        <p className={styles.sectionIntro}>
          No safe automatic edits for this repo.{steps.length > 0 ? " Each change needs a person. The steps are below." : ""}
        </p>
      )}
      {steps.length > 0 && (
        <div className={styles.sub}>
          <h3>Steps to do by hand ({fix.manualTotal.toLocaleString("en-US")})</h3>
          <StepList repo={repo} commitSha={commitSha} steps={steps} />
          {fix.manualTotal > steps.length && (
            <p className={styles.more}>
              {plural(fix.manualTotal - steps.length, "more step is", "more steps are")} not shown here.{" "}
              {storedSteps > steps.length && (
                <>
                  <a href={stepsPath(repo)}>See {storedSteps === fix.manualTotal ? "all the steps" : `the first ${storedSteps.toLocaleString("en-US")} steps`}</a>.{" "}
                </>
              )}
              {storedSteps < fix.manualTotal && (
                <>
                  Run <code>npx breakdate fix</code> in the repo to see them all.
                </>
              )}
            </p>
          )}
        </div>
      )}
    </>
  );
}
