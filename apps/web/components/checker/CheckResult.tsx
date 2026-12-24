// The result of a public repo check. Server component. Owner: web-checker.
import type { ReactNode } from "react";
import { daysBetween, formatDate } from "@breakdate/core";
import { DATA_AS_OF, events, getEvent } from "@breakdate/data";
import { ButtonLink } from "@/components/ui/Button";
import { Countdown } from "@/components/ui/Countdown";
import { EmptyState } from "@/components/ui/EmptyState";
import { signInPath } from "@/lib/auth";
import { DEFAULT_EXTRACT_LIMITS } from "@/lib/repo-files";
import type { CheckSuccess } from "@/lib/checker";
import { githubCommitUrl, githubRepoUrl, safeExternalUrl } from "@/lib/checker/links";
import { checkJsonPath, findingsPath, groupDays, GROUPS_SHOWN, orderedFindings, PREVIEW_ROWS, summarizeGroups, verdictLead } from "@/lib/checker/pages";
import { CheckForm } from "./CheckForm";
import { FindingTable } from "./FindingGroups";
import { FreshCheckForm } from "./FreshCheckForm";
import { FixPreview } from "./FixPreview";
import { GroupList } from "./GroupList";
import { NextSteps } from "./NextSteps";
import styles from "./checker.module.css";

const n = (x: number) => x.toLocaleString("en-US");
const plural = (x: number, one: string, many: string) => `${n(x)} ${x === 1 ? one : many}`;

const PROVIDERS = new Set(events.map((e) => e.provider)).size;

const SKIP_WORDS: Record<string, [string, string]> = {
  binary: ["binary file", "binary files"],
  tooLarge: [`file over ${Math.round(DEFAULT_EXTRACT_LIMITS.maxFileBytes / (1024 * 1024))} MB`, `files over ${Math.round(DEFAULT_EXTRACT_LIMITS.maxFileBytes / (1024 * 1024))} MB`],
  ignored: ["file in vendored or build folders or a lockfile", "files in vendored or build folders or lockfiles"],
  links: ["link", "links"],
  badPath: ["file with an unsafe path", "files with unsafe paths"],
  outsideRoot: ["file outside the repo folder", "files outside the repo folder"],
  duplicate: ["duplicate path", "duplicate paths"],
  other: ["special file", "special files"],
};

/** "What we checked": files, skips, dataset size and date. */
export function WhatWeChecked({ check }: { check: CheckSuccess }) {
  const a = check.archive;
  const skipped = a
    ? Object.entries(a.skipped)
        .filter(([, v]) => v > 0)
        .map(([k, v]) => plural(v, SKIP_WORDS[k]?.[0] ?? "other file", SKIP_WORDS[k]?.[1] ?? "other files"))
    : [];
  return (
    <div className={styles.checked}>
      <p>
        {a
          ? `Breakdate read ${plural(a.textFiles, "text file", "text files")} of the ${plural(a.totalFiles, "file", "files")} at this commit and scanned ${n(check.result.filesScanned)}.`
          : `Breakdate scanned ${plural(check.result.filesScanned, "file", "files")} at this commit.`}{" "}
        Docs such as Markdown are not scanned.
        {skipped.length > 0 && ` Skipped: ${skipped.join(", ")}.`}
      </p>
      <p>
        Compared against {n(events.length)} dated events from {PROVIDERS} providers. Data as of{" "}
        <time dateTime={check.dataAsOf ?? DATA_AS_OF}>{formatDate(check.dataAsOf ?? DATA_AS_OF)}</time>. Dates marked &quot;Reported, check
        vendor&quot; come from community trackers, not the vendor&apos;s own page.
      </p>
    </div>
  );
}

export interface CheckResultProps {
  check: CheckSuccess;
  /** UTC "YYYY-MM-DD" for day counts. Use check.scanDay so counts match the finding messages. */
  today: string;
  /** Shown under the header, e.g. that the repo was renamed. */
  notice?: ReactNode;
}

export { checkJsonPath } from "@/lib/checker/pages";

export function CheckResult({ check, today, notice }: CheckResultProps) {
  const { repo, commitSha, result } = check;
  const [owner, name] = repo.split("/") as [string, string];
  // The stored list may be capped for very large repos. Counts always come from the whole scan.
  const findings = result.findings;
  const total = Math.max(check.totalFindings, findings.length);
  const earliest = result.earliest;
  const earliestEvent = earliest ? getEvent(earliest.eventId) : undefined;
  const days = earliest ? daysBetween(today, earliest.date) : null;
  const repoUrl = githubRepoUrl(repo);
  const commitUrl = githubCommitUrl(repo, commitSha);
  const capped = total > findings.length;
  const jsonHref = checkJsonPath(repo);
  const allHref = findingsPath(repo);
  // The page gets only what it shows: group summaries (no rows) and the first few rows.
  const groups = summarizeGroups(findings, result.byEvent);
  const preview = orderedFindings(findings).slice(0, PREVIEW_ROWS);

  let headline: string | null = null;
  if (days !== null) headline = days > 0 ? `Breaks in ${plural(days, "day", "days")}` : days === 0 ? "Breaks today" : `Broke ${plural(-days, "day", "days")} ago`;
  else if (total > 0) headline = findings.some((f) => f.check) ? "No breaks found, but check these lines" : "Nothing stops working";

  const dashboard = signInPath(`/app?add=${encodeURIComponent(repo)}`);
  const canFix = Boolean(check.fix && check.fix.edits > 0);

  return (
    <div className={`container ${styles.page}`}>
      {/* The answer first: which repo, when it breaks, what to do. Then the details of the check. */}
      <div className={styles.top}>
        <h1 className={styles.repo}>
          {repoUrl ? (
            <a href={repoUrl} rel="noopener noreferrer" target="_blank">
              {owner}/<wbr />
              {name}
              <span className="visually-hidden"> (opens on GitHub in a new tab)</span>
            </a>
          ) : (
            repo
          )}
        </h1>
        {notice}

        {headline ? (
          <section className={styles.verdict} aria-labelledby="verdict-title">
            <div className={styles.verdictText}>
              <h2 id="verdict-title" className={styles.verdictTitle}>
                {headline}
              </h2>
              <p className={styles.lead}>{verdictLead(check, today)}</p>
              <p className={styles.actions}>
                {canFix && <ButtonLink href={dashboard}>Get the fix as a pull request</ButtonLink>}
                <a href="#next-title">{canFix ? "Watch, share or add the badge" : "Watch, fix or add the badge"}</a>
              </p>
            </div>
            {earliest && (
              <Countdown
                className={styles.leaf}
                variant="leaf"
                date={earliest.date}
                today={today}
                caption={earliestEvent?.title}
                confidence={earliestEvent?.confidence ?? findings.find((f) => f.eventId === earliest.eventId)?.confidence}
                sourceUrl={safeExternalUrl(earliestEvent?.sources[0]?.url) ?? undefined}
              />
            )}
          </section>
        ) : (
          <EmptyState title={`No dated breakages found in ${plural(result.filesScanned, "file", "files")}`}>
            <p>
              Nothing in this repo uses a model, endpoint or service on the shutdown list. Check again after you change models, or watch the repo
              to hear about new dates.
            </p>
          </EmptyState>
        )}

        <div className={styles.headMeta}>
          <p>
            Checked <time dateTime={check.scannedAt}>{formatDate(check.scanDay)}</time>
            {check.cached ? " (saved result)" : ""} at commit{" "}
            {commitUrl ? (
              <a href={commitUrl} rel="noopener noreferrer" target="_blank">
                <code>{commitSha.slice(0, 7)}</code>
              </a>
            ) : (
              <code>{commitSha.slice(0, 7)}</code>
            )}
            {check.defaultBranch && (
              <>
                {" "}
                on <code>{check.defaultBranch}</code>
              </>
            )}
            , {plural(result.filesScanned, "file", "files")} scanned.
          </p>
          <FreshCheckForm repo={repo} label="Check the latest commit" />
        </div>
      </div>

      {total > 0 && (
        <section className={styles.section} aria-labelledby="fix-title">
          <h2 id="fix-title">{canFix ? "The fix" : "What to change"}</h2>
          <FixPreview repo={repo} commitSha={commitSha} fix={check.fix} />
        </section>
      )}

      {findings.length > 0 && (
        <section className={styles.section} aria-labelledby="findings-title">
          <div className={styles.sectionTop}>
            <h2 id="findings-title">What breaks, by date</h2>
            <p className={styles.sectionIntro}>
              {capped
                ? `This repo has ${n(total)} findings. Breakdate keeps ${n(findings.length)} of them, the first ones for each event. The counts are for all ${n(total)}. `
                : ""}
              Open a line to see what to do and where the date comes from.
            </p>
          </div>
          <GroupList findingsHref={allHref} {...groupDays(groups.slice(0, GROUPS_SHOWN), today)} />
          {groups.length > GROUPS_SHOWN && (
            <p className={styles.more}>
              {plural(groups.length - GROUPS_SHOWN, "more group is", "more groups are")} not listed here. <a href={allHref}>See every finding</a>.
            </p>
          )}
          <div className={styles.sub}>
            <h3>First lines to change</h3>
            <FindingTable
              repo={repo}
              commitSha={commitSha}
              findings={preview}
              caption={preview.length === 1 ? "The first finding by date" : `The first ${plural(preview.length, "finding", "findings")} by date`}
              eventHref={(id) => findingsPath(repo, { event: id })}
            />
            <p className={styles.more}>
              {findings.length > preview.length && (
                <>
                  <a href={allHref}>See all {n(findings.length)} findings</a>.{" "}
                </>
              )}
              <a href={jsonHref}>The JSON results</a> list {capped ? `the ${n(findings.length)} kept` : "them all"}.
              {capped && (
                <>
                  {" "}
                  Run <code>npx breakdate check --all</code> in the repo for the full list.
                </>
              )}
            </p>
          </div>
        </section>
      )}

      <NextSteps repo={repo} hasFindings={total > 0} fixEdits={check.fix ? check.fix.edits : null} brokeAlready={days !== null && days < 0} />

      <div className={styles.end}>
        <section className={styles.sub} aria-labelledby="another-title">
          <h2 id="another-title">Check another repo</h2>
          <CheckForm id="check-another" />
        </section>
        <section className={styles.sub} aria-labelledby="checked-title">
          <h2 id="checked-title">What Breakdate read</h2>
          <WhatWeChecked check={check} />
        </section>
      </div>
    </div>
  );
}
