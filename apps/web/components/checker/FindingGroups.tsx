// Finding rows with file:line links to GitHub, and the "what to do" block of one event.
// Owner: web-checker; page weight: web-weight.
// Paths and matched text come from the repo: they render as text (React escapes them), invisible
// characters are shown as <U+XXXX>, and links are built only by lib/checker/links.ts.
// Callers pass only the rows they show (a page of 50 at most): see lib/checker/pages.ts.
import { formatDate, LUNA_DOCS_URL, LUNA_RULE, type Finding } from "@breakdate/core";
import { getEvent } from "@breakdate/data";
import { Badge, ConfidenceBadge, SeverityBadge } from "@/components/ui/Badge";
import { Table, Td, Th } from "@/components/ui/Table";
import { githubBlobUrl, safeExternalUrl, visibleText } from "@/lib/checker/links";
import styles from "./checker.module.css";

export function FindingLocation({ repo, commitSha, file, line }: { repo: string; commitSha: string; file: string; line: number }) {
  const href = githubBlobUrl(repo, commitSha, file, line);
  const label = `${visibleText(file)}:${line}`;
  return href ? (
    <a className={styles.where} href={href} rel="noopener noreferrer" target="_blank">
      {label}
      <span className="visually-hidden"> (opens on GitHub in a new tab)</span>
    </a>
  ) : (
    <span className={styles.where}>{label}</span>
  );
}

/**
 * What to do about one event: its summary, the replacement, its confidence and every source.
 * label false: the caller already has a "What to do" heading.
 */
export function GroupDetails({
  eventId,
  confidence,
  first,
  label = true,
}: {
  eventId: string;
  confidence: "official" | "tracker";
  first?: Finding;
  label?: boolean;
}) {
  const event = getEvent(eventId);
  const replacement = event?.replacements?.[0] ?? first?.replacement;
  const luna = event?.migrationRules?.includes(LUNA_RULE);
  const fallbackSource = safeExternalUrl(first?.docsUrl) ?? undefined;
  return (
    <div className={styles.todo}>
      {label && <p className={styles.todoLabel}>What to do</p>}
      {event?.summary ? <p>{event.summary}</p> : first ? <p>{first.message}</p> : null}
      {replacement && (
        <p>
          Replacement: <code>{replacement}</code>.
          {luna && (
            <>
              {" "}
              <a href={LUNA_DOCS_URL} rel="noopener noreferrer" target="_blank">
                OpenAI&apos;s migration guide
                <span className="visually-hidden"> (opens in a new tab)</span>
              </a>{" "}
              lists the parameter changes.
            </>
          )}
        </p>
      )}
      <p className={styles.sources}>
        <ConfidenceBadge confidence={confidence} />{" "}
        {event?.sources.map((s, i) => {
          const url = safeExternalUrl(s.url);
          return (
            <span key={s.url}>
              {i > 0 ? ", " : "Source: "}
              {url ? (
                <a href={url} rel="noopener noreferrer" target="_blank">
                  {s.title}
                </a>
              ) : (
                s.title
              )}{" "}
              (checked {formatDate(s.checkedOn)})
            </span>
          );
        }) ??
          (fallbackSource ? (
            <a href={fallbackSource} rel="noopener noreferrer" target="_blank">
              Source
            </a>
          ) : null)}
      </p>
    </div>
  );
}

function FindingRow({ repo, commitSha, f }: { repo: string; commitSha: string; f: Finding }) {
  return (
    <tr>
      <Td>
        <SeverityBadge severity={f.severity}>{f.check ? "Check" : undefined}</SeverityBadge>
      </Td>
      <Td>
        <FindingLocation repo={repo} commitSha={commitSha} file={f.file} line={f.line} />
      </Td>
      <Td>
        <code>{visibleText(f.match)}</code>
      </Td>
      <Td className={styles.message}>
        {f.message}
        <span className={styles.rowDate}>{`Date: ${formatDate(f.date)}`}</span>
      </Td>
      <Td nowrap>
        {f.fixable ? (
          <Badge tone="safe">Safe fix</Badge>
        ) : (
          <Badge tone="neutral" mark={false}>
            By hand
          </Badge>
        )}
      </Td>
    </tr>
  );
}

export interface FindingTableProps {
  /** "Owner/Name" as GitHub spells it. */
  repo: string;
  commitSha: string;
  /** The rows to show, already in date and event order. */
  findings: readonly Finding[];
  caption: string;
  /**
   * Link for an event's heading row, e.g. "/check/Owner/Name/findings?event=ID". When set, a heading
   * row (date, event, confidence and source) starts each run of rows from one date and event.
   */
  eventHref?: (eventId: string) => string;
}

const COLUMNS = 5;

/** Short confidence and source for a heading row (one per event on a page, so kept light). */
function RunConfidence({ confidence, url }: { confidence: "official" | "tracker"; url?: string }) {
  if (confidence === "official") return url ? <a href={url}>Official source</a> : <>Official</>;
  return (
    <>
      <Badge tone="changes">Reported, check vendor</Badge>
      {url && (
        <>
          {" "}
          <a href={url}>source</a>
        </>
      )}
    </>
  );
}

export function FindingTable({ repo, commitSha, findings, caption, eventHref }: FindingTableProps) {
  // Runs of consecutive rows with the same date and event.
  const runs: { key: string; rows: Finding[] }[] = [];
  for (const f of findings) {
    const key = `${f.date}|${f.eventId}`;
    const last = runs[runs.length - 1];
    if (eventHref && last && last.key === key) last.rows.push(f);
    else if (eventHref || !last) runs.push({ key, rows: [f] });
    else last.rows.push(f);
  }
  return (
    // Under 40rem each row becomes a block (checker.module.css): file:line, what breaks, date, what to do.
    <Table caption={caption} hideCaption className={styles.findingTable}>
      <thead>
        <tr>
          <Th>Severity</Th>
          <Th>Where</Th>
          <Th>Found</Th>
          <Th>What happens</Th>
          <Th>Fix</Th>
        </tr>
      </thead>
      {runs.map((run) => {
        const first = run.rows[0]!;
        const event = eventHref ? getEvent(first.eventId) : undefined;
        return (
          <tbody key={`${run.key}|${first.file}:${first.line}:${first.column}`}>
            {eventHref && (
              <tr>
                <th colSpan={COLUMNS} scope="rowgroup" className={styles.runHead}>
                  <time dateTime={first.date}>{formatDate(first.date)}</time>: <a href={eventHref(first.eventId)}>{event?.title ?? first.eventId}</a>{" "}
                  <RunConfidence confidence={first.confidence} url={safeExternalUrl(event?.sources[0]?.url ?? first.docsUrl) ?? undefined} />
                </th>
              </tr>
            )}
            {run.rows.map((f) => (
              <FindingRow key={`${f.file}:${f.line}:${f.column}:${f.ruleId}:${f.eventId}`} repo={repo} commitSha={commitSha} f={f} />
            ))}
          </tbody>
        );
      })}
    </Table>
  );
}
