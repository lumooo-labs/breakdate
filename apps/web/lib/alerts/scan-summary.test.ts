import { scan, type Finding } from "@breakdate/core";
import { getEvent, type BreakEvent } from "@breakdate/data";
import { describe, expect, it } from "vitest";
import { findingKeys, newKeys, summarizeScan } from "./scan-summary";

const TODAY = "2026-12-22";
const files = [
  { path: "app/chat.py", content: 'from openai import OpenAI\nclient = OpenAI()\nr = client.chat.completions.create(model="gpt-4o", messages=[])\n' },
  { path: "app/other.ts", content: 'const r = await openai.chat.completions.create({ model: "gpt-4.1-mini", messages: [] });\n' },
];

describe("summarizeScan", () => {
  it("groups breaking lines by event with dates, sources and the earliest date from the dataset", () => {
    const result = scan(files, { today: TODAY });
    const s = summarizeScan(result, TODAY);
    expect(s.breakingLines).toBeGreaterThanOrEqual(2);
    expect(s.earliest?.date).toBe("2027-01-14");
    expect(s.earliest?.daysLeft).toBe(23);
    const ids = s.groups.map((g) => g.eventId);
    expect(ids).toContain("openai-2027-01-14-gpt-4o");
    expect(ids).toContain("openai-2027-01-14-gpt-4.1-mini");
    const g = s.groups.find((x) => x.eventId === "openai-2027-01-14-gpt-4o")!;
    expect(g.title).toBe(getEvent("openai-2027-01-14-gpt-4o")!.title);
    expect(g.confidence).toBe("official");
    expect(g.sourceUrl).toMatch(/^https:\/\//);
    expect(s.keys.length).toBe(s.breakingLines);
  });

  it("uses the current dataset date, not the one frozen in the scan", () => {
    const result = scan(files, { today: TODAY });
    const moved = (id: string): BreakEvent | undefined => {
      const e = getEvent(id);
      return e ? { ...e, date: "2027-03-01" } : undefined;
    };
    const s = summarizeScan(result, TODAY, moved);
    expect(s.earliest?.date).toBe("2027-03-01");
  });

  it("marks the earliest date official only when an event on it has an official source", () => {
    const result = scan(files, { today: TODAY });
    expect(summarizeScan(result, TODAY).earliest?.confidence).toBe("official");
    const asTracker = (id: string): BreakEvent | undefined => {
      const e = getEvent(id);
      return e ? { ...e, confidence: "tracker" } : undefined;
    };
    expect(summarizeScan(result, TODAY, asTracker).earliest?.confidence).toBe("tracker");
    // One official event on the same date is enough.
    const oneOfficial = (id: string): BreakEvent | undefined => {
      const e = getEvent(id);
      return e ? { ...e, confidence: id === "openai-2027-01-14-gpt-4o" ? "official" : "tracker" } : undefined;
    };
    expect(summarizeScan(result, TODAY, oneOfficial).earliest?.confidence).toBe("official");
  });

  it("handles empty, missing and odd results", () => {
    expect(summarizeScan(null, TODAY)).toEqual({ groups: [], breakingLines: 0, keys: [] });
    expect(summarizeScan({ findings: "nope" } as never, TODAY).groups).toEqual([]);
  });

  it("leaves past dates out of the earliest date", () => {
    const result = scan(files, { today: TODAY });
    const s = summarizeScan(result, "2027-01-20");
    expect(s.earliest).toBeUndefined();
    expect(s.groups[0]?.daysLeft).toBe(-6);
  });
});

describe("findingKeys and newKeys", () => {
  const f = (file: string, line: number, match = "gpt-4o"): Finding =>
    ({ eventId: "e", file, line, column: 1, match, date: "2027-01-14", severity: "breaks" }) as Finding;

  it("ignores line moves but counts a second use in the same file", () => {
    const before = findingKeys([f("a.py", 10)]);
    expect(newKeys(before, findingKeys([f("a.py", 30)]))).toEqual([]);
    expect(newKeys(before, findingKeys([f("a.py", 30), f("a.py", 40)]))).toEqual(["e|a.py|gpt-4o|1"]);
    expect(newKeys(before, findingKeys([f("a.py", 10), f("b.py", 1)]))).toEqual(["e|b.py|gpt-4o|0"]);
  });
});
