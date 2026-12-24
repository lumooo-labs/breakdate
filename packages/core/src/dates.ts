// Date helpers. Pure: core never reads the clock, the caller passes "today".

const ISO = /^(\d{4})-(\d{2})-(\d{2})$/;
const DAY_MS = 86_400_000;
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** Days since 1970-01-01 for an ISO date (YYYY-MM-DD). Throws on anything else. */
export function isoToDayNumber(iso: string): number {
  const m = ISO.exec(iso);
  if (!m) throw new Error(`Expected an ISO date like 2026-12-22, got "${iso}"`);
  const y = Number(m[1]);
  const mo = Number(m[2]) - 1;
  const d = Number(m[3]);
  const t = Date.UTC(y, mo, d);
  const check = new Date(t);
  if (check.getUTCFullYear() !== y || check.getUTCMonth() !== mo || check.getUTCDate() !== d) {
    throw new Error(`Not a real date: "${iso}"`);
  }
  return Math.round(t / DAY_MS);
}

/** Whole days from `today` to `date`. Negative when `date` is in the past. */
export function daysBetween(today: string, date: string): number {
  return isoToDayNumber(date) - isoToDayNumber(today);
}

/** "2027-01-14" -> "14 Jan 2027" */
export function formatDate(iso: string): string {
  const m = ISO.exec(iso);
  if (!m) return iso;
  return `${Number(m[3])} ${MONTHS[Number(m[2]) - 1] ?? m[2]} ${m[1]}`;
}

/** "23 days", "1 day" */
export function plural(n: number, word: string): string {
  return `${n} ${word}${n === 1 ? "" : "s"}`;
}
