// Test fixture events, shaped like the real dataset. The OpenAI rows mirror the official deprecations page
// (https://developers.openai.com/api/docs/deprecations, read 2026-12-22). Rows on example.com are made up
// for tests only (past event, Azure event, price change) and must never ship as data.
import type { BreakEvent } from "@breakdate/data";

const DEPRECATIONS = {
  url: "https://developers.openai.com/api/docs/deprecations",
  title: "OpenAI API deprecations",
  checkedOn: "2026-12-22",
};

function luna(id: string, name: string, models: string[]): BreakEvent {
  return {
    id,
    kind: "model-retirement",
    provider: "openai",
    title: `OpenAI shuts down ${name}`,
    date: "2027-01-14",
    noticeDate: "2026-10-14",
    models,
    replacements: ["gpt-6-luna"],
    fineTunesAffected: true,
    confidence: "official",
    sources: [DEPRECATIONS],
    migrationRules: ["openai-to-gpt-6-luna"],
    summary: `${name} stops answering on 14 Jan 2027. Move to gpt-6-luna and set reasoning effort to none.`,
  };
}

export const GPT4O = luna("openai-2027-01-14-gpt-4o", "gpt-4o", ["gpt-4o", "gpt-4o-2024-08-06", "gpt-4o-2024-11-20"]);
export const GPT4O_MINI = luna("openai-2027-01-14-gpt-4o-mini", "gpt-4o-mini", ["gpt-4o-mini", "gpt-4o-mini-2024-07-18"]);
export const GPT41 = luna("openai-2027-01-14-gpt-4.1", "gpt-4.1", ["gpt-4.1", "gpt-4.1-2025-04-14"]);
export const GPT41_MINI = luna("openai-2027-01-14-gpt-4.1-mini", "gpt-4.1-mini", ["gpt-4.1-mini", "gpt-4.1-mini-2025-04-14"]);

/** Real row: a reasoning model that also moves to gpt-6-luna (not in the default set). */
export const GPT54_NANO: BreakEvent = {
  ...luna("openai-2027-04-01-gpt-5.4-nano", "gpt-5.4-nano", ["gpt-5.4-nano", "gpt-5.4-nano-2026-03-17"]),
  date: "2027-04-01",
  noticeDate: "2026-10-01",
  summary: "gpt-5.4-nano stops answering on 1 Apr 2027. Move to gpt-6-luna.",
};

export const TTS1: BreakEvent = {
  id: "openai-2027-01-06-tts-1",
  kind: "model-retirement",
  provider: "openai",
  title: "OpenAI shuts down tts-1",
  date: "2027-01-06",
  noticeDate: "2026-10-01",
  models: ["tts-1"],
  replacements: ["gpt-realtime-2.1-mini"],
  confidence: "official",
  sources: [DEPRECATIONS],
  summary: "tts-1 stops answering on 6 Jan 2027. Move to gpt-realtime-2.1-mini.",
};

export const TRANSLATIONS: BreakEvent = {
  id: "openai-2027-02-26-audio-translations",
  kind: "endpoint-retirement",
  provider: "openai",
  title: "OpenAI shuts down the audio translations endpoint",
  date: "2027-02-26",
  noticeDate: "2026-08-26",
  endpoints: ["/v1/audio/translations"],
  confidence: "official",
  sources: [DEPRECATIONS],
  summary: "The /v1/audio/translations endpoint stops on 26 Feb 2027.",
};

/** Test-only: a model that already shut down. */
export const PAST: BreakEvent = {
  id: "example-2025-06-01-example-old-model",
  kind: "model-retirement",
  provider: "example",
  title: "Example shuts down example-old-model",
  date: "2025-06-01",
  models: ["example-old-model"],
  replacements: ["example-new-model"],
  confidence: "tracker",
  sources: [{ url: "https://example.com/deprecations", title: "Example test source", checkedOn: "2026-12-22" }],
  summary: "Test fixture.",
};

/** Test-only: an Azure row for gpt-4.1 with its own date. */
export const AZURE_GPT41: BreakEvent = {
  id: "azure-openai-2027-03-01-gpt-4.1",
  kind: "model-retirement",
  provider: "azure-openai",
  title: "Azure retires gpt-4.1",
  date: "2027-03-01",
  models: ["gpt-4.1"],
  replacements: ["gpt-6-luna"],
  confidence: "tracker",
  sources: [{ url: "https://example.com/azure", title: "Example test source", checkedOn: "2026-12-22" }],
  summary: "Test fixture.",
};

/** Test-only: a price change. */
export const PRICE: BreakEvent = {
  id: "example-2027-02-01-example-priced-model",
  kind: "price-change",
  provider: "example",
  title: "Example raises the price of example-priced-model",
  date: "2027-02-01",
  models: ["example-priced-model"],
  confidence: "tracker",
  sources: [{ url: "https://example.com/pricing", title: "Example test source", checkedOn: "2026-12-22" }],
  summary: "Test fixture.",
};

export const TODAY = "2026-12-22";

/** The default set used by most tests. No Azure row, no transcribe row. */
export const fixtureEvents: BreakEvent[] = [GPT4O, GPT4O_MINI, GPT41, GPT41_MINI, TTS1, TRANSLATIONS, PAST, PRICE];
