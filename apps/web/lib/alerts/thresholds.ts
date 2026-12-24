// Countdown thresholds: 30, 7 and 1 day before a repo's earliest break date. Owner: web-alerts.
// Pure functions. A threshold is sent once per break date; if the cron misses a day, the next run
// sends the threshold that now applies (never two at once).

export const ALERT_THRESHOLDS = [30, 7, 1] as const;
export type AlertThreshold = (typeof ALERT_THRESHOLDS)[number];

/** The threshold that applies `daysLeft` days before a break, or null (too far off, or already past). */
export function thresholdFor(daysLeft: number): AlertThreshold | null {
  if (!Number.isInteger(daysLeft) || daysLeft < 0) return null;
  let match: AlertThreshold | null = null;
  for (const t of ALERT_THRESHOLDS) if (daysLeft <= t) match = t;
  return match;
}

/** "2027-01-14:7" */
export function thresholdKey(date: string, threshold: number): string {
  return `${date}:${threshold}`;
}

/** The threshold to send now for this break date, or null when none is due or it was already sent. */
export function dueThreshold(
  date: string,
  daysLeft: number,
  sent: readonly string[] | null | undefined,
): { threshold: AlertThreshold; key: string } | null {
  const threshold = thresholdFor(daysLeft);
  if (threshold === null) return null;
  const key = thresholdKey(date, threshold);
  return (sent ?? []).includes(key) ? null : { threshold, key };
}

/**
 * The sent list after sending `threshold` for `date`: adds it and every larger threshold for the
 * same date (so they can never fire late), and drops keys for dates before today.
 */
export function markThresholdSent(sent: readonly string[] | null | undefined, date: string, threshold: number, today: string): string[] {
  const keep = (sent ?? []).filter((k) => {
    const d = k.slice(0, 10);
    return /^\d{4}-\d{2}-\d{2}$/.test(d) && d >= today;
  });
  const add = ALERT_THRESHOLDS.filter((t) => t >= threshold).map((t) => thresholdKey(date, t));
  return [...new Set([...keep, ...add])].sort();
}
