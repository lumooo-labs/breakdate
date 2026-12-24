import { describe, expect, it } from "vitest";
import { trackerEvents } from "../src/events/tracker.js";
import { openaiEvents } from "../src/events/openai.js";
import { anthropicEvents } from "../src/events/anthropic.js";
import { googleEvents } from "../src/events/google.js";
import { mistralEvents } from "../src/events/mistral.js";
import { awsBedrockEvents } from "../src/events/aws-bedrock.js";
import { azureOpenaiEvents } from "../src/events/azure-openai.js";
import { servicesEvents } from "../src/events/services.js";
import { validateEvents } from "../src/validate.js";
import type { BreakEvent } from "../src/types.js";

const LITELLM = {
  url: "https://github.com/BerriAI/litellm/blob/main/model_prices_and_context_window.json",
  title: "LiteLLM model list (community-maintained)",
  checkedOn: "2026-12-21",
};
const official: BreakEvent[] = [
  ...openaiEvents,
  ...anthropicEvents,
  ...googleEvents,
  ...mistralEvents,
  ...awsBedrockEvents,
  ...azureOpenaiEvents,
  ...servicesEvents,
].filter((e) => e.confidence === "official");

/** Same normalisation the generator used: case, underscores, Vertex @versions, Bedrock geo prefixes. */
function norm(provider: string, id: string): string {
  let x = id.toLowerCase().replace(/_/g, "-");
  if (provider === "google-vertex") x = x.split("@")[0]!;
  if (provider === "aws-bedrock") x = x.replace(/^(us|eu|apac|global|jp|au|ca|us-gov)\./, "");
  return x;
}
const slug = (e: BreakEvent) => `${e.provider}-${e.date}-${e.models![0]!}`.toLowerCase().replace(/[^a-z0-9.-]/g, "-");

/** LiteLLM's OpenAI-style names for Azure models, mapped to the names on the Azure schedule. */
const FAMILY_ALIAS: Record<string, string> = {
  "azure-openai:tts-1": "tts",
  "azure-openai:tts-1-hd": "tts-hd",
  "azure-openai:whisper-1": "whisper",
  "azure-openai:chat-latest": "gpt-chat-latest",
};
/** Same model under another spelling: ignore dated snapshot suffixes, Mistral YYMM versions and -latest; dots count as dashes. */
function family(provider: string, id: string): string {
  let x = norm(provider, id);
  x = FAMILY_ALIAS[`${provider}:${x}`] ?? x;
  return x.replace(/\./g, "-").replace(/-(\d{4}-\d{2}-\d{2}|\d{4})$/, "").replace(/-latest$/, "");
}

describe("tracker events: shape", () => {
  it("passes the dataset validator on its own", () => {
    expect(validateEvents(trackerEvents)).toEqual([]);
  });

  it("is all tracker confidence, sourced from LiteLLM, and says so in plain words", () => {
    expect(trackerEvents.length).toBeGreaterThan(0);
    for (const e of trackerEvents) {
      expect(e.kind).toBe("model-retirement");
      expect(e.confidence).toBe("tracker");
      expect(e.sources).toEqual([LITELLM]);
      expect(e.title.startsWith("Reported: "), e.id).toBe(true);
      expect(e.summary).toContain("community-maintained list (LiteLLM)");
      expect(e.summary).toMatch(/check it with .+ before you rely on it/);
      expect(e.title + e.summary).not.toMatch(/[\u2013\u2014]/);
      expect(e.replacements).toBeUndefined();
      expect(e.id).toBe(slug(e));
    }
  });

  it("only covers 22 Dec 2026 to 31 Dec 2027", () => {
    for (const e of trackerEvents) {
      expect(e.date >= "2026-12-22" && e.date <= "2027-12-31", e.id).toBe(true);
    }
  });

  it("has one event per provider and date, and each model once per provider", () => {
    const keys = new Set<string>();
    const models = new Set<string>();
    for (const e of trackerEvents) {
      const k = `${e.provider}:${e.date}`;
      expect(keys.has(k), k).toBe(false);
      keys.add(k);
      for (const m of e.models!) {
        const mk = `${e.provider}:${m}`;
        expect(models.has(mk), mk).toBe(false);
        models.add(mk);
      }
    }
  });

  it("uses vendor model IDs with no LiteLLM routing prefixes, and skips aggregators", () => {
    const aggregators = ["openrouter", "together", "together-ai", "deepinfra", "fireworks", "fireworks-ai", "databricks", "wandb", "crusoe", "friendliai", "chatgpt"];
    for (const e of trackerEvents) {
      expect(aggregators).not.toContain(e.provider);
      for (const m of e.models!) {
        expect(m, m).not.toContain("/");
        expect(m.startsWith("ft:"), m).toBe(false);
      }
    }
  });
});

describe("tracker events: never duplicate an official entry", () => {
  const officialIds = new Map<string, string>();
  for (const e of official) for (const m of e.models ?? []) officialIds.set(`${e.provider}:${m}`, e.id);
  const officialNorm = new Map<string, string>();
  for (const e of official) for (const m of e.models ?? []) officialNorm.set(`${e.provider}:${norm(e.provider, m)}`, e.id);

  it("no tracker model ID is listed by an official event for the same provider", () => {
    for (const e of trackerEvents) for (const m of e.models!) {
      const hit = officialIds.get(`${e.provider}:${m}`);
      expect(hit, `${e.id}: ${m} is already in ${hit}`).toBeUndefined();
    }
  });

  it("not even after ignoring case, Vertex @versions and Bedrock geo prefixes", () => {
    for (const e of trackerEvents) for (const m of e.models!) {
      const hit = officialNorm.get(`${e.provider}:${norm(e.provider, m)}`);
      expect(hit, `${e.id}: ${m} matches ${hit}`).toBeUndefined();
    }
  });

  it("does not report a date for a model an official event lists on the same date under another spelling", () => {
    const officialFamily = new Map<string, string>();
    for (const e of official) for (const m of e.models ?? []) officialFamily.set(`${e.provider}:${family(e.provider, m)}:${e.date}`, e.id);
    for (const e of trackerEvents) for (const m of e.models!) {
      const hit = officialFamily.get(`${e.provider}:${family(e.provider, m)}:${e.date}`);
      expect(hit, `${e.id}: ${m} is the same model on the same date as ${hit}`).toBeUndefined();
    }
  });

  it("drops rows that official pages contradict", () => {
    const has = (p: string, m: string) => trackerEvents.some((e) => e.provider === p && e.models!.includes(m));
    // the Azure schedule lists mistral-large-4-latest with no retirement date
    expect(has("azure-openai", "mistral-large-4-latest")).toBe(false);
    // Mistral has no API ID mistral-medium-3; its Mistral Medium 3 (mistral-medium-2505) retired on 31 Aug 2026
    expect(has("mistral", "mistral-medium-3")).toBe(false);
    // OpenAI's model pages list these preview snapshots as shut down
    for (const m of ["gpt-4o-audio-preview-2024-12-17", "gpt-4o-audio-preview-2025-06-03", "gpt-4o-mini-audio-preview-2024-12-17", "gpt-4o-mini-realtime-preview-2024-12-17"]) {
      expect(has("openai", m), m).toBe(false);
    }
    // same model, same date as an official row under a LiteLLM spelling
    for (const [p, m] of [["azure-openai", "tts-1"], ["azure-openai", "whisper-1"], ["azure-openai", "chat-latest"], ["azure-openai", "gpt-5.5-2026-04-23"], ["mistral", "mistral-medium-2604"], ["mistral", "voxtral-mini-realtime-2602"]]) {
      expect(has(p!, m!), m).toBe(false);
    }
  });

  it("covers known gaps in the official pages", () => {
    const find = (p: string, m: string) => trackerEvents.find((e) => e.provider === p && e.models!.includes(m));
    expect(find("mistral", "mistral-code-latest")?.date).toBe("2026-12-31");
    expect(find("google-vertex", "claude-haiku-4-5")?.date).toBe("2027-02-28");
    expect(find("aws-bedrock", "moonshotai.kimi-k2.5")?.date).toBe("2027-04-25");
  });
});
