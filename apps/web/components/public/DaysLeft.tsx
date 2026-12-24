"use client";
// Days left on model pages. Owner: web-public.
//
// Model pages render per request, so the server's count is right when the page is sent. A tab left
// open past midnight UTC would then show yesterday's count, so this island starts with the server's
// count (no hydration mismatch) and, after it mounts, recounts from the browser's UTC date if the day
// has changed. It imports nothing from @breakdate/core or @breakdate/data, so the dataset stays on the server.
import { useEffect, useState } from "react";
import { dayDiff, daysLeftWords, daysTone, utcToday } from "@/lib/public/dates";
import styles from "./DaysLeft.module.css";

export interface DaysLeftProps {
  /** ISO date of the break. */
  date: string;
  /** The server's UTC day when it rendered the page. */
  today: string;
  className?: string;
}

export function DaysLeft({ date, today, className }: DaysLeftProps) {
  const [now, setNow] = useState(today);
  useEffect(() => {
    const t = utcToday();
    if (t !== today) setNow(t);
  }, [today]);
  const days = dayDiff(now, date);
  if (days === null) return null;
  return (
    <span className={[styles.days, styles[daysTone(days)], className].filter(Boolean).join(" ")}>
      <span className={styles.mark} aria-hidden="true" />
      {daysLeftWords(days)}
    </span>
  );
}
