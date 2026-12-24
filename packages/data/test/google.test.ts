import { describe, expect, it } from "vitest";
import { googleEvents } from "../src/events/google.js";
import { validateEvents } from "../src/validate.js";
import type { BreakEvent } from "../src/types.js";

const GEMINI_URL = "https://aistudio.google.com/docs/deprecations";
const GEMINI_NOTES_URL = "https://aistudio.google.com/docs/changelog";
const VERTEX_URLS = [
  "https://docs.cloud.google.com/gemini/platform/models/model-versions",
  "https://docs.cloud.google.com/vertex-ai/generative-ai/docs/deprecations",
  "https://docs.cloud.google.com/gemini/platform/models/deprecations/partner-models",
  "https://docs.cloud.google.com/gemini/platform/models/deprecations/open-models",
];

const SDK_GUIDE_URL = "https://docs.cloud.google.com/vertex-ai/generative-ai/docs/deprecations/genai-vertexai-sdk";
const SDK_EVENT_ID = "google-vertex-2026-06-24-vertex-ai-sdk-generative-ai-module";

const modelEvents = googleEvents.filter((e) => e.kind === "model-retirement");
const gemini = modelEvents.filter((e) => e.provider === "google");
const vertex = modelEvents.filter((e) => e.provider === "google-vertex");
const find = (list: BreakEvent[], id: string): BreakEvent | undefined => list.find((e) => e.models?.includes(id));
const slug = (e: BreakEvent) => `${e.provider}-${e.date}-${e.models![0]!}`.toLowerCase().replace(/[^a-z0-9.-]/g, "-");

describe("google events: shape", () => {
  it("passes the dataset validator on its own", () => {
    expect(validateEvents(googleEvents)).toEqual([]);
  });

  it("is all model retirements except the one Vertex AI SDK module event", () => {
    expect(googleEvents.filter((e) => e.kind !== "model-retirement").map((e) => e.id)).toEqual([SDK_EVENT_ID]);
  });

  it("uses only the google and google-vertex providers, official, with the right sources", () => {
    expect(gemini.length).toBeGreaterThan(30);
    expect(vertex.length).toBeGreaterThan(20);
    for (const e of modelEvents) {
      expect(["google", "google-vertex"]).toContain(e.provider);
      expect(e.kind).toBe("model-retirement");
      expect(e.confidence).toBe("official");
      expect(e.sources.length).toBe(1);
      expect(e.sources[0]!.checkedOn).toBe("2026-12-22");
      const allowed = e.provider === "google" ? [GEMINI_URL, GEMINI_NOTES_URL] : VERTEX_URLS;
      expect(allowed, e.id).toContain(e.sources[0]!.url);
    }
  });

  it("uses ids of the form <provider>-YYYY-MM-DD-<first model id>", () => {
    for (const e of modelEvents) expect(e.id).toBe(slug(e));
  });

  it("only has dates from 2025 on, and no em or en dashes in text", () => {
    for (const e of googleEvents) {
      expect(e.date >= "2025-01-01", e.id).toBe(true);
      expect(e.title + e.summary).not.toMatch(/[\u2013\u2014]/);
    }
  });

  it("lists each model ID once per provider", () => {
    for (const list of [gemini, vertex]) {
      const seen = new Set<string>();
      for (const e of list) for (const m of e.models!) {
        expect(seen.has(m), m).toBe(false);
        seen.add(m);
      }
    }
  });

  it("never offers a replacement that retires on or before 31 Dec 2027 on the same provider", () => {
    const retire = new Map<string, string>();
    for (const e of modelEvents) for (const m of e.models!) retire.set(`${e.provider}:${m.toLowerCase()}`, e.date);
    for (const e of modelEvents) for (const r of e.replacements ?? []) {
      const d = retire.get(`${e.provider}:${r.toLowerCase()}`);
      expect(d === undefined || d > "2027-12-31", `${e.id} -> ${r} (${d})`).toBe(true);
    }
  });
});

describe("google events: Gemini API", () => {
  it("gemini-2.5-pro and gemini-2.5-flash route to new models on 1 Dec 2026", () => {
    const pro = find(gemini, "gemini-2.5-pro")!;
    expect(pro.date).toBe("2026-12-01");
    expect(pro.replacements).toEqual(["gemini-3.8-flash"]);
    expect(pro.summary).toContain("billed at gemini-3.8-flash rates");
    const flash = find(gemini, "gemini-2.5-flash")!;
    expect(flash.date).toBe("2026-12-01");
    expect(flash.replacements).toEqual(["gemini-3.5-flash-lite"]);
  });

  it("has the Gemini 2.0 shutdown on 1 Jun 2026, with snapshots", () => {
    const flash = find(gemini, "gemini-2.0-flash")!;
    expect(flash.date).toBe("2026-06-01");
    expect(flash.models).toEqual(["gemini-2.0-flash", "gemini-2.0-flash-001"]);
    expect(flash.replacements).toEqual(["gemini-3.6-flash"]);
    const lite = find(gemini, "gemini-2.0-flash-lite-001")!;
    expect(lite.date).toBe("2026-06-01");
    // gemini-3.1-flash-lite itself shuts down on 7 May 2027, so it is named, not offered
    expect(lite.replacements).toBeUndefined();
    expect(lite.summary).toContain("gemini-3.1-flash-lite, which retires on 7 May 2027");
  });

  it("has other known dates", () => {
    const cases: [string, string][] = [
      ["gemini-4-argon", "2026-12-15"],
      ["text-embedding-004", "2026-01-14"],
      ["gemini-3.1-flash-lite", "2027-05-07"],
      ["gemini-2.5-flash-image", "2027-03-15"],
      ["gemini-2.5-flash-preview-tts", "2027-01-30"],
      ["gemini-3.1-flash-tts-preview", "2027-01-30"],
      ["gemini-2.5-flash-native-audio-preview-12-2025", "2027-03-31"],
      ["gemini-embedding-001", "2028-05-14"],
      ["imagen-4.0-generate-001", "2026-08-17"],
      ["veo-3.0-generate-001", "2026-06-30"],
      ["gemini-3-pro-preview", "2026-03-09"],
      ["lyria-realtime-exp", "2026-12-15"],
      ["deep-research-pro-preview-12-2025", "2026-10-23"],
    ];
    for (const [m, d] of cases) expect(find(gemini, m)?.date, m).toBe(d);
  });

  it("includes 2025 shutdowns announced in the release notes", () => {
    const thinking = find(gemini, "gemini-2.0-flash-thinking-exp-01-21")!;
    expect(thinking.date).toBe("2025-12-02");
    expect(thinking.sources[0]!.url).toBe(GEMINI_NOTES_URL);
    expect(find(gemini, "gemini-2.0-pro-exp-02-05")?.date).toBe("2025-12-09");
  });

  it("includes shutdowns the release notes record only after the fact, dated by the note and worded 'by'", () => {
    const cases: [string, string][] = [
      ["gemini-1.5-pro", "2025-09-29"],
      ["gemini-1.5-flash", "2025-09-29"],
      ["gemini-1.5-flash-8b", "2025-09-29"],
      ["gemini-2.5-pro-exp-03-25", "2025-06-26"],
      ["gemini-2.5-flash-preview-native-audio-dialog", "2025-10-20"],
      ["gemini-2.5-flash-exp-native-audio-thinking-dialog", "2025-10-20"],
    ];
    for (const [m, d] of cases) {
      const e = find(gemini, m)!;
      expect(e.date, m).toBe(d);
      expect(e.sources[0]!.url, m).toBe(GEMINI_NOTES_URL);
      expect(e.summary, m).toMatch(/stopped working by \d{1,2} [A-Z][a-z]{2} 2025, when Google's release notes listed/);
      expect(e.replacements, m).toBeUndefined();
    }
  });

  it("leaves out models with no shutdown date", () => {
    for (const m of ["gemini-3.8-flash", "gemini-4-carbon", "gemini-2.5-flash-lite", "gemini-3.7-flash", "gemini-embedding-2"]) {
      expect(find(gemini, m), m).toBeUndefined();
    }
  });
});

describe("google events: Vertex AI", () => {
  it("has its own dates for Gemini 2.5, different from the Gemini API", () => {
    const pro = find(vertex, "gemini-2.5-pro")!;
    expect(pro.date).toBe("2026-10-20");
    expect(pro.replacements).toEqual(["gemini-3.8-flash", "gemini-3.5-flash"]);
    expect(pro.summary).toContain("In the Gemini API the date is 1 Dec 2026");
    expect(find(vertex, "gemini-2.5-flash-lite")?.date).toBe("2026-10-20");
    expect(find(gemini, "gemini-2.5-pro")!.date).not.toBe(pro.date);
  });

  it("has other known Vertex dates", () => {
    const cases: [string, string][] = [
      ["gemini-3.6-flash", "2027-01-28"],
      ["gemini-3.7-flash", "2027-01-28"],
      ["gemini-live-2.5-flash-native-audio", "2027-03-31"],
      ["text-embedding-005", "2027-04-01"],
      ["multimodalembedding@001", "2027-04-01"],
      ["gemini-2.0-flash", "2026-06-01"],
      ["imagegeneration@006", "2026-06-30"],
      ["imagen-3.0-capability-001", "2026-06-30"],
      ["gemini-1.5-pro-002", "2025-09-24"],
      ["textembedding-gecko@003", "2025-05-24"],
      ["gemini-1.0-pro-001", "2025-04-21"],
      ["chat-bison", "2025-04-21"],
    ];
    for (const [m, d] of cases) expect(find(vertex, m)?.date, m).toBe(d);
  });

  it("has partner and open model shutdowns", () => {
    expect(find(vertex, "claude-opus-4-5")?.date).toBe("2027-01-22");
    expect(find(vertex, "claude-sonnet-4-5")?.date).toBe("2026-12-08");
    expect(find(vertex, "claude-3-opus")?.date).toBe("2025-08-01");
    expect(find(vertex, "claude-3-5-sonnet-v2")?.date).toBe("2026-02-19");
    const maas = find(vertex, "deepseek-r1-0528-maas")!;
    expect(maas.date).toBe("2026-10-21");
    expect(maas.models).toHaveLength(16);
  });

  it("has the Vertex AI SDK Generative AI module shutdown as an endpoint retirement", () => {
    const e = googleEvents.find((x) => x.id === SDK_EVENT_ID)!;
    expect(e.kind).toBe("endpoint-retirement");
    expect(e.provider).toBe("google-vertex");
    expect(e.date).toBe("2026-06-24");
    expect(e.noticeDate).toBe("2025-06-24");
    expect(e.confidence).toBe("official");
    expect(e.models).toBeUndefined();
    expect(e.sources.map((s) => s.url)).toEqual([VERTEX_URLS[1], SDK_GUIDE_URL]);
    for (const s of e.sources) expect(s.checkedOn).toBe("2026-12-22");
    expect(e.summary).toContain("Google Gen AI SDK");
    expect(e.summary).toContain("vertexai.generative_models");
    expect(e.title + e.summary).not.toMatch(/[\u2013\u2014]/);
    expect(e.alternatives?.[0]?.url).toBe(SDK_GUIDE_URL);
  });

  it("leaves out minimum dates written as 'or later'", () => {
    for (const m of ["gemini-4-argon", "gemini-3.8-flash", "veo-3.1-generate-001", "gemini-embedding-001"]) {
      expect(find(vertex, m), m).toBeUndefined();
    }
  });
});

describe("google events: redirects", () => {
  // Each value read on https://aistudio.google.com/docs/deprecations on 22 Dec 2026: from the date, Google answers
  // calls to the old model with the new one instead of failing. Billing and new-project wording is per row.
  const EXPECTED: Record<string, { to: string; billedAsTarget?: boolean; newProjectsFail?: boolean }> = {
    "google-2026-11-06-gemini-embedding-2-preview": { to: "gemini-embedding-2" },
    "google-2026-12-01-gemini-2.5-flash": { to: "gemini-3.5-flash-lite", billedAsTarget: true },
    "google-2026-12-01-gemini-2.5-pro": { to: "gemini-3.8-flash", billedAsTarget: true },
    "google-2026-12-10-gemini-omni-1.1-flash": { to: "gemini-omni-1.2-flash" },
    "google-2026-12-15-gemini-4-argon": { to: "gemini-4-carbon", billedAsTarget: true, newProjectsFail: true },
  };

  it("marks the five Gemini API models whose calls Google sends to another model", () => {
    for (const [id, r] of Object.entries(EXPECTED)) {
      const e = googleEvents.find((x) => x.id === id);
      expect(e, id).toBeDefined();
      expect(e!.redirect, id).toEqual(r);
      expect(e!.provider, id).toBe("google");
      expect(e!.sources[0]!.url, id).toBe(GEMINI_URL);
      // The summary says the same thing in words, and the target is also the first replacement.
      expect(e!.summary, id).toContain(r.to);
      expect(e!.replacements?.[0], id).toBe(r.to);
    }
  });

  it("marks no other event, and not lyria-realtime-exp, which Google shuts down with no rerouting", () => {
    expect(googleEvents.filter((e) => e.redirect !== undefined).map((e) => e.id).sort()).toEqual(Object.keys(EXPECTED).sort());
    expect(find(gemini, "lyria-realtime-exp")!.redirect).toBeUndefined();
    expect(find(vertex, "gemini-2.5-pro")!.redirect).toBeUndefined();
  });
});
