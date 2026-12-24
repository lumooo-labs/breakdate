// Days until a break date. Two looks: "inline" for tables and sentences, "leaf" (a wall-calendar
// page) for the one date that matters on a screen. Owner: web-scaffold.
//
// Days are counted in whole UTC days with @breakdate/core. Pass `today` from the server when you
// have it; otherwise the current UTC day at render time is used. Statically rendered pages freeze
// the count at build time, so revalidate them at least daily (export const revalidate = 3600).
import { daysBetween, formatDate } from "@breakdate/core";
import type { ReactNode } from "react";
import { ConfidenceBadge } from "./Badge";
import styles from "./Countdown.module.css";

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** Today's date in UTC, "YYYY-MM-DD". */
export function todayUtc(now: Date = new Date()): string {
  return now.toISOString().slice(0, 10);
}

/** "23 days left", "1 day left", "Today", "1 day ago", "40 days ago". */
export function daysLeftText(days: number): string {
  if (days === 0) return "Today";
  if (days === 1) return "1 day left";
  if (days > 1) return `${days} days left`;
  if (days === -1) return "1 day ago";
  return `${-days} days ago`;
}

/** breaks: passed or within 30 days. changes: within 90 days. info: later. */
export function countdownTone(days: number): "breaks" | "changes" | "info" {
  if (days <= 30) return "breaks";
  if (days <= 90) return "changes";
  return "info";
}

function safeDays(today: string, date: string): number | null {
  try {
    return daysBetween(today, date);
  } catch {
    return null;
  }
}

export interface CountdownProps {
  /** ISO date, "YYYY-MM-DD". */
  date: string;
  /** ISO date treated as today. Default: the current UTC day. */
  today?: string;
  variant?: "inline" | "leaf";
  /** Leaf only: one line under the count, e.g. "OpenAI shuts down gpt-4o". */
  caption?: ReactNode;
  /** Show "Reported, check vendor" for tracker dates (rule: every date has a source). */
  confidence?: "official" | "tracker";
  sourceUrl?: string;
  /** Inline only: show the date before the count. Default true. Hide it in a "days left" column. */
  showDate?: boolean;
  className?: string;
}

export function Countdown({ date, today, variant = "inline", caption, confidence, sourceUrl, showDate = true, className }: CountdownProps) {
  const days = safeDays(today ?? todayUtc(), date);
  const tone = days === null ? "info" : countdownTone(days);
  const pretty = formatDate(date);
  const count =
    days === null ? null : (
      <span className={styles.days}>
        <span className={styles.mark} aria-hidden="true" />
        {daysLeftText(days)}
      </span>
    );
  const badge = confidence ? <ConfidenceBadge confidence={confidence} sourceUrl={sourceUrl} /> : null;

  if (variant === "leaf") {
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date);
    return (
      <div className={[styles.leaf, styles[tone], className].filter(Boolean).join(" ")}>
        <time dateTime={date} className="visually-hidden">
          {pretty}
        </time>
        <span className={styles.band} aria-hidden="true">
          {m ? `${MONTHS[Number(m[2]) - 1] ?? ""} ${m[1]}` : pretty}
        </span>
        <span className={styles.day} aria-hidden="true">
          {m ? Number(m[3]) : ""}
        </span>
        {count}
        {(caption || badge) && (
          <span className={styles.caption}>
            {caption}
            {caption && badge ? " " : null}
            {badge}
          </span>
        )}
      </div>
    );
  }

  return (
    <span className={[styles.inline, styles[tone], className].filter(Boolean).join(" ")}>
      <time dateTime={date} className={showDate ? styles.date : "visually-hidden"}>
        {pretty}
      </time>
      {count}
      {badge}
    </span>
  );
}
