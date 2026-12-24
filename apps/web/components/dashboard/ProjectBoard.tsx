// The planner board: every project on one 13-week strip, grouped by client, with the one thing to
// do next at the end of the row. Owner: web-dashboard.
import { formatDate } from "@breakdate/core";
import { getEvent } from "@breakdate/data";
import Link from "next/link";
import { Badge } from "@/components/ui/Badge";
import { ButtonLink } from "@/components/ui/Button";
import { DayStrip, DayStripScale } from "@/components/ui/DayStrip";
import { safeDaysLeft, type ClientGroup, type ProjectRow, type ProjectState } from "@/lib/dashboard/overview";
import { StateBadge } from "./StateBadge";
import styles from "./ProjectBoard.module.css";

const EMPTY: Record<ProjectState, string> = {
  breaks: "No break date found",
  changes: "Nothing stops working. Some lines are worth a look",
  safe: "No break date found",
  "not-scanned": "Not scanned yet",
  scanning: "Scanning now. Refresh in a minute",
  error: "No finished scan yet",
  "no-access": "Not scanned while paused",
};

function lastScan(r: ProjectRow): string {
  const at = r.project.lastScanAt;
  return at ? `Scanned ${formatDate(at.toISOString().slice(0, 10))}` : "Never scanned";
}

function lines(n: number, past: boolean): string {
  const count = `${n.toLocaleString("en-US")} ${n === 1 ? "line" : "lines"}`;
  return past ? `${count} no longer ${n === 1 ? "works" : "work"}` : `${count} ${n === 1 ? "stops" : "stop"} working`;
}

function Row({ r, today }: { r: ProjectRow; today: string }) {
  const done = r.lastDone;
  const event = done?.result?.earliest ? getEvent(done.result.earliest.eventId) : undefined;
  const [owner, name] = r.project.repoFullName.split("/") as [string, string];
  const findings = done?.result?.findings.length ?? 0;
  const canFix = Boolean(r.project.installationId) && !r.pausedReason && findings > 0 && r.openFixPrs === 0 && (r.state === "breaks" || r.state === "changes");
  return (
    <li className={styles.row}>
      <div className={styles.project}>
        <Link href={`/app/projects/${r.project.id}`} className={styles.link} aria-label={r.project.repoFullName}>
          {name}
        </Link>
        <p className={styles.small}>
          {owner}, {r.project.private ? "private" : "public"}
          <br />
          {lastScan(r)}
        </p>
      </div>
      <div className={styles.when}>
        <DayStrip today={today} date={done?.earliestDate ?? null} empty={done ? EMPTY[r.state === "error" || r.state === "scanning" ? "safe" : r.state] : EMPTY[r.state]} />
        {event && done && (
          <p className={styles.small}>
            {event.title}. {lines(done.breakingCount, (safeDaysLeft(today, done.earliestDate) ?? 0) < 0)}.
            {event.confidence === "tracker" && " Reported, check vendor."}
          </p>
        )}
      </div>
      <div className={styles.next}>
        {r.openFixPrs > 0 && (
          <Badge tone="accent" mark={false}>
            {r.openFixPrs === 1 ? "Fix PR open" : `${r.openFixPrs} fix PRs open`}
          </Badge>
        )}
        {canFix && (
          <ButtonLink href={`/app/projects/${r.project.id}/fix`} variant={r.state === "breaks" ? "primary" : "secondary"} size="sm">
            Prepare fix
          </ButtonLink>
        )}
        {!canFix && r.openFixPrs === 0 && !r.pausedReason && <StateBadge state={r.state} />}
        {r.pausedReason && (
          <>
            <Badge tone="neutral" mark={false}>
              Paused: over your plan
            </Badge>
            <p className={styles.small}>{r.pausedReason}</p>
          </>
        )}
      </div>
    </li>
  );
}

export function ProjectBoard({ groups, today }: { groups: ClientGroup[]; today: string }) {
  return (
    <div className={styles.board}>
      <div className={styles.scale}>
        <DayStripScale today={today} />
      </div>
      {groups.map((g, i) => (
        <section key={g.clientName ?? "__none"} aria-labelledby={`client-group-${i}`} className={styles.group}>
          <h2 id={`client-group-${i}`} className={styles.client}>
            {g.clientName ?? "No client"}
          </h2>
          <ul className={styles.rows}>
            {g.rows.map((r) => (
              <Row key={r.project.id} r={r} today={today} />
            ))}
          </ul>
        </section>
      ))}
    </div>
  );
}
