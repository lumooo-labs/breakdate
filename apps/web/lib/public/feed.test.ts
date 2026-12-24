import { describe, expect, it } from "vitest";
import { events, type BreakEvent } from "@breakdate/data";
import { formatDate } from "@breakdate/core";
import { buildRss, escapeXml, itemDate } from "./feed";

describe("RSS feed", () => {
  it("escapes XML", () => {
    expect(escapeXml(`a & b < c > "d" 'e'\u0001`)).toBe("a &amp; b &lt; c &gt; &quot;d&quot; &apos;e&apos;");
  });

  it("dates an item by when its source was first read", () => {
    const e = { sources: [{ checkedOn: "2026-12-22" }, { checkedOn: "2026-12-01" }] } as BreakEvent;
    expect(itemDate(e, "2026-12-22")).toBe("2026-12-01");
    expect(itemDate({ sources: [] } as unknown as BreakEvent, "2026-12-22")).toBe("2026-12-22");
  });

  it("lists events with links, guids, dates and labelled tracker entries", () => {
    const gpt4o = events.find((e) => e.id === "openai-2027-01-14-gpt-4o") as BreakEvent;
    const tracker = events.find((e) => e.confidence === "tracker") as BreakEvent;
    const xml = buildRss([gpt4o, tracker], { siteUrl: "https://breakdate.dev", dataAsOf: "2026-12-22" });
    expect(xml.startsWith('<?xml version="1.0" encoding="UTF-8"?>')).toBe(true);
    expect(xml).toContain('<atom:link href="https://breakdate.dev/feed.xml" rel="self" type="application/rss+xml" />');
    expect(xml).toContain("<title>14 Jan 2027: OpenAI shuts down gpt-4o</title>");
    expect(xml).toContain("<link>https://breakdate.dev/models/gpt-4o</link>");
    expect(xml).toContain('<guid isPermaLink="false">openai-2027-01-14-gpt-4o</guid>');
    expect(xml).toContain("<pubDate>Tue, 22 Dec 2026 00:00:00 GMT</pubDate>");
    expect(xml).toContain("(reported, check vendor)</title>");
    // Tracker titles in the data start with "Reported: ". The feed says it once, not twice.
    expect(tracker.title.startsWith("Reported: ")).toBe(true);
    expect(xml).not.toMatch(/<title>[^<]*Reported: [^<]*\(reported, check vendor\)<\/title>/);
    expect(xml).toContain(`<title>${escapeXml(`${formatDate(tracker.date)}: ${tracker.title.replace(/^Reported: /, "")} (reported, check vendor)`)}</title>`);
    expect((xml.match(/<item>/g) ?? []).length).toBe(2);
    // The description is escaped HTML, so the XML has no raw tags inside it.
    expect(xml).not.toMatch(/<description><p>/);
  });

  it("builds for every upcoming event without breaking the XML", () => {
    const xml = buildRss(events.filter((e) => e.date >= "2026-12-22"), { siteUrl: "https://breakdate.dev", dataAsOf: "2026-12-22" });
    const opens = (xml.match(/<item>/g) ?? []).length;
    const closes = (xml.match(/<\/item>/g) ?? []).length;
    expect(opens).toBe(closes);
    expect(xml).not.toMatch(/&(?!amp;|lt;|gt;|quot;|apos;)/);
  });
});
