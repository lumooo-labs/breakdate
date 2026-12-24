// iCalendar (RFC 5545) export of break dates, served at /calendar.ics. Owner: web-public.
// All-day events, CRLF line endings, lines folded at 75 octets, text escaped per section 3.3.11.
import type { BreakEvent } from "@breakdate/data";
import { addDays } from "./dates";
import { eventHref, labelledTitle } from "./events";
import { confidenceLabel, kindLabel, providerLabel } from "./providers";

const CRLF = "\r\n";

/** Escape a TEXT value: backslash, semicolon, comma and newlines. */
export function escapeIcsText(value: string): string {
  return value
    .replace(/\\/g, "\\\\")
    .replace(/;/g, "\\;")
    .replace(/,/g, "\\,")
    .replace(/\r\n|\r|\n/g, "\\n");
}

/** Fold a content line so no physical line is longer than 75 octets (UTF-8), never splitting a character. */
export function foldIcsLine(line: string): string {
  const enc = new TextEncoder();
  const parts: string[] = [];
  let current = "";
  let size = 0;
  let limit = 75;
  for (const ch of line) {
    const n = enc.encode(ch).length;
    if (size + n > limit) {
      parts.push(current);
      current = "";
      size = 0;
      limit = 74; // continuation lines start with one space
    }
    current += ch;
    size += n;
  }
  parts.push(current);
  return parts.join(`${CRLF} `);
}

/** "2027-01-14" -> "20270114" */
export function icsDate(iso: string): string {
  return iso.replace(/-/g, "");
}

/** A Date -> "20261222T000000Z" */
export function icsDateTime(d: Date): string {
  return d.toISOString().replace(/[-:]/g, "").replace(/\.\d{3}/, "");
}

export interface IcsOptions {
  /** Absolute site URL with no trailing slash, e.g. "https://breakdate.dev". */
  siteUrl: string;
  /** DTSTAMP for every event. Use the dataset date so the file only changes when the data does. */
  stamp: Date;
  /** Shown in the description: "Data as of ..." */
  dataAsOf: string;
}

function uidDomain(siteUrl: string): string {
  try {
    return new URL(siteUrl).hostname || "breakdate.dev";
  } catch {
    return "breakdate.dev";
  }
}

function describe(e: BreakEvent, pageUrl: string): string {
  const lines = [e.summary];
  lines.push(`Confidence: ${confidenceLabel(e.confidence)}.`);
  const reps = e.replacements ?? [];
  if (reps.length) lines.push(`Replacement: ${reps.join(", ")}.`);
  for (const s of e.sources) lines.push(`Source: ${s.title} <${s.url}>, checked ${s.checkedOn}.`);
  lines.push(`Details: ${pageUrl}`);
  return lines.join("\n");
}

/** One VCALENDAR with a VEVENT per event. */
export function buildIcs(events: readonly BreakEvent[], opts: IcsOptions): string {
  const domain = uidDomain(opts.siteUrl);
  const stamp = icsDateTime(opts.stamp);
  const out: string[] = [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//Lumooo Labs//Breakdate//EN",
    "CALSCALE:GREGORIAN",
    "METHOD:PUBLISH",
    "NAME:Breakdate break dates",
    "X-WR-CALNAME:Breakdate break dates",
    `DESCRIPTION:${escapeIcsText(`AI model and developer service shutdowns, each with its source. Data as of ${opts.dataAsOf}.`)}`,
    `X-WR-CALDESC:${escapeIcsText(`AI model and developer service shutdowns, each with its source. Data as of ${opts.dataAsOf}.`)}`,
    "REFRESH-INTERVAL;VALUE=DURATION:P1D",
    "X-PUBLISHED-TTL:P1D",
  ];
  for (const e of events) {
    const pageUrl = opts.siteUrl + eventHref(e);
    const summary = labelledTitle(e);
    out.push(
      "BEGIN:VEVENT",
      `UID:${e.id}@${domain}`,
      `DTSTAMP:${stamp}`,
      `DTSTART;VALUE=DATE:${icsDate(e.date)}`,
      `DTEND;VALUE=DATE:${icsDate(addDays(e.date, 1))}`,
      `SUMMARY:${escapeIcsText(summary)}`,
      `DESCRIPTION:${escapeIcsText(describe(e, pageUrl))}`,
      `URL:${pageUrl}`,
      `CATEGORIES:${[kindLabel(e.kind), providerLabel(e.provider)].map(escapeIcsText).join(",")}`,
      `STATUS:${e.confidence === "official" ? "CONFIRMED" : "TENTATIVE"}`,
      "TRANSP:TRANSPARENT",
      "END:VEVENT",
    );
  }
  out.push("END:VCALENDAR");
  return out.map(foldIcsLine).join(CRLF) + CRLF;
}
