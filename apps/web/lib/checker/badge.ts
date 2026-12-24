// The README badge: state from the latest scan, and the SVG. Owner: web-checker.
// Pure functions, no database or network, so they are easy to test.
import { DATA_AS_OF } from "@breakdate/data";
import { daysBetween } from "@breakdate/core";
import { CHECK_LIMITS } from "./config";

export const BADGE_LABEL = "AI models";

/** Colours with white text at 4.5:1 or more (WCAG AA), computed by hand from sRGB luminance. */
export const BADGE_COLORS = {
  label: "#555555", // 7.5:1
  safe: "#1a7f37", // 5.1:1
  soon: "#cf222e", // 5.4:1, 30 days or fewer, or already past
  near: "#9a6700", // 4.9:1, 31 to 90 days
  later: "#0969da", // 5.2:1, more than 90 days
  unknown: "#636c76", // 5.2:1, not checked
} as const;

/** The minimum a badge needs from a scan row (a `scans` row has all of these). */
export interface BadgeScan {
  status: string;
  earliestDate: string | null;
  createdAt: Date;
  dataAsOf: string | null;
}

export type BadgeState =
  | { kind: "not-checked"; refresh: boolean }
  | { kind: "safe"; refresh: boolean }
  | { kind: "breaks"; days: number; date: string; refresh: boolean };

const HOUR = 3600_000;
const DAY = 24 * HOUR;

/** What the badge should say for this scan today, and whether to refresh it in the background. */
export function badgeState(scan: BadgeScan | null, today: string, now: Date = new Date()): BadgeState {
  if (!scan || scan.status !== "done") return { kind: "not-checked", refresh: true };
  const age = now.getTime() - scan.createdAt.getTime();
  if (age > CHECK_LIMITS.badgeMaxScanAgeDays * DAY) return { kind: "not-checked", refresh: true };
  const refresh = age > CHECK_LIMITS.badgeStaleHours * HOUR || scan.dataAsOf !== DATA_AS_OF;
  if (!scan.earliestDate) return { kind: "safe", refresh };
  let days: number;
  try {
    days = daysBetween(today, scan.earliestDate);
  } catch {
    return { kind: "not-checked", refresh: true };
  }
  return { kind: "breaks", days, date: scan.earliestDate, refresh };
}

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

/** Message and colour. Amber up to 90 days, red at 30 or fewer and after the date. */
export function badgeContent(state: BadgeState): { label: string; message: string; color: string } {
  const label = BADGE_LABEL;
  if (state.kind === "not-checked") return { label, message: "not checked", color: BADGE_COLORS.unknown };
  if (state.kind === "safe") return { label, message: "safe", color: BADGE_COLORS.safe };
  const { days } = state;
  if (days < 0) return { label, message: `broke ${plural(-days, "day")} ago`, color: BADGE_COLORS.soon };
  if (days === 0) return { label, message: "breaks today", color: BADGE_COLORS.soon };
  const message = `breaks in ${plural(days, "day")}`;
  if (days <= 30) return { label, message, color: BADGE_COLORS.soon };
  if (days <= 90) return { label, message, color: BADGE_COLORS.near };
  return { label, message, color: BADGE_COLORS.later };
}

// Approximate advance widths of Verdana at 11px. textLength pins the final width, so any
// fallback font is stretched or squeezed to fit the box instead of overflowing it.
const WIDTHS: Record<string, number> = {
  a: 6.7, b: 6.8, c: 5.8, d: 6.8, e: 6.6, f: 3.8, g: 6.8, h: 7, i: 3, j: 3.8, k: 6.4, l: 3, m: 10.7,
  n: 7, o: 6.7, p: 6.8, q: 6.8, r: 4.7, s: 5.7, t: 4.3, u: 7, v: 6.4, w: 9, x: 6.4, y: 6.4, z: 5.7,
  " ": 3.9, "-": 4.9, ".": 3.9, ":": 4.5, A: 7.5, I: 4.6,
};

export function textWidth(text: string): number {
  let w = 0;
  for (const ch of text) w += WIDTHS[ch] ?? (/[0-9]/.test(ch) ? 7 : /[A-Z]/.test(ch) ? 7.5 : 7);
  return Math.round(w * 10) / 10;
}

export function escapeXml(s: string): string {
  return s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&apos;" })[c]!);
}

const HEX = /^#[0-9a-fA-F]{6}$/;

/** A flat, 20px-high badge in the familiar two-part style. */
export function renderBadgeSvg({ label, message, color }: { label: string; message: string; color: string }): string {
  const fill = HEX.test(color) ? color : BADGE_COLORS.unknown;
  const pad = 6;
  const lt = textWidth(label);
  const mt = textWidth(message);
  const lw = Math.ceil(lt + pad * 2);
  const mw = Math.ceil(mt + pad * 2);
  const w = lw + mw;
  const l = escapeXml(label);
  const m = escapeXml(message);
  const lx = (lw / 2).toFixed(1);
  const mx = (lw + mw / 2).toFixed(1);
  return [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="20" viewBox="0 0 ${w} 20" role="img" aria-label="${l}: ${m}">`,
    `<title>${l}: ${m}</title>`,
    `<linearGradient id="s" x2="0" y2="100%"><stop offset="0" stop-color="#bbb" stop-opacity=".1"/><stop offset="1" stop-opacity=".1"/></linearGradient>`,
    `<clipPath id="r"><rect width="${w}" height="20" rx="3" fill="#fff"/></clipPath>`,
    `<g clip-path="url(#r)"><rect width="${lw}" height="20" fill="${BADGE_COLORS.label}"/><rect x="${lw}" width="${mw}" height="20" fill="${fill}"/><rect width="${w}" height="20" fill="url(#s)"/></g>`,
    `<g fill="#fff" text-anchor="middle" font-family="Verdana,Geneva,DejaVu Sans,sans-serif" text-rendering="geometricPrecision" font-size="11">`,
    `<text aria-hidden="true" x="${lx}" y="15" fill="#010101" fill-opacity=".3" textLength="${lt}" lengthAdjust="spacingAndGlyphs">${l}</text>`,
    `<text x="${lx}" y="14" textLength="${lt}" lengthAdjust="spacingAndGlyphs">${l}</text>`,
    `<text aria-hidden="true" x="${mx}" y="15" fill="#010101" fill-opacity=".3" textLength="${mt}" lengthAdjust="spacingAndGlyphs">${m}</text>`,
    `<text x="${mx}" y="14" textLength="${mt}" lengthAdjust="spacingAndGlyphs">${m}</text>`,
    `</g></svg>`,
  ].join("");
}

/**
 * Cache-Control for GitHub's image proxy (camo) and CDNs. Results change at most daily (day counts),
 * so an hour is fine; "not checked" is short so the first result shows up soon.
 */
export function badgeCacheControl(state: BadgeState | "invalid"): string {
  if (state === "invalid") return "public, max-age=86400, s-maxage=86400";
  if (state.kind === "not-checked") return "public, max-age=300, s-maxage=300";
  return "public, max-age=3600, s-maxage=3600, stale-while-revalidate=86400";
}
