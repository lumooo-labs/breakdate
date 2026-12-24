import type { BreakEvent } from "@breakdate/data";
import { describe, expect, it } from "vitest";
import { buildDigest, digestEntries, DIGEST_SECTION_LIMIT, mondayOf } from "./digest";

const ev = (id: string, date: string, extra: Partial<BreakEvent> = {}): BreakEvent => ({
  id,
  kind: "model-retirement",
  provider: "openai",
  title: `OpenAI shuts down ${id}`,
  date,
  models: [id],
  confidence: "official",
  sources: [{ url: "https://developers.openai.com/api/docs/deprecations", title: "Deprecations", checkedOn: "2026-12-22" }],
  summary: "x",
  ...extra,
});

describe("mondayOf", () => {
  it("finds the Monday on or before a date", () => {
    expect(mondayOf("2026-12-21")).toBe("2026-12-21");
    expect(mondayOf("2026-12-22")).toBe("2026-12-21");
    expect(mondayOf("2026-12-27")).toBe("2026-12-21");
    expect(mondayOf("2026-12-28")).toBe("2026-12-28");
    expect(mondayOf("2027-01-01")).toBe("2026-12-28");
  });
});

describe("digestEntries", () => {
  it("groups one vendor's models on the same date into one line", () => {
    const entries = digestEntries(
      [ev("gpt-4o", "2027-01-14"), ev("gpt-4o-mini", "2027-01-14"), ev("gpt-4.1", "2027-01-14"), ev("tts-1", "2027-01-06")],
      "2026-12-22",
      0,
      30,
    );
    expect(entries.map((e) => [e.date, e.events])).toEqual([
      ["2027-01-06", 1],
      ["2027-01-14", 3],
    ]);
    expect(entries[1]!.label).toBe("OpenAI shuts down gpt-4o, plus gpt-4o-mini and gpt-4.1");
    expect(entries[1]!.daysLeft).toBe(23);
  });

  it("keeps tracker and official dates apart, and respects the window", () => {
    const entries = digestEntries(
      [ev("a", "2027-01-14"), ev("b", "2027-01-14", { confidence: "tracker" }), ev("c", "2027-06-01"), ev("d", "2026-12-01")],
      "2026-12-22",
      0,
      90,
    );
    expect(entries.map((e) => e.confidence).sort()).toEqual(["official", "tracker"]);
  });
});

describe("buildDigest", () => {
  it("builds three windows and the OpenAI lines from the real dataset", () => {
    const d = buildDigest("2026-12-22");
    expect(d.weekOf).toBe("2026-12-21");
    expect(d.sections.map((s) => s.title)).toEqual(["Next 7 days", "In 8 to 30 days", "In 31 to 90 days"]);
    for (const s of d.sections) expect(s.entries.length).toBeLessThanOrEqual(DIGEST_SECTION_LIMIT);
    expect(d.next30).toBe(d.sections[0]!.total + d.sections[1]!.total);
    expect(d.openai.length).toBeGreaterThan(0);
    expect(d.openai.every((e) => e.provider === "openai" && e.confidence === "official")).toBe(true);
    const all = d.sections.flatMap((s) => s.entries);
    expect(all.some((e) => e.date === "2027-01-14" && e.label.includes("gpt-4"))).toBe(true);
    expect(all.every((e) => e.daysLeft >= 0 && e.daysLeft <= 90)).toBe(true);
  });
});
