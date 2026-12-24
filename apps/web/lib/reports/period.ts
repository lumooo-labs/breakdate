// The time span a client report covers. Owner: web-billing-reports. Pure, UTC days only.
import { formatDate } from "@breakdate/core";

export interface ReportPeriod {
  /** First day, ISO "YYYY-MM-DD", inclusive. */
  from: string;
  /** Last day, ISO, inclusive. Never after today. */
  to: string;
  /** "Last 30 days" or "December 2026". */
  label: string;
  /** "YYYY-MM" when a calendar month was asked for. */
  month: string | null;
}

const DAY = 86_400_000;
const MONTH_NAMES = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const MONTH = /^(\d{4})-(0[1-9]|1[0-2])$/;
/** Months further back than this are not offered (keeps queries small). */
export const MAX_MONTHS_BACK = 24;

function toIso(ms: number): string {
  return new Date(ms).toISOString().slice(0, 10);
}

function isoMs(iso: string): number {
  return Date.parse(`${iso}T00:00:00Z`);
}

function monthIndex(year: number, month0: number): number {
  return year * 12 + month0;
}

/** "YYYY-MM" for the month containing an ISO day. */
export function monthOf(iso: string): string {
  return iso.slice(0, 7);
}

/** "December 2026" */
export function monthLabel(month: string): string {
  const m = MONTH.exec(month);
  return m ? `${MONTH_NAMES[Number(m[2]) - 1]} ${m[1]}` : month;
}

/**
 * The last 30 days ending today, or a calendar month ("YYYY-MM") up to today. A month in the
 * future, more than 24 months back, or badly written falls back to the last 30 days.
 */
export function reportPeriod(today: string, month?: string | null): ReportPeriod {
  const m = month ? MONTH.exec(month) : null;
  if (m) {
    const y = Number(m[1]);
    const mo = Number(m[2]) - 1;
    const t = new Date(isoMs(today));
    const back = monthIndex(t.getUTCFullYear(), t.getUTCMonth()) - monthIndex(y, mo);
    if (back >= 0 && back <= MAX_MONTHS_BACK) {
      const from = toIso(Date.UTC(y, mo, 1));
      const last = toIso(Date.UTC(y, mo + 1, 0));
      return { from, to: last < today ? last : today, label: monthLabel(month!), month: month! };
    }
  }
  return { from: toIso(isoMs(today) - 29 * DAY), to: today, label: "Last 30 days", month: null };
}

/** The current month and the ones before it, newest first. */
export function recentMonths(today: string, n = 3): string[] {
  const t = new Date(isoMs(today));
  const out: string[] = [];
  for (let i = 0; i < n; i++) out.push(toIso(Date.UTC(t.getUTCFullYear(), t.getUTCMonth() - i, 1)).slice(0, 7));
  return out;
}

/** "23 Nov 2026 to 22 Dec 2026" */
export function periodRangeText(p: Pick<ReportPeriod, "from" | "to">): string {
  return p.from === p.to ? formatDate(p.from) : `${formatDate(p.from)} to ${formatDate(p.to)}`;
}

/** [start, end) as Date objects for database queries. */
export function periodBounds(p: Pick<ReportPeriod, "from" | "to">): { start: Date; end: Date } {
  return { start: new Date(isoMs(p.from)), end: new Date(isoMs(p.to) + DAY) };
}
