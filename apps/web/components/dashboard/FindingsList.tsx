// Findings of one scan, grouped by event (date order), like the public checker. Owner: web-dashboard.
import { groupFindings, type ScanResult } from "@breakdate/core";
import { getEvent } from "@breakdate/data";
import { SeverityBadge } from "@/components/ui/Badge";
import { EmptyState } from "@/components/ui/EmptyState";
import { EventDate } from "./EventDate";
import styles from "./dashboard.module.css";

const CONTEXT: Record<string, string> = {
  code: "Code",
  config: "Config",
  env: "Env file",
  docs: "Docs",
  test: "Test",
  notebook: "Notebook",
};

/** Rows shown per event before "and N more". */
const MAX_ROWS = 200;

export function FindingsList({ result, today, repoUrl, commitSha }: { result: ScanResult; today: string; repoUrl?: string; commitSha?: string | null }) {
  const groups = groupFindings(result.findings);
  if (groups.length === 0) {
    return (
      <EmptyState title="No breaking lines found" titleLevel={3}>
        <p>
          Breakdate checked {result.filesScanned} {result.filesScanned === 1 ? "file" : "files"} against every shutdown it knows. The weekly scan will tell you if
          that changes.
        </p>
      </EmptyState>
    );
  }
  const lineUrl = (file: string, line: number) =>
    repoUrl && commitSha ? `${repoUrl}/blob/${commitSha}/${file.split("/").map(encodeURIComponent).join("/")}#L${line}` : undefined;

  return (
    <div className={styles.events}>
      {groups.map((g) => {
        const ev = getEvent(g.eventId);
        const shown = g.findings.slice(0, MAX_ROWS);
        return (
          <section key={`${g.date}-${g.eventId}`} className={styles.event} aria-label={ev?.title ?? g.eventId}>
            <div className={styles.eventHead}>
              <h3 className={styles.eventTitle}>{ev?.title ?? g.eventId}</h3>
              <EventDate date={g.date} eventId={g.eventId} today={today} showSource />
            </div>
            {ev?.summary && <p className={styles.eventSummary}>{ev.summary}</p>}
            <ul className={styles.finds}>
              {shown.map((f, i) => {
                const url = lineUrl(f.file, f.line);
                const where = `${f.file}:${f.line}`;
                const swap = f.replacement && f.ruleId === "model-id" ? f.replacement : undefined;
                return (
                  <li key={`${f.file}:${f.line}:${f.column}:${f.ruleId}:${i}`}>
                    <div className={styles.findWhere}>
                      {url ? (
                        <a href={url} className={styles.loc} rel="noopener noreferrer" target="_blank">
                          {where}
                          <span className="visually-hidden"> (opens GitHub in a new tab)</span>
                        </a>
                      ) : (
                        <span className={styles.loc}>{where}</span>
                      )}
                      {f.context !== "code" && <span className={styles.sub}>{CONTEXT[f.context] ?? f.context}</span>}
                    </div>
                    <div className={styles.findWhat}>
                      <p className={styles.swap}>
                        {swap ? (
                          <>
                            <del>
                              <span className="visually-hidden">Old: </span>
                              {f.match}
                            </del>{" "}
                            <ins>
                              <span className="visually-hidden">New: </span>
                              {swap}
                            </ins>
                          </>
                        ) : (
                          <code>{f.match}</code>
                        )}
                      </p>
                      <p>
                        {f.message}
                        {f.docsUrl && (
                          <>
                            {" "}
                            <a href={f.docsUrl} rel="noopener noreferrer" target="_blank">
                              Docs<span className="visually-hidden"> (opens in a new tab)</span>
                            </a>
                          </>
                        )}
                      </p>
                    </div>
                    <div className={styles.findTags}>
                      <SeverityBadge severity={f.severity}>{f.check ? "Check" : undefined}</SeverityBadge>
                      <span>{f.fixable ? "Breakdate can fix" : f.fineTune ? "By hand (fine-tune)" : "By hand"}</span>
                    </div>
                  </li>
                );
              })}
            </ul>
            {g.findings.length > shown.length && (
              <p className="muted">
                And {g.findings.length - shown.length} more. Run <code>npx breakdate check --all</code> in the repo to see every line.
              </p>
            )}
          </section>
        );
      })}
    </div>
  );
}
