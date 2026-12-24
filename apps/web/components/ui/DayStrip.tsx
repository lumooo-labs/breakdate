// Thirteen weeks from today, one cell a week, with a red block on the day something breaks.
// Used by the dashboard, the landing preview and the client report. Owner: web-dashboard.
// The label is real text, so the strip reads the same without the picture.
import { daysBetween, formatDate } from "@breakdate/core";
import type { ReactNode } from "react";
import { countdownTone, daysLeftText } from "./Countdown";
import styles from "./DayStrip.module.css";

export const STRIP_WEEKS = 13;
const SPAN = STRIP_WEEKS * 7;

function gap(today: string, date: string): number | null {
  try {
    return daysBetween(today, date);
  } catch {
    return null;
  }
}

export interface DayStripProps {
  today: string;
  /** ISO date of the break, or null when there is none. */
  date: string | null;
  /** Shown on the strip when there is no date, e.g. "No breaks found". */
  empty?: ReactNode;
}

export function DayStrip({ today, date, empty }: DayStripProps) {
  const days = date ? gap(today, date) : null;
  if (!date || days === null) {
    return (
      <div className={`${styles.strip} ${styles.none}`}>
        <span className={styles.empty}>{empty}</span>
      </div>
    );
  }
  const at = Math.min(Math.max(days, 0), SPAN - 2) / SPAN;
  const tone = countdownTone(days);
  return (
    <div className={`${styles.strip} ${styles[tone]}`}>
      <span className={styles.run} style={{ width: `${at * 100}%` }} aria-hidden="true" />
      <span className={`${styles.pin} ${at > 0.55 ? styles.left : styles.right}`} style={{ left: `${at * 100}%` }}>
        <span className={styles.label}>
          <time dateTime={date}>{formatDate(date)}</time> <span>{daysLeftText(days)}</span>
        </span>
      </span>
    </div>
  );
}

/** Month names above a column of strips. Decorative: every strip says its own date. */
export function DayStripScale({ today }: { today: string }) {
  const start = Date.parse(`${today}T00:00:00Z`);
  const marks: { label: string; at: number }[] = [];
  for (let d = 1; d < SPAN; d++) {
    const x = new Date(start + d * 86_400_000);
    if (x.getUTCDate() === 1) marks.push({ label: x.toLocaleString("en-GB", { month: "short", timeZone: "UTC" }), at: d / SPAN });
  }
  return (
    <span className={styles.scale} aria-hidden="true">
      <span style={{ left: 0 }}>Today</span>
      {marks
        .filter((m) => m.at > 0.08)
        .map((m) => (
          <span key={m.label} style={{ left: `${m.at * 100}%` }}>
            {m.label}
          </span>
        ))}
    </span>
  );
}
