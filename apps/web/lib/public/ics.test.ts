import { describe, expect, it } from "vitest";
import { events, type BreakEvent } from "@breakdate/data";
import { buildIcs, escapeIcsText, foldIcsLine, icsDate, icsDateTime } from "./ics";

const opts = { siteUrl: "https://breakdate.dev", stamp: new Date("2026-12-22T00:00:00Z"), dataAsOf: "2026-12-22" };

function unfold(ics: string): string[] {
  return ics.replace(/\r\n /g, "").split("\r\n");
}

describe("iCalendar helpers", () => {
  it("escapes text values", () => {
    expect(escapeIcsText("a, b; c\\d\nnext")).toBe("a\\, b\\; c\\\\d\\nnext");
  });

  it("folds long lines at 75 octets without splitting characters", () => {
    const line = `DESCRIPTION:${"é".repeat(100)}`;
    const folded = foldIcsLine(line);
    const parts = folded.split("\r\n");
    expect(parts.length).toBeGreaterThan(1);
    for (const p of parts) expect(new TextEncoder().encode(p).length).toBeLessThanOrEqual(75);
    expect(parts.slice(1).every((p) => p.startsWith(" "))).toBe(true);
    expect(folded.replace(/\r\n /g, "")).toBe(line);
    expect(foldIcsLine("SHORT:1")).toBe("SHORT:1");
  });

  it("formats dates", () => {
    expect(icsDate("2027-01-14")).toBe("20270114");
    expect(icsDateTime(new Date("2026-12-22T00:00:00Z"))).toBe("20261222T000000Z");
  });
});

describe("buildIcs", () => {
  const gpt4o = events.find((e) => e.id === "openai-2027-01-14-gpt-4o") as BreakEvent;
  const tracker = events.find((e) => e.confidence === "tracker") as BreakEvent;

  it("writes one all-day event per break date with source, confidence and a page link", () => {
    const ics = buildIcs([gpt4o, tracker], opts);
    expect(ics.startsWith("BEGIN:VCALENDAR\r\nVERSION:2.0\r\n")).toBe(true);
    expect(ics.endsWith("END:VCALENDAR\r\n")).toBe(true);
    expect(ics).not.toMatch(/[^\r]\n/);
    const lines = unfold(ics);
    expect(lines.filter((l) => l === "BEGIN:VEVENT")).toHaveLength(2);
    expect(lines).toContain("UID:openai-2027-01-14-gpt-4o@breakdate.dev");
    expect(lines).toContain("DTSTART;VALUE=DATE:20270114");
    expect(lines).toContain("DTEND;VALUE=DATE:20270115");
    expect(lines).toContain("URL:https://breakdate.dev/models/gpt-4o");
    expect(lines).toContain("SUMMARY:OpenAI shuts down gpt-4o");
    const desc = lines.find((l) => l.startsWith("DESCRIPTION:Apps that call gpt-4o")) ?? "";
    expect(desc).toContain("Confidence: Official.");
    expect(desc).toContain("Source: Deprecations (OpenAI API docs) <https://developers.openai.com/api/docs/deprecations>");
    expect(lines).toContain("STATUS:CONFIRMED");
    expect(lines).toContain("STATUS:TENTATIVE");
    expect(lines.some((l) => l.startsWith("SUMMARY:") && l.endsWith("(reported\\, check vendor)"))).toBe(true);
    expect(lines.some((l) => l.startsWith("SUMMARY:Reported"))).toBe(false);
    for (const l of ics.split("\r\n")) expect(new TextEncoder().encode(l).length).toBeLessThanOrEqual(75);
  });

  it("handles the whole dataset", () => {
    const ics = buildIcs(events, opts);
    expect(unfold(ics).filter((l) => l === "BEGIN:VEVENT")).toHaveLength(events.length);
    const uids = unfold(ics).filter((l) => l.startsWith("UID:"));
    expect(new Set(uids).size).toBe(uids.length);
  });
});
