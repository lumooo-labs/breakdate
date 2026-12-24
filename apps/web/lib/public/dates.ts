// Small ISO date helpers. Owner: web-public.
// No imports on purpose: components/public/DaysLeft.tsx runs in the browser and must not pull in
// @breakdate/core or @breakdate/data (the dataset would end up in the client bundle).

const ISO = /^(\d{4})-(\d{2})-(\d{2})$/;
const DAY_MS = 86_400_000;
const MONTHS_LONG = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
];

/** UTC milliseconds at 00:00 of an ISO date, or NaN if it is not a real date. */
export function isoToUtcMs(iso: string): number {
  const m = ISO.exec(iso);
  if (!m) return Number.NaN;
  const y = Number(m[1]);
  const mo = Number(m[2]) - 1;
  const d = Number(m[3]);
  const t = Date.UTC(y, mo, d);
  const back = new Date(t);
  if (back.getUTCFullYear() !== y || back.getUTCMonth() !== mo || back.getUTCDate() !== d) return Number.NaN;
  return t;
}

/** Whole UTC days from `today` to `date`; null if either is not an ISO date. */
export function dayDiff(today: string, date: string): number | null {
  const a = isoToUtcMs(today);
  const b = isoToUtcMs(date);
  if (Number.isNaN(a) || Number.isNaN(b)) return null;
  return Math.round((b - a) / DAY_MS);
}

/** The current UTC day, "YYYY-MM-DD". */
export function utcToday(now: Date = new Date()): string {
  return now.toISOString().slice(0, 10);
}

/** "2027-01-14" plus 1 -> "2027-01-15". Throws on a bad date. */
export function addDays(iso: string, days: number): string {
  const t = isoToUtcMs(iso);
  if (Number.isNaN(t)) throw new Error(`Not an ISO date: ${iso}`);
  return new Date(t + days * DAY_MS).toISOString().slice(0, 10);
}

/** "2027-01-14" -> "2027-01" */
export function monthKey(iso: string): string {
  return iso.slice(0, 7);
}

/** "2027-01" -> "January 2027" */
export function monthLabel(key: string): string {
  const m = /^(\d{4})-(\d{2})$/.exec(key);
  if (!m) return key;
  return `${MONTHS_LONG[Number(m[2]) - 1] ?? m[2]} ${m[1]}`;
}

/** "2027-01-14" -> "14 January 2027" */
export function longDate(iso: string): string {
  const m = ISO.exec(iso);
  if (!m) return iso;
  return `${Number(m[3])} ${MONTHS_LONG[Number(m[2]) - 1] ?? m[2]} ${m[1]}`;
}

/** RSS date: "2027-01-14" -> "Thu, 14 Jan 2027 00:00:00 GMT". */
export function rfc822(iso: string): string {
  const t = isoToUtcMs(iso);
  if (Number.isNaN(t)) throw new Error(`Not an ISO date: ${iso}`);
  return new Date(t).toUTCString();
}

/**
 * "23 days left", "1 day left", "Today", "1 day ago", "40 days ago". Same words as daysLeftText in
 * components/ui/Countdown (a test keeps them equal), repeated here so client code stays small.
 */
export function daysLeftWords(days: number): string {
  if (days === 0) return "Today";
  if (days === 1) return "1 day left";
  if (days > 1) return `${days} days left`;
  if (days === -1) return "1 day ago";
  return `${-days} days ago`;
}

/** Same thresholds as countdownTone in components/ui/Countdown. */
export function daysTone(days: number): "breaks" | "changes" | "info" {
  if (days <= 30) return "breaks";
  if (days <= 90) return "changes";
  return "info";
}
