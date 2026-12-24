import { describe, expect, it } from "vitest";
import { events, type BreakEvent } from "@breakdate/data";
import { buildModelPages, getModelPage, MODEL_PAGES_SINCE, modelHref, modelPages, modelSlug, primaryEvent } from "./slugs";

function ev(over: Partial<BreakEvent>): BreakEvent {
  return {
    id: "x",
    kind: "model-retirement",
    provider: "openai",
    title: "t",
    date: "2027-01-14",
    confidence: "official",
    sources: [{ url: "https://example.test", title: "s", checkedOn: "2026-12-22" }],
    summary: "s",
    models: ["m"],
    ...over,
  };
}

describe("modelSlug", () => {
  it("keeps readable IDs and cleans the rest", () => {
    expect(modelSlug("gpt-4o")).toBe("gpt-4o");
    expect(modelSlug("gpt-4.1-mini")).toBe("gpt-4.1-mini");
    expect(modelSlug("Phi-4")).toBe("phi-4");
    expect(modelSlug("amazon.nova-reel-v1:0")).toBe("amazon.nova-reel-v1-0");
    expect(modelSlug("imagegeneration@006")).toBe("imagegeneration-006");
    expect(modelSlug("a::b")).toBe("a-b");
    expect(modelSlug("-x.")).toBe("x");
  });
});

describe("buildModelPages", () => {
  it("makes one page per model ID from the cut-off date on, and gives clashing slugs a suffix", () => {
    const list = [
      ev({ id: "a", models: ["Foo:1", "foo-1"], date: "2027-01-01" }),
      ev({ id: "b", models: ["old"], date: "2026-05-31" }),
      ev({ id: "c", models: ["foo-1"], date: "2027-02-01", provider: "azure-openai" }),
      ev({ id: "d", kind: "service-shutdown", models: undefined }),
    ];
    const pages = buildModelPages(list, "2026-06-01");
    expect([...pages.keys()].sort()).toEqual(["foo-1", "foo-1-2"]);
    expect(pages.get("foo-1")?.id).toBe("Foo:1");
    expect(pages.get("foo-1-2")?.id).toBe("foo-1");
    expect(pages.get("foo-1-2")?.events.map((e) => e.id)).toEqual(["a", "c"]);
  });

  it("covers every model ID in the real data, with unique, URL-safe slugs", () => {
    const ids = new Set(events.filter((e) => e.kind === "model-retirement" && e.date >= MODEL_PAGES_SINCE).flatMap((e) => e.models ?? []));
    const pages = modelPages();
    expect(pages.length).toBe(ids.size);
    expect(new Set(pages.map((p) => p.slug)).size).toBe(pages.length);
    for (const p of pages) expect(p.slug).toMatch(/^[a-z0-9][a-z0-9.-]*$/);
    // The real data has no clashes, so no slug needed a suffix.
    for (const p of pages) expect(p.slug).toBe(modelSlug(p.id));
  });

  it("finds the headline models", () => {
    for (const id of ["gpt-4o", "gpt-4o-mini", "gpt-4.1", "gpt-4.1-mini"]) {
      expect(modelHref(id)).toBe(`/models/${id}`);
      expect(getModelPage(id)?.events.some((e) => e.provider === "openai")).toBe(true);
    }
    expect(modelHref("not-a-model")).toBeUndefined();
  });
});

describe("primaryEvent", () => {
  it("leads with the next date, preferring the maker over a platform on the same day", () => {
    const openai = ev({ id: "o", provider: "openai", date: "2027-01-14" });
    const azure = ev({ id: "a", provider: "azure-openai", date: "2027-01-14" });
    const later = ev({ id: "l", provider: "azure-openai", date: "2027-04-14" });
    const past = ev({ id: "p", provider: "openai", date: "2026-10-23" });
    expect(primaryEvent([azure, openai, later], "2026-12-22")?.id).toBe("o");
    expect(primaryEvent([past, ev({ id: "p2", date: "2026-11-01" })], "2026-12-22")?.id).toBe("p2");
    expect(primaryEvent([], "2026-12-22")).toBeUndefined();
  });

  it("leads with the maker's shutdown once it has passed, even if a platform date is still ahead", () => {
    const past = ev({ id: "p", provider: "openai", date: "2026-10-23" });
    const later = ev({ id: "l", provider: "azure-openai", date: "2027-04-14" });
    expect(primaryEvent([past, later], "2026-12-22")?.id).toBe("p");
    const openai = ev({ id: "o", provider: "openai", date: "2027-01-14" });
    expect(primaryEvent([openai, later], "2027-01-13")?.id).toBe("o");
    expect(primaryEvent([openai, later], "2027-01-15")?.id).toBe("o");
  });

  it("uses platform dates when the maker has no date", () => {
    const azure = ev({ id: "a", provider: "azure-openai", date: "2027-04-14" });
    const azureOld = ev({ id: "b", provider: "azure-openai", date: "2026-09-01" });
    expect(primaryEvent([azureOld, azure], "2026-12-22")?.id).toBe("a");
    expect(primaryEvent([azureOld, azure], "2027-05-01")?.id).toBe("a");
  });

  it("never headlines a later platform date for a model its maker already switched off (real data)", () => {
    for (const p of modelPages()) {
      for (const today of ["2026-12-22", "2027-01-15"]) {
        const lead = primaryEvent(p.events, today);
        const makerGone = p.events.some((e) => e.provider !== "azure-openai" && e.provider !== "google-vertex" && e.provider !== "aws-bedrock" && e.date < today);
        if (makerGone) expect(lead && lead.date < today).toBe(true);
      }
    }
    expect(primaryEvent(getModelPage("gpt-4o-mini")!.events, "2027-01-15")?.provider).toBe("openai");
  });
});
