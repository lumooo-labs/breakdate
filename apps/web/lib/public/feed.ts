// RSS 2.0 feed of upcoming break dates, served at /feed.xml. Owner: web-public.
import type { BreakEvent } from "@breakdate/data";
import { formatDate } from "@breakdate/core";
import { rfc822 } from "./dates";
import { bareTitle, eventHref, labelledTitle } from "./events";
import { confidenceLabel, providerLabel } from "./providers";

/** Escape text for XML element content and attribute values. */
export function escapeXml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;")
    // Characters XML 1.0 does not allow at all.
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]/g, "");
}

export interface FeedOptions {
  /** Absolute site URL with no trailing slash. */
  siteUrl: string;
  /** ISO date of the dataset, used for lastBuildDate. */
  dataAsOf: string;
}

/**
 * When an item entered the dataset: the earliest "checkedOn" among its sources. Feed readers use
 * pubDate to show what is new, so the shutdown date itself would be wrong here.
 */
export function itemDate(e: BreakEvent, fallback: string): string {
  const days = e.sources.map((s) => s.checkedOn).filter((d) => /^\d{4}-\d{2}-\d{2}$/.test(d)).sort();
  return days[0] ?? fallback;
}

function itemDescription(e: BreakEvent, link: string): string {
  const parts = [`<p>${escapeXml(formatDate(e.date))}: ${escapeXml(bareTitle(e))}.</p>`, `<p>${escapeXml(e.summary)}</p>`];
  parts.push(`<p>Confidence: ${escapeXml(confidenceLabel(e.confidence))}.</p>`);
  const sources = e.sources.map((s) => `<a href="${escapeXml(s.url)}">${escapeXml(s.title)}</a> (checked ${escapeXml(formatDate(s.checkedOn))})`);
  if (sources.length) parts.push(`<p>Source: ${sources.join("; ")}</p>`);
  parts.push(`<p><a href="${escapeXml(link)}">Details and the fix on Breakdate</a></p>`);
  return parts.join("");
}

/** The feed XML. Pass the events to list (usually the upcoming ones, oldest first). */
export function buildRss(events: readonly BreakEvent[], opts: FeedOptions): string {
  const self = `${opts.siteUrl}/feed.xml`;
  const items = events.map((e) => {
    const link = opts.siteUrl + eventHref(e);
    const title = `${formatDate(e.date)}: ${labelledTitle(e)}`;
    return [
      "    <item>",
      `      <title>${escapeXml(title)}</title>`,
      `      <link>${escapeXml(link)}</link>`,
      `      <guid isPermaLink="false">${escapeXml(e.id)}</guid>`,
      `      <pubDate>${rfc822(itemDate(e, opts.dataAsOf))}</pubDate>`,
      `      <category>${escapeXml(providerLabel(e.provider))}</category>`,
      `      <description>${escapeXml(itemDescription(e, link))}</description>`,
      "    </item>",
    ].join("\n");
  });
  return [
    `<?xml version="1.0" encoding="UTF-8"?>`,
    `<rss version="2.0" xmlns:atom="http://www.w3.org/2005/Atom">`,
    "  <channel>",
    "    <title>Breakdate: upcoming break dates</title>",
    `    <link>${escapeXml(`${opts.siteUrl}/calendar`)}</link>`,
    `    <atom:link href="${escapeXml(self)}" rel="self" type="application/rss+xml" />`,
    "    <description>AI model and developer service shutdowns, each with its source. From Breakdate by Lumooo Labs.</description>",
    "    <language>en</language>",
    `    <lastBuildDate>${rfc822(opts.dataAsOf)}</lastBuildDate>`,
    "    <ttl>720</ttl>",
    ...items,
    "  </channel>",
    "</rss>",
    "",
  ].join("\n");
}
