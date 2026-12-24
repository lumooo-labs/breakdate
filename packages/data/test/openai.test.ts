import { describe, expect, it } from "vitest";
import { openaiEvents } from "../src/events/openai.js";
import { validateEvents } from "../src/validate.js";
import type { BreakEvent } from "../src/types.js";

const DEPRECATIONS_URL = "https://developers.openai.com/api/docs/deprecations";
const QUICKSTART_URL = "https://developers.openai.com/api/docs/guides/latest-model/gpt-6-astra.md";
const TODAY = "2026-12-22";
const MODEL_PAGE = "https://developers.openai.com/api/docs/models/";

// Events for IDs that an OpenAI model page marks shut down but the deprecations page does not list.
// Their date comes from the related row, they have no notice date, and their second source is the model page.
const DERIVED: Record<string, { models: string[]; date: string; replacements: string[]; page: string }> = {
  "openai-2026-05-07-gpt-4o-audio-preview-2025-06-03": {
    models: ["gpt-4o-audio-preview-2025-06-03", "gpt-4o-audio-preview-2024-12-17"],
    date: "2026-05-07",
    replacements: ["gpt-audio-1.5"],
    page: "gpt-4o-audio-preview",
  },
  "openai-2026-05-07-gpt-4o-mini-audio-preview-2024-12-17": {
    models: ["gpt-4o-mini-audio-preview-2024-12-17"],
    date: "2026-05-07",
    replacements: [],
    page: "gpt-4o-mini-audio-preview",
  },
  "openai-2026-05-07-gpt-4o-mini-realtime-preview-2024-12-17": {
    models: ["gpt-4o-mini-realtime-preview-2024-12-17"],
    date: "2026-05-07",
    replacements: [],
    page: "gpt-4o-mini-realtime-preview",
  },
  "openai-2026-07-23-gpt-4o-search-preview": {
    models: ["gpt-4o-search-preview"],
    date: "2026-07-23",
    replacements: ["gpt-5.6-terra"],
    page: "gpt-4o-search-preview",
  },
  "openai-2026-07-23-gpt-4o-mini-search-preview": {
    models: ["gpt-4o-mini-search-preview"],
    date: "2026-07-23",
    replacements: ["gpt-5.6-terra"],
    page: "gpt-4o-mini-search-preview",
  },
  "openai-2025-10-27-o1-mini-2024-09-12": { models: ["o1-mini-2024-09-12"], date: "2025-10-27", replacements: [], page: "o1-mini" },
  "openai-2025-07-28-o1-preview-2024-09-12": { models: ["o1-preview-2024-09-12"], date: "2025-07-28", replacements: [], page: "o1-preview" },
  "openai-2025-07-14-gpt-4.5-preview-2025-02-27": {
    models: ["gpt-4.5-preview-2025-02-27"],
    date: "2025-07-14",
    replacements: [],
    page: "gpt-4.5-preview",
  },
};

// API shutdowns that already happened. Code that calls them fails today, so the scanner has to say so.
const DOCS = "https://developers.openai.com/api/docs/";
const PAST_APIS: Record<string, { title: string; date: string; noticeDate: string; guides: string[]; summary: RegExp; moveTo?: [name: string, url: string] }> = {
  "openai-2026-08-26-assistants-api": {
    title: "OpenAI shut down the Assistants API",
    date: "2026-08-26",
    noticeDate: "2025-08-26",
    guides: [`${DOCS}assistants/migration.md`],
    summary: /failed since 26 Aug 2026.*Responses API and Conversations API/,
    moveTo: ["Responses API and Conversations API", `${DOCS}assistants/migration`],
  },
  "openai-2026-09-24-videos-api": {
    title: "OpenAI shut down the Videos API",
    date: "2026-09-24",
    noticeDate: "2026-03-24",
    guides: [`${DOCS}guides/video-generation.md`],
    summary: /failed since 24 Sep 2026.*no one to one replacement/,
  },
  "openai-2026-11-30-v1-prompts": {
    title: "OpenAI shut down /v1/prompts and reusable prompt objects",
    date: "2026-11-30",
    noticeDate: "2026-06-03",
    guides: [`${DOCS}guides/prompting/migrate-from-prompt-object.md`],
    summary: /failed since 30 Nov 2026.*into your code/,
    moveTo: ["Prompts in your own code", `${DOCS}guides/prompting/migrate-from-prompt-object`],
  },
  "openai-2026-11-30-evals-api": {
    title: "OpenAI shut down the Evals API",
    date: "2026-11-30",
    noticeDate: "2026-06-03",
    guides: [`${DOCS}guides/evals.md`],
    summary: /failed since 30 Nov 2026.*Promptfoo/,
    moveTo: ["Promptfoo", `${DOCS}guides/evals`],
  },
  "openai-2026-12-15-fine-tuning-api": {
    title: "OpenAI shut down the self-serve fine-tuning API",
    date: "2026-12-15",
    noticeDate: "2026-05-07",
    guides: [],
    summary: /failed since 15 Dec 2026.*fine-tuned models still answer until their base model shuts down/,
  },
};

const on = (date: string) => openaiEvents.filter((e) => e.date === date);
const modelEventsOn = (date: string) => on(date).filter((e) => e.kind === "model-retirement");
const byModel = (id: string): BreakEvent | undefined => openaiEvents.find((e) => e.models?.includes(id));
const sorted = (xs: string[]) => [...xs].sort();

describe("openai events: shape", () => {
  it("passes the dataset validator on its own", () => {
    expect(validateEvents(openaiEvents)).toEqual([]);
  });

  it("is all provider openai, confidence official, sourced from the deprecations page", () => {
    expect(openaiEvents.length).toBeGreaterThan(0);
    for (const e of openaiEvents) {
      expect(e.provider).toBe("openai");
      expect(e.confidence).toBe("official");
      expect(e.sources[0]).toEqual({ url: DEPRECATIONS_URL, title: expect.any(String), checkedOn: "2026-12-22" });
      for (const s of e.sources.slice(1)) expect(s.checkedOn, e.id).toBe("2026-12-22");
      if (DERIVED[e.id]) continue;
      expect(e.noticeDate, e.id).toMatch(/^\d{4}-\d{2}-\d{2}$/);
      expect(e.noticeDate! < e.date, e.id).toBe(true);
    }
  });

  it("uses ids of the form openai-YYYY-MM-DD-<first model id>", () => {
    for (const e of openaiEvents.filter((x) => x.kind === "model-retirement")) {
      expect(e.id).toBe(`openai-${e.date}-${e.models![0]!.toLowerCase()}`);
    }
  });

  it("lists every model ID in exactly one official event", () => {
    const seen = new Map<string, string>();
    for (const e of openaiEvents) {
      for (const m of e.models ?? []) {
        expect(seen.get(m), `${m} is in ${seen.get(m)} and ${e.id}`).toBeUndefined();
        seen.set(m, e.id);
      }
    }
    expect(seen.size).toBeGreaterThan(150);
  });

  it("has no em or en dashes in titles or summaries", () => {
    for (const e of openaiEvents) expect(e.title + e.summary).not.toMatch(/[\u2013\u2014]/);
  });
});

describe("openai events: 14 Jan 2027", () => {
  const jan14 = modelEventsOn("2027-01-14");

  it("has exactly 4 events with the exact IDs and snapshots", () => {
    expect(on("2027-01-14")).toHaveLength(4);
    const models = Object.fromEntries(jan14.map((e) => [e.models![0], sorted(e.models!)]));
    expect(models).toEqual({
      "gpt-4o": sorted(["gpt-4o", "gpt-4o-2024-08-06", "gpt-4o-2024-11-20"]),
      "gpt-4o-mini": sorted(["gpt-4o-mini", "gpt-4o-mini-2024-07-18"]),
      "gpt-4.1": sorted(["gpt-4.1", "gpt-4.1-2025-04-14"]),
      "gpt-4.1-mini": sorted(["gpt-4.1-mini", "gpt-4.1-mini-2025-04-14"]),
    });
    expect(jan14.flatMap((e) => e.models!)).toHaveLength(9);
  });

  it("includes gpt-4o-mini-2024-07-18", () => {
    const e = byModel("gpt-4o-mini-2024-07-18");
    expect(e?.id).toBe("openai-2027-01-14-gpt-4o-mini");
    expect(e?.date).toBe("2027-01-14");
  });

  it("points every 14 Jan event at gpt-6-luna with the migration rule, fine-tunes and quickstart source", () => {
    for (const e of jan14) {
      expect(e.replacements).toEqual(["gpt-6-luna"]);
      expect(e.migrationRules).toEqual(["openai-to-gpt-6-luna"]);
      expect(e.fineTunesAffected).toBe(true);
      expect(e.noticeDate).toBe("2026-10-14");
      expect(e.sources.map((s) => s.url)).toEqual([DEPRECATIONS_URL, QUICKSTART_URL]);
      expect(e.sources[1]?.title).toBe("Using GPT-6 (migration quickstart)");
    }
  });

  it("does not confuse gpt-4o-2024-05-13, which shut down earlier", () => {
    expect(byModel("gpt-4o-2024-05-13")?.date).toBe("2026-10-23");
  });
});

describe("openai events: upcoming rows", () => {
  const upcoming = openaiEvents.filter((e) => e.date > TODAY);

  it("has the right number of events per date", () => {
    const counts: Record<string, number> = {};
    for (const e of upcoming) counts[e.date] = (counts[e.date] ?? 0) + 1;
    expect(counts).toEqual({
      "2027-01-06": 3,
      "2027-01-11": 1,
      "2027-01-14": 4,
      "2027-01-20": 9,
      "2027-02-01": 1,
      "2027-02-10": 1,
      "2027-02-26": 5,
      "2027-04-01": 3,
      "2027-06-01": 2,
    });
  });

  it("marks fine-tunes as affected on every upcoming model event", () => {
    for (const e of upcoming.filter((x) => x.kind === "model-retirement")) expect(e.fineTunesAffected, e.id).toBe(true);
  });

  it("has the exact model IDs for the other upcoming rows", () => {
    expect(sorted(modelEventsOn("2027-01-06").flatMap((e) => e.models!))).toEqual(
      sorted(["tts-1", "tts-1-hd", "gpt-4o-mini-tts", "gpt-4o-mini-tts-2025-03-20", "gpt-4o-mini-tts-2025-12-15"]),
    );
    expect(sorted(modelEventsOn("2027-01-20").flatMap((e) => e.models!))).toEqual(
      sorted([
        "gpt-realtime", "gpt-realtime-2025-08-28", "gpt-audio", "gpt-audio-2025-08-28", "gpt-4o-audio", "gpt-4o-realtime",
        "gpt-realtime-mini", "gpt-realtime-mini-2025-12-15", "gpt-audio-mini", "gpt-audio-mini-2025-12-15",
        "gpt-4o-mini-realtime", "gpt-4o-mini-audio", "gpt-4o-mini-transcribe-2025-03-20",
      ]),
    );
    expect(sorted(modelEventsOn("2027-02-26").flatMap((e) => e.models!))).toEqual(
      sorted(["whisper-1", "gpt-4o-transcribe", "gpt-4o-mini-transcribe", "gpt-4o-mini-transcribe-2025-12-15", "gpt-4o-transcribe-diarize"]),
    );
    expect(sorted(modelEventsOn("2027-04-01").flatMap((e) => e.models!))).toEqual(
      sorted(["gpt-5.3-codex", "gpt-5.4-nano", "gpt-5.4-nano-2026-03-17", "gpt-5.1", "gpt-5.1-2025-11-13"]),
    );
    expect(sorted(modelEventsOn("2027-06-01").flatMap((e) => e.models!))).toEqual(sorted(["gpt-realtime-2", "gpt-live-1"]));
  });

  it("has the replacements exactly as the page lists them", () => {
    const repl = (id: string) => byModel(id)?.replacements;
    expect(repl("tts-1")).toEqual(["gpt-realtime-2.1-mini"]);
    expect(repl("gpt-4o-mini-tts-2025-12-15")).toEqual(["gpt-realtime-2.1-mini"]);
    expect(repl("gpt-realtime")).toEqual(["gpt-realtime-2.1"]);
    expect(repl("gpt-4o-audio")).toEqual(["gpt-audio-1.5"]);
    expect(repl("gpt-audio-mini")).toEqual(["gpt-audio-1.5"]);
    expect(repl("gpt-4o-mini-realtime")).toEqual(["gpt-realtime-2.1-mini"]);
    // The page lists gpt-4o-mini-transcribe-2025-12-15, which itself shuts down on 26 Feb 2027.
    expect(repl("gpt-4o-mini-transcribe-2025-03-20")).toEqual([]);
    expect(repl("gpt-5.5-cyber-preview")).toEqual([]);
    expect(repl("gpt-image-2-2026-04-21")).toEqual(["gpt-image-2.6-sunburst", "gpt-image-2.6-flare"]);
    // The page says "gpt-live-transcribe or gpt-transcribe". gpt-transcribe comes first because only it runs on
    // /v1/audio/transcriptions, and core uses the first replacement as the default fix.
    for (const m of ["whisper-1", "gpt-4o-transcribe", "gpt-4o-mini-transcribe", "gpt-4o-transcribe-diarize"]) {
      expect(repl(m)).toEqual(["gpt-transcribe", "gpt-live-transcribe"]);
    }
    expect(repl("gpt-5.3-codex")).toEqual(["gpt-6.2-sol"]);
    expect(repl("gpt-5.4-nano-2026-03-17")).toEqual(["gpt-6-luna"]);
    expect(repl("gpt-5.1")).toEqual(["gpt-6.2-sol"]);
    expect(repl("gpt-realtime-2")).toEqual(["gpt-realtime-2.1"]);
    expect(repl("gpt-live-1")).toEqual(["gpt-live-1.1"]);
  });

  it("explains the cyber preview replacement in the summary", () => {
    expect(byModel("gpt-5.5-cyber-preview")?.summary).toMatch(/cyber model/);
  });

  it("warns that the text-to-speech replacement does not run on /v1/audio/speech", () => {
    for (const e of modelEventsOn("2027-01-06")) {
      expect(e.summary, e.id).toMatch(/gpt-realtime-2\.1-mini/);
      expect(e.summary, e.id).toMatch(/does not work on \/v1\/audio\/speech/);
      expect(e.summary, e.id).toMatch(/Realtime API/);
      expect(e.summary, e.id).toMatch(/word for word/);
    }
  });

  it("says which transcription replacement runs on /v1/audio/transcriptions, with the model pages as sources", () => {
    for (const m of ["whisper-1", "gpt-4o-transcribe", "gpt-4o-mini-transcribe", "gpt-4o-transcribe-diarize"]) {
      const e = byModel(m)!;
      expect(e.summary, m).toMatch(/Only gpt-transcribe works on \/v1\/audio\/transcriptions/);
      expect(e.summary, m).toMatch(/gpt-live-transcribe is for realtime transcription sessions only/);
      expect(e.sources.map((s) => s.url), m).toEqual([
        DEPRECATIONS_URL,
        `${MODEL_PAGE}gpt-transcribe.md`,
        `${MODEL_PAGE}gpt-live-transcribe.md`,
      ]);
    }
  });

  it("names both hops for gpt-4o-mini-transcribe-2025-03-20 instead of a replacement that dies 37 days later", () => {
    const e = byModel("gpt-4o-mini-transcribe-2025-03-20")!;
    expect(e.summary).toMatch(/gpt-4o-mini-transcribe-2025-12-15, but that also shuts down on 26 Feb 2027/);
    expect(e.summary).toMatch(/gpt-transcribe or gpt-live-transcribe/);
  });

  it("warns that the gpt-image-2.6 replacements do not support the Batch API", () => {
    for (const m of ["gpt-image-2", "gpt-image-1-mini", "gpt-image-1.5", "chatgpt-image-latest"]) {
      const e = byModel(m)!;
      expect(e.replacements, m).toEqual(["gpt-image-2.6-sunburst", "gpt-image-2.6-flare"]);
      expect(e.summary, m).toMatch(/neither works with the Batch API/);
      expect(e.summary, m).toMatch(/\/v1\/batches/);
      expect(e.sources.map((s) => s.url), m).toEqual([
        DEPRECATIONS_URL,
        `${MODEL_PAGE}gpt-image-2.6-sunburst.md`,
        `${MODEL_PAGE}gpt-image-2.6-flare.md`,
      ]);
    }
  });

  it("has the two feature and endpoint rows", () => {
    const eu = openaiEvents.find((e) => e.id === "openai-2027-01-11-eu-data-residency-fast-priority");
    expect(eu?.kind).toBe("endpoint-retirement");
    expect(eu?.models).toBeUndefined();
    expect(eu?.summary).toMatch(/EU data residency/);
    const tr = openaiEvents.find((e) => e.id === "openai-2027-02-26-v1-audio-translations");
    expect(tr?.kind).toBe("endpoint-retirement");
    expect(tr?.endpoints).toEqual(["/v1/audio/translations"]);
    expect(tr?.summary).toMatch(/\/v1\/realtime\/translations/);
  });
});

describe("openai events: migration rules", () => {
  it("sets openai-to-gpt-6-luna only on the four 14 Jan events and gpt-5.4-nano", () => {
    const withRules = openaiEvents.filter((e) => e.migrationRules !== undefined);
    expect(sorted(withRules.map((e) => e.id))).toEqual(
      sorted([
        "openai-2027-01-14-gpt-4o",
        "openai-2027-01-14-gpt-4o-mini",
        "openai-2027-01-14-gpt-4.1",
        "openai-2027-01-14-gpt-4.1-mini",
        "openai-2027-04-01-gpt-5.4-nano",
      ]),
    );
    for (const e of withRules) expect(e.migrationRules).toEqual(["openai-to-gpt-6-luna"]);
  });
});

describe("openai events: past shutdowns", () => {
  const past = openaiEvents.filter((e) => e.date <= TODAY);

  it("are all model shutdowns, except the API shutdowns listed in PAST_APIS", () => {
    expect(past.length).toBeGreaterThan(90);
    const apis = past.filter((e) => e.kind !== "model-retirement").map((e) => e.id);
    expect(sorted(apis)).toEqual(sorted(Object.keys(PAST_APIS)));
  });

  it("have the API shutdown dates, notice dates and guides from OpenAI's page", () => {
    for (const [id, want] of Object.entries(PAST_APIS)) {
      const e = openaiEvents.find((x) => x.id === id);
      expect(e, id).toBeDefined();
      expect(e!.kind, id).toBe("endpoint-retirement");
      expect(e!.title, id).toBe(want.title);
      expect(e!.date, id).toBe(want.date);
      expect(e!.noticeDate, id).toBe(want.noticeDate);
      expect(id.startsWith(`openai-${want.date}-`), id).toBe(true);
      expect(e!.sources.map((s) => s.url), id).toEqual([DEPRECATIONS_URL, ...want.guides]);
      expect(e!.models, id).toBeUndefined();
      expect(e!.replacements, id).toBeUndefined();
      // The switch list and the web pages print `endpoints` as "who is affected": the code signals are detect rules.
      expect(e!.endpoints, id).toBeUndefined();
      expect(e!.detect?.length ?? 0, id).toBeGreaterThan(0);
      for (const r of e!.detect!) expect(r.severity, id).toBeUndefined();
      expect(e!.summary, id).toMatch(want.summary);
      // Where to move, only where OpenAI's page names something.
      expect(e!.alternatives?.map((x) => [x.name, x.url]), id).toEqual(want.moveTo && [want.moveTo]);
    }
  });

  it("keeps grouped IDs together", () => {
    expect(sorted(byModel("gpt-4")!.models!)).toEqual(sorted(["gpt-4-0613", "gpt-4", "gpt-4-0613-completions", "gpt-4-completions"]));
    expect(byModel("gpt-4-turbo-preview")?.models).toEqual(["gpt-4-0125-preview", "gpt-4-turbo-preview", "gpt-4-turbo-preview-completions"]);
    expect(byModel("o1")?.models).toEqual(["o1-2024-12-17", "o1"]);
  });

  it("has the right dates for known shutdowns", () => {
    expect(byModel("gpt-5")?.date).toBe("2026-12-11");
    expect(byModel("gpt-3.5-turbo")?.date).toBe("2026-10-23");
    expect(byModel("gpt-3.5-turbo-instruct")?.date).toBe("2026-09-28");
    expect(byModel("dall-e-3")?.date).toBe("2026-05-12");
    expect(byModel("gpt-4-32k")?.date).toBe("2025-06-06");
    expect(byModel("text-davinci-003")?.date).toBe("2024-01-04");
    expect(byModel("code-cushman-001")?.date).toBe("2023-03-23");
  });

  it("uses the final date for gpt-4-0314 and lists code-davinci-002 once", () => {
    expect(byModel("gpt-4-0314")?.date).toBe("2026-03-26");
    expect(openaiEvents.filter((e) => e.models?.includes("code-davinci-002"))).toHaveLength(1);
  });

  it("never names a shut down or scheduled model as a replacement, past or upcoming", () => {
    const scheduled = new Set(openaiEvents.flatMap((e) => e.models ?? []));
    for (const e of openaiEvents) {
      for (const r of e.replacements ?? []) expect(scheduled.has(r), `${e.id} -> ${r}`).toBe(false);
    }
    expect(byModel("gpt-4-32k")?.replacements).toEqual([]);
    expect(byModel("gpt-4-32k")?.summary).toMatch(/gpt-4o, which shuts down on 14 Jan 2027/);
    expect(byModel("gpt-5")?.replacements).toEqual(["gpt-6.2-sol"]);
    expect(byModel("text-similarity-ada-001")?.replacements).toEqual(["text-embedding-3-small"]);
  });

  it("leaves out a replacement that has no current model page", () => {
    const e = byModel("codex-mini-latest")!;
    expect(e.replacements).toEqual([]);
    expect(e.summary).toMatch(/OpenAI listed gpt-5-codex-mini, which is not in OpenAI's current model list/);
    expect(e.sources.map((s) => s.url)).toEqual([DEPRECATIONS_URL, `${MODEL_PAGE}all.md`]);
  });

  it("maps the omni-moderation name to its exact model ID", () => {
    for (const m of ["text-moderation-007", "text-moderation-stable", "text-moderation-latest"]) {
      const e = byModel(m)!;
      expect(e.replacements, m).toEqual(["omni-moderation-latest"]);
      expect(e.summary, m).toMatch(/omni-moderation, whose model ID is omni-moderation-latest/);
      expect(e.sources.map((s) => s.url), m).toEqual([DEPRECATIONS_URL, `${MODEL_PAGE}omni-moderation-latest.md`]);
    }
  });

  it("records fine-tune behaviour only where the page states it", () => {
    expect(byModel("gpt-3.5-turbo-0613")?.fineTunesAffected).toBe(false);
    expect(byModel("gpt-3.5-turbo-16k-0613")?.fineTunesAffected).toBe(false);
    // The fine-tune note covers only the November 2023 snapshots; gpt-3.5-turbo-0301 was announced in June 2023.
    expect(byModel("gpt-3.5-turbo-0301")?.fineTunesAffected).toBeUndefined();
    expect(byModel("gpt-3.5-turbo-0301")?.summary).not.toMatch(/fine-tune/);
    expect(byModel("gpt-4o-2024-05-13")?.fineTunesAffected).toBe(true);
    expect(byModel("davinci")?.fineTunesAffected).toBe(true);
    expect(byModel("gpt-5")?.fineTunesAffected).toBeUndefined();
  });
});

describe("openai events: IDs shut down on model pages but missing from the deprecations page", () => {
  it("has one past event for each, dated from the related row, with the model page as second source", () => {
    for (const [id, want] of Object.entries(DERIVED)) {
      const e = openaiEvents.find((x) => x.id === id);
      expect(e, id).toBeDefined();
      expect(e!.kind).toBe("model-retirement");
      expect(e!.models).toEqual(want.models);
      expect(e!.date).toBe(want.date);
      expect(e!.date < TODAY, id).toBe(true);
      expect(e!.replacements).toEqual(want.replacements);
      expect(e!.noticeDate, id).toBeUndefined();
      expect(e!.fineTunesAffected, id).toBeUndefined();
      expect(e!.sources.map((s) => s.url)).toEqual([DEPRECATIONS_URL, `${MODEL_PAGE}${want.page}.md`]);
      expect(e!.summary).toMatch(/^OpenAI's model page lists .+ as shut down\. The deprecations page has no row for (it|them), so the date/);
    }
  });

  it("finds every one of these IDs, and never with a future date", () => {
    for (const m of [
      "gpt-4o-audio-preview-2024-12-17",
      "gpt-4o-audio-preview-2025-06-03",
      "gpt-4o-mini-audio-preview-2024-12-17",
      "gpt-4o-mini-realtime-preview-2024-12-17",
      "gpt-4o-search-preview",
      "gpt-4o-mini-search-preview",
      "o1-mini-2024-09-12",
      "o1-preview-2024-09-12",
      "gpt-4.5-preview-2025-02-27",
    ]) {
      const e = byModel(m);
      expect(e, m).toBeDefined();
      expect(e!.date <= TODAY, m).toBe(true);
    }
  });

  it("keeps the row events for the aliases and snapshots unchanged", () => {
    expect(byModel("gpt-4o-audio-preview")?.id).toBe("openai-2026-05-07-gpt-4o-audio-preview");
    expect(byModel("gpt-4o-search-preview-2025-03-11")?.id).toBe("openai-2026-07-23-gpt-4o-search-preview-2025-03-11");
    expect(byModel("o1-mini")?.id).toBe("openai-2025-10-27-o1-mini");
  });
});
