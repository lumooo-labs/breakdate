import { describe, expect, it } from "vitest";
import { events, type BreakEvent } from "@breakdate/data";
import {
  affectedText,
  andList,
  bareTitle,
  labelledTitle,
  eventHref,
  filterEvents,
  groupByDate,
  groupByMonth,
  headlineShutdown,
  kindOptions,
  nextBreakDates,
  orList,
  parseCalendarFilter,
  providerOptions,
  recentlyPast,
  upcomingEvents,
} from "./events";
import { confidenceLabel, providerLabel } from "./providers";
import { officialModelShutdowns, providersWithShutdowns } from "./stats";

function ev(id: string, date: string, over: Partial<BreakEvent> = {}): BreakEvent {
  return {
    id,
    kind: "model-retirement",
    provider: "openai",
    title: id,
    date,
    confidence: "official",
    sources: [{ url: "https://example.test", title: "s", checkedOn: "2026-12-22" }],
    summary: `${id} summary`,
    ...over,
  };
}

const sample = [
  ev("a", "2026-12-20"),
  ev("b", "2027-01-06"),
  ev("c", "2027-01-06", { provider: "azure-openai" }),
  ev("d", "2027-01-14", { kind: "price-change" }),
  ev("e", "2027-02-01", { confidence: "tracker" }),
  ev("f", "2027-02-10", { kind: "service-shutdown", provider: "lemon-squeezy" }),
];

describe("grouping", () => {
  it("groups by month and by date, keeping order", () => {
    const up = upcomingEvents(sample, "2026-12-22");
    expect(up.map((e) => e.id)).toEqual(["b", "c", "d", "e", "f"]);
    expect(groupByMonth(up).map((m) => [m.key, m.label, m.events.length])).toEqual([
      ["2027-01", "January 2027", 3],
      ["2027-02", "February 2027", 2],
    ]);
    expect(groupByDate(up).map((g) => [g.date, g.events.map((e) => e.id)])).toEqual([
      ["2027-01-06", ["b", "c"]],
      ["2027-01-14", ["d"]],
      ["2027-02-01", ["e"]],
      ["2027-02-10", ["f"]],
    ]);
  });

  it("lists recent shutdowns newest first within the window", () => {
    expect(recentlyPast(sample, "2026-12-22", 60).map((e) => e.id)).toEqual(["a"]);
    expect(recentlyPast(sample, "2026-12-22", 1)).toEqual([]);
  });

  it("picks the next official shutdown dates, skipping price changes and tracker dates", () => {
    const next = nextBreakDates(sample, "2026-12-22", 3);
    expect(next.map((g) => g.date)).toEqual(["2027-01-06", "2027-02-10"]);
    expect(nextBreakDates(sample, "2026-12-22", 3, { officialOnly: false, breakingOnly: false }).map((g) => g.date)).toEqual([
      "2027-01-06",
      "2027-01-14",
      "2027-02-01",
    ]);
  });
});

describe("calendar filters", () => {
  it("accepts only providers and kinds that exist", () => {
    expect(parseCalendarFilter({ provider: "OpenAI", kind: "model-retirement" }, sample)).toEqual({ provider: "openai", kind: "model-retirement" });
    expect(parseCalendarFilter({ provider: "nope", kind: "<script>" }, sample)).toEqual({});
    expect(parseCalendarFilter({ provider: ["azure-openai", "openai"] }, sample)).toEqual({ provider: "azure-openai" });
  });

  it("filters and counts", () => {
    expect(filterEvents(sample, { provider: "azure-openai" }).map((e) => e.id)).toEqual(["c"]);
    expect(filterEvents(sample, { kind: "service-shutdown" }).map((e) => e.id)).toEqual(["f"]);
    expect(providerOptions(sample).map((o) => [o.label, o.count])).toEqual([
      ["Azure OpenAI", 1],
      ["Lemon Squeezy", 1],
      ["OpenAI", 4],
    ]);
    expect(kindOptions(sample).map((o) => o.value)).toEqual(["model-retirement", "service-shutdown", "price-change"]);
  });
});

describe("wording", () => {
  it("joins lists in plain English", () => {
    expect(orList(["a"])).toBe("a");
    expect(orList(["a", "b", "c"])).toBe("a, b or c");
    expect(andList(["a", "b", "c"])).toBe("a, b and c");
    expect(andList([])).toBe("");
  });

  it("says who is affected", () => {
    expect(affectedText(ev("x", "2027-01-14", { models: ["gpt-4o", "gpt-4o-2024-08-06"] }))).toBe(
      "Code that calls gpt-4o or gpt-4o-2024-08-06 through the OpenAI API.",
    );
    expect(affectedText(ev("x", "2027-01-14", { provider: "azure-openai", models: ["a", "b", "c", "d", "e", "f"] }))).toBe(
      "Code that calls a, b, c, d and 2 more through Azure OpenAI (Microsoft Foundry).",
    );
    expect(affectedText(ev("x", "2027-01-14", { kind: "service-shutdown" }))).toBeUndefined();
  });

  it("labels confidence the way the rules require", () => {
    expect(confidenceLabel("official")).toBe("Official");
    expect(confidenceLabel("tracker")).toBe("Reported, check vendor");
    expect(providerLabel("some-new-vendor")).toBe("Some New Vendor");
  });

  it("links model events to their model page and everything else to the calendar", () => {
    expect(eventHref(ev("x", "2027-01-14", { models: ["gpt-4o"] }))).toBe("/models/gpt-4o");
    expect(eventHref(ev("lemon", "2027-03-31", { kind: "service-shutdown" }))).toBe("/calendar/lemon");
  });
});

describe("headline shutdown from the real data", () => {
  it("is OpenAI's 14 Jan 2027 shutdown of the four gpt-4o and gpt-4.1 models, moving to gpt-6-luna", () => {
    const h = headlineShutdown(events);
    expect(h?.date).toBe("2027-01-14");
    expect(h?.models).toEqual(["gpt-4o", "gpt-4o-mini", "gpt-4.1", "gpt-4.1-mini"]);
    expect(h?.replacement).toBe("gpt-6-luna");
    expect(h?.sourceUrl).toMatch(/^https:\/\/developers\.openai\.com\//);
  });

  it("counts real shutdowns ahead", () => {
    const n = officialModelShutdowns(events, "2026-12-22");
    expect(n).toBeGreaterThan(0);
    expect(n).toBe(
      events.filter((e) => e.kind === "model-retirement" && e.confidence === "official" && e.date >= "2026-12-22" && e.date <= "2027-12-22").length,
    );
    expect(providersWithShutdowns(events, "2026-12-22")).toBeGreaterThan(1);
  });
});

describe("titles without a badge", () => {
  it("say reported once for tracker events and leave official titles alone", () => {
    const tracker = { title: "Reported: Cohere retires parse-v5.0", confidence: "tracker" as const };
    expect(labelledTitle(tracker)).toBe("Cohere retires parse-v5.0 (reported, check vendor)");
    expect(bareTitle(tracker)).toBe("Cohere retires parse-v5.0");
    expect(labelledTitle({ title: "OpenAI shuts down gpt-4o", confidence: "official" })).toBe("OpenAI shuts down gpt-4o");
    for (const e of events.filter((x) => x.confidence === "tracker")) {
      expect(labelledTitle(e).match(/reported/gi)).toHaveLength(1);
    }
  });
});
