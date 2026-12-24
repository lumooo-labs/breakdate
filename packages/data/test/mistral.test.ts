import { describe, expect, it } from "vitest";
import { mistralEvents } from "../src/events/mistral.js";
import { validateEvents } from "../src/validate.js";
import type { BreakEvent } from "../src/types.js";

const URL = "https://docs.mistral.ai/models";
const find = (id: string): BreakEvent | undefined => mistralEvents.find((e) => e.models?.includes(id));
const slug = (e: BreakEvent) => `${e.provider}-${e.date}-${e.models![0]!}`.toLowerCase().replace(/[^a-z0-9.-]/g, "-");

describe("mistral events: shape", () => {
  it("passes the dataset validator on its own", () => {
    expect(validateEvents(mistralEvents)).toEqual([]);
  });

  it("is all provider mistral, official, from the models page, with good ids and text", () => {
    expect(mistralEvents.length).toBeGreaterThan(25);
    const seen = new Set<string>();
    for (const e of mistralEvents) {
      expect(e.provider).toBe("mistral");
      expect(e.kind).toBe("model-retirement");
      expect(e.confidence).toBe("official");
      expect(e.sources).toEqual([{ url: URL, title: expect.any(String), checkedOn: "2026-12-22" }]);
      expect(e.id).toBe(slug(e));
      expect(e.date >= "2025-01-01", e.id).toBe(true);
      expect(e.title + e.summary).not.toMatch(/[\u2013\u2014]/);
      for (const m of e.models!) {
        expect(seen.has(m), m).toBe(false);
        seen.add(m);
      }
    }
  });

  it("never offers a replacement that is itself retired or retiring by the end of 2027", () => {
    const retire = new Map<string, string>();
    for (const e of mistralEvents) for (const m of e.models!) retire.set(m, e.date);
    for (const e of mistralEvents) for (const r of e.replacements ?? []) {
      const d = retire.get(r);
      expect(d === undefined || d > "2027-12-31", `${e.id} -> ${r}`).toBe(true);
    }
  });
});

describe("mistral events: known rows", () => {
  it("Codestral 25.08 retires on 31 Dec 2026 with its alias and no alternative", () => {
    const e = find("codestral-2508")!;
    expect(e.date).toBe("2026-12-31");
    expect(e.models).toEqual(["codestral-2508", "codestral-latest"]);
    expect(e.replacements).toBeUndefined();
    expect(e.summary).toContain("no alternative");
    expect(e.summary).toContain("The page lists the codestral-latest alias for this version, with the same retirement date.");
  });

  it("only says about -latest aliases what the page says: the same retirement date", () => {
    const withAlias = mistralEvents.filter((e) => e.models!.some((m) => m.endsWith("-latest")));
    expect(withAlias.length).toBeGreaterThan(5);
    for (const e of withAlias) {
      expect(e.summary, e.id).toMatch(/alias(es)? for this version, with the same retirement date\./);
      expect(e.summary, e.id).not.toMatch(/may move|instead of failing/);
    }
  });

  it("Mistral Large 3 and Medium 3.5 retire on 30 Apr 2027, moving to Mistral Large 4", () => {
    const e = find("mistral-large-2512")!;
    expect(e.date).toBe("2027-04-30");
    expect(e.models).toContain("mistral-medium-3-5");
    expect(e.replacements).toEqual(["mistral-large-4-0"]);
  });

  it("has other known dates and alternatives", () => {
    const cases: [string, string, string[] | undefined][] = [
      ["voxtral-mini-2602", "2027-04-30", ["voxtral-mini-transcribe-3-0"]],
      ["mistral-ocr-4-0", "2026-09-30", ["mistral-ocr-4-1"]],
      ["zai-glm-5-2", "2026-10-31", ["zai-glm-5-3"]],
      ["open-mistral-nemo", "2026-07-31", ["ministral-8b-2512"]],
      ["mistral-small-2506", "2026-07-31", ["mistral-small-2603"]],
      ["pixtral-12b-2409", "2025-12-31", ["ministral-14b-2512"]],
      ["open-mistral-7b", "2025-03-30", ["ministral-8b-2512"]],
      ["open-codestral-mamba", "2025-06-06", undefined],
      ["mistral-large-2402", "2025-06-16", undefined],
      ["mistral-saba-latest", "2025-09-30", ["mistral-small-2603"]],
    ];
    for (const [m, d, r] of cases) {
      const e = find(m);
      expect(e?.date, m).toBe(d);
      expect(e?.replacements, m).toEqual(r);
    }
  });

  it("names an alternative that has itself been retired instead of offering it", () => {
    const e = find("mistral-medium-2312")!;
    expect(e.replacements).toBeUndefined();
    expect(e.summary).toContain("mistral-medium-3-5, which retires on 30 Apr 2027");
  });
});
