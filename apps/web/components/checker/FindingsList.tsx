// /check/owner/name/findings: every stored finding of a check, 50 a page, or one event's findings
// with what to do and the sources. Server component; reads only the stored result it is given.
// Owner: web-weight.
import Link from "next/link";
import type { ReactNode } from "react";
import { formatDate } from "@breakdate/core";
import { getEvent } from "@breakdate/data";
import { Button } from "@/components/ui/Button";
import { Countdown } from "@/components/ui/Countdown";
import { Field, Select } from "@/components/ui/Field";
import type { CheckSuccess } from "@/lib/checker";
import { checkPath } from "@/lib/checker/repo-name";
import { checkJsonPath, findingsPath, groupCountsText, orderedFindings, paginateFindings, stepsPath, summarizeGroups, type GroupSummary } from "@/lib/checker/pages";
import { EventOptions, type EventOption } from "./EventOptions";
import { FindingTable, GroupDetails } from "./FindingGroups";
import { fixNowFits, PaidSection } from "./PaidOptions";
import { Pager } from "./Pager";
import styles from "./checker.module.css";

const n = (x: number) => x.toLocaleString("en-US");

/** One picker option per event (an event almost always has one date), in date order. */
function eventOptions(groups: readonly GroupSummary[]): EventOption[] {
  const out: EventOption[] = [];
  const seen = new Set<string>();
  for (const g of groups) {
    if (seen.has(g.eventId)) continue;
    seen.add(g.eventId);
    const total = groups.reduce((a, x) => (x.eventId === g.eventId ? a + x.total : a), 0);
    out.push([g.eventId, `${formatDate(g.date)}: ${getEvent(g.eventId)?.title ?? g.eventId} (${n(total)})`]);
  }
  return out;
}

/** Commit, day of the check, and a note when day counts in the messages are from an earlier day. */
export function StoredMeta({ check, today, children }: { check: CheckSuccess; today: string; children?: ReactNode }) {
  return (
    <div className={styles.checked}>
      <p>
        From the saved check of commit <code>{check.commitSha.slice(0, 7)}</code>
        {check.defaultBranch ? (
          <>
            {" "}
            on <code>{check.defaultBranch}</code>
          </>
        ) : null}
        , <time dateTime={check.scannedAt}>{formatDate(check.scanDay)}</time>.
        {check.scanDay !== today ? ` Day counts in the messages are from ${formatDate(check.scanDay)}.` : ""}{" "}
        <Link href={checkPath(check.repo)}>Back to the result</Link>.
      </p>
      {children}
    </div>
  );
}

export interface FindingsListProps {
  check: CheckSuccess;
  /** Show only this event's findings (an id from the stored findings). */
  event?: string;
  /** Raw ?page= value. */
  page?: string | string[];
  /** UTC "YYYY-MM-DD" for day counts. */
  today: string;
}

export function FindingsList({ check, event, page, today }: FindingsListProps) {
  const { repo, commitSha, result } = check;
  const stored = result.findings;
  const total = Math.max(check.totalFindings, stored.length);
  const groups = summarizeGroups(stored, result.byEvent);
  const known = event !== undefined && groups.some((g) => g.eventId === event);
  const eventId = known ? event : undefined;
  const all = orderedFindings(eventId ? stored.filter((f) => f.eventId === eventId) : stored);
  const paged = paginateFindings(all, page, !eventId);
  const own = eventId ? groups.filter((g) => g.eventId === eventId) : [];
  const ev = eventId ? getEvent(eventId) : undefined;
  const title = eventId ? (ev?.title ?? eventId) : "Every finding";
  const first = paged.items[0];
  // One event's counts over all its date groups (almost always one).
  const mine = own.length
    ? own.reduce((a, g) => ({ ...a, total: a.total + g.total, stored: a.stored + g.stored, breaking: a.breaking + g.breaking, fixable: a.fixable + g.fixable }))
    : undefined;

  return (
    <div className={`container ${styles.page}`}>
      <header className={styles.head}>
        <p className={styles.eyebrow}>
          <Link href="/check">Public repo check</Link> / <Link href={checkPath(repo)}>{repo}</Link>
        </p>
        <h1 className={styles.repo}>{title}</h1>
        <StoredMeta check={check} today={today}>
          <p>
            {mine
              ? `${groupCountsText(mine)} in ${repo}. `
              : `${n(total)} ${total === 1 ? "finding" : "findings"} in ${repo}, in ${n(groups.length)} ${groups.length === 1 ? "group" : "groups"} by date and event. `}
            {!mine && total > stored.length && `Breakdate keeps ${n(stored.length)} of them, the first ones for each event. `}
            {mine && mine.total > mine.stored && `Breakdate keeps the first ${n(mine.stored)}. `}
            {paged.total > 0 && `Showing ${n(paged.start + 1)} to ${n(paged.start + paged.items.length)} of ${n(paged.total)}.`}
          </p>
          {event !== undefined && !known && <p role="status">This check has no findings for that event, so every finding is listed.</p>}
        </StoredMeta>
      </header>

      <form method="get" action={findingsPath(repo)} className={styles.filter} aria-label="Choose a date and event">
        <Field id="f-event" label="Date and event">
          <Select id="f-event" name="event" defaultValue={eventId ?? ""}>
            <option value="">Every date and event ({n(stored.length)})</option>
            <EventOptions options={eventOptions(groups)} />
          </Select>
        </Field>
        <Button type="submit" variant="secondary">
          Show findings
        </Button>
      </form>

      {eventId && first && (
        <section className={styles.group} aria-labelledby="event-title">
          <div className={styles.when}>
            <p className={styles.date}>
              <time dateTime={first.date}>{formatDate(first.date)}</time>
            </p>
            <Countdown date={first.date} today={today} showDate={false} />
          </div>
          <div className={styles.groupBody}>
            <h2 id="event-title" className={styles.groupTitle}>
              What to do
            </h2>
            <GroupDetails eventId={eventId} confidence={first.confidence} first={first} label={false} />
          </div>
        </section>
      )}

      <section className={styles.section} aria-labelledby="rows-title">
        <h2 id="rows-title" className="visually-hidden">
          Findings
        </h2>
        {paged.items.length > 0 ? (
          <FindingTable
            repo={repo}
            commitSha={commitSha}
            findings={paged.items}
            caption={`${title}: findings ${n(paged.start + 1)} to ${n(paged.start + paged.items.length)} of ${n(paged.total)}`}
            eventHref={eventId ? undefined : (id) => findingsPath(repo, { event: id })}
          />
        ) : (
          <p>No dated breakages were found in this repo.</p>
        )}
        <Pager page={paged.page} pages={paged.pages} label="Finding pages" href={(p) => findingsPath(repo, { event: eventId, page: p })} />
        <p className={styles.more}>
          <a href={checkJsonPath(repo)}>The JSON results</a> list every stored finding.
          {total > stored.length && (
            <>
              {" "}
              Run <code>npx breakdate check --all</code> in the repo for the full list.
            </>
          )}
          {check.fix && check.fix.manual.length > 0 && (
            <>
              {" "}
              <a href={stepsPath(repo)}>Steps to do by hand</a>.
            </>
          )}
        </p>
      </section>

      {total > 0 && <PaidSection fixNow={fixNowFits(check.fix?.edits)} />}
    </div>
  );
}
