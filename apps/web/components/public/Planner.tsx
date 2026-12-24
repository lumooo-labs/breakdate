// The wall planner: the weeks from now to a break date, with that day blown up in red. Owner: web-public.
// Every cell comes from the bundled dataset: a name in a cell is a vendor that switches something off
// that day, on its own official page. The grid is a picture (one label for screen readers); the same
// dates are listed as text and links right below it on the pages that use it.
import { daysBetween, formatDate } from "@breakdate/core";
import type { BreakEvent } from "@breakdate/data";
import { daysLeftText } from "@/components/ui/Countdown";
import { monthLabel, monthKey } from "@/lib/public/dates";
import { plannerWeeks } from "@/lib/public/planner";
import { isBreakingKind, providerLabel } from "@/lib/public/providers";
import styles from "./Planner.module.css";

const WEEKDAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

export interface PlannerProps {
  today: string;
  /** The day to blow up. */
  date: string;
  /** What stops that day, e.g. "OpenAI switches off 4 models". */
  caption: string;
  /** All events; the planner picks the official shutdowns in its weeks. */
  events: readonly BreakEvent[];
  className?: string;
}

export function Planner({ today, date, caption, events, className }: PlannerProps) {
  const { weeks, column, row } = plannerWeeks(today, date);
  const from = weeks[0]![0]!.date;
  const to = weeks[weeks.length - 1]![6]!.date;
  const byDay = new Map<string, string[]>();
  for (const e of events) {
    if (e.date < from || e.date > to || e.confidence !== "official" || !isBreakingKind(e.kind)) continue;
    const names = byDay.get(e.date) ?? [];
    const name = providerLabel(e.provider).replace(/ \(.*\)$/, "");
    if (!names.includes(name)) names.push(name);
    byDay.set(e.date, names);
  }
  const days = daysBetween(today, date);
  // The block grows to the right and down, over days that come after the break. Late in the week it
  // grows to the left instead, so it never leaves the planner.
  const side = column >= 5 ? styles.growLeft : styles.growRight;
  return (
    <div
      className={[styles.planner, className].filter(Boolean).join(" ")}
      role="img"
      aria-label={`Planner from ${formatDate(from)} to ${formatDate(to)}. ${formatDate(date)}, ${daysLeftText(days).toLowerCase()}: ${caption}.`}
    >
      <div className={styles.weekdays}>
        {WEEKDAYS.map((d) => (
          <span key={d}>{d}</span>
        ))}
      </div>
      <div className={styles.cells}>
        {/* Every cell is placed by hand: the block shares a cell with its day and must not push the rest along. */}
        {weeks.flat().map((d, i) => {
          const names = byDay.get(d.date) ?? [];
          return (
            <div key={d.date} className={`${styles.cell} ${styles[d.state]}`} style={{ gridColumn: (i % 7) + 1, gridRow: Math.floor(i / 7) + 1 }}>
              <span className={styles.num}>
                {d.day}
                {d.month && <span className={styles.month}> {d.month}</span>}
              </span>
              {d.state === "today" && <span className={styles.todayLabel}>Today</span>}
              {d.state !== "target" && d.state !== "past" && names.length > 0 && (
                <span className={styles.names}>
                  {names.slice(0, 2).map((n) => (
                    <span key={n}>{n}</span>
                  ))}
                  {names.length > 2 && <span>{`+${names.length - 2} more`}</span>}
                </span>
              )}
            </div>
          );
        })}
        <div className={`${styles.block} ${side}`} style={{ gridColumn: column + 1, gridRow: row + 1 }}>
          <div className={styles.blockInner}>
            <span className={styles.blockMonth}>{monthLabel(monthKey(date))}</span>
            <span className={styles.blockDay}>{Number(date.slice(8))}</span>
            <span className={styles.blockCount}>{daysLeftText(days)}</span>
            <span className={styles.blockCaption}>{caption}</span>
          </div>
        </div>
      </div>
    </div>
  );
}
