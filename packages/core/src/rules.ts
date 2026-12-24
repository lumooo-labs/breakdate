// Migration rule sets and user-facing messages. Rules follow the vendor's own migration guide only.
import type { BreakEvent, Severity } from "./contract.js";
import { formatDate, plural } from "./dates.js";

/** Rule set id used in BreakEvent.migrationRules. */
export const LUNA_RULE = "openai-to-gpt-6-luna";
export const LUNA_MODEL = "gpt-6-luna";
/** OpenAI GPT-6 guide, "Migration quickstart" section (the HTML page, so the anchor works in a browser). */
export const LUNA_DOCS_URL = "https://developers.openai.com/api/docs/guides/latest-model/gpt-6-astra#migration-quickstart";
/** OpenAI deprecations page. */
export const DEPRECATIONS_URL = "https://developers.openai.com/api/docs/deprecations";
/** OpenAI prompt caching guide (linked from the GPT-6 migration quickstart). */
export const PROMPT_CACHE_URL = "https://developers.openai.com/api/docs/guides/prompt-caching";
/** Reasoning effort values gpt-6-luna accepts (OpenAI gpt-6-luna model page). */
export const LUNA_EFFORTS: readonly string[] = ["none", "low", "medium", "high", "xhigh", "max"];
/** Microsoft's model retirement page for Azure OpenAI / Foundry models. */
export const AZURE_RETIREMENTS_URL = "https://learn.microsoft.com/en-us/azure/foundry/openai/concepts/model-retirements";

/**
 * Rules for replacement models a user may pick with replacementOverride, from the GPT-6 guide's
 * "Update API and model parameters" checks: GPT-6 Astra and GPT-6.1 Sol do not support effort "none";
 * Astra, 6.1 Sol and 6.1 Terra need the Responses API for tool calling; GPT-6 Sol and Luna allow
 * Chat Completions tools only with effort "none".
 */
export const OVERRIDE_RULES: Readonly<Record<string, { supportsNone: boolean; chatTools: "none-only" | "responses-only" }>> = {
  "gpt-6-luna": { supportsNone: true, chatTools: "none-only" },
  "gpt-6-sol": { supportsNone: true, chatTools: "none-only" },
  "gpt-6.1-terra": { supportsNone: true, chatTools: "responses-only" },
  "gpt-6.1-sol": { supportsNone: false, chatTools: "responses-only" },
  "gpt-6-astra": { supportsNone: false, chatTools: "responses-only" },
};

/**
 * First openai SDK versions with what the fixer writes. Read from the SDK source at these tags:
 * openai-python v1.58.0 adds reasoning_effort to chat.completions.create (v1.57.4 has none);
 * openai-python v2.45.0 adds prompt_cache_options (v2.44.1 has none);
 * openai-node v6.9.0 adds "none" to ReasoningEffort (v6.8.0 has none);
 * openai-node v6.46.0 adds prompt_cache_options (v6.45.0 has none).
 */
export const SDK_MIN = {
  pyEffort: "1.58.0",
  pyCache: "2.45.0",
  nodeNone: "6.9.0",
  nodeCache: "6.46.0",
} as const;
export const PY_SDK_CHANGELOG = "https://github.com/openai/openai-python/blob/main/CHANGELOG.md";
export const NODE_SDK_CHANGELOG = "https://github.com/openai/openai-node/blob/master/CHANGELOG.md";

/** Finding rule ids. */
export const RULE = {
  modelId: "model-id",
  fineTune: "fine-tune-id",
  endpoint: "endpoint",
  azureDates: "azure-dates-differ",
  temperature: "param-temperature",
  topP: "param-top_p",
  topLogprobs: "param-top_logprobs",
  logprobs: "param-logprobs",
  chatTools: "chat-tools-needs-effort-none",
  promptCache: "param-prompt_cache_retention",
} as const;

/** Manual step and edit rule ids. */
export const STEP = {
  replaceModel: "model-id",
  fineTune: "fine-tune-id",
  endpoint: "endpoint",
  setEffortNone: "set-effort-none",
  blocked: "manual-migration",
  azure: "azure-deployment",
  checkUse: "check-use",
  checkOverride: "check-override",
  checkEffort: "check-effort-value",
  exported: "exported-variable",
  addEffort: "add-reasoning-effort-none",
  promptCacheOptions: "prompt-cache-options",
  promptCacheReview: "prompt-cache-review",
  unsupportedEndpoint: "unsupported-endpoint",
  tokenizer: "tokenizer",
  testData: "test-data",
  grader: "eval-grader",
  checkParams: "check-params",
  otherHost: "non-openai-host",
  sdkVersion: "sdk-version",
  envValue: "env-model-value",
} as const;

export type RiskRule =
  | typeof RULE.temperature
  | typeof RULE.topP
  | typeof RULE.topLogprobs
  | typeof RULE.logprobs
  | typeof RULE.chatTools
  | typeof RULE.promptCache;

/** Parameter name (snake or camel case) -> risk rule. */
export const RISKY_PARAMS: Record<string, RiskRule> = {
  temperature: RULE.temperature,
  top_p: RULE.topP,
  topP: RULE.topP,
  top_logprobs: RULE.topLogprobs,
  topLogprobs: RULE.topLogprobs,
  logprobs: RULE.logprobs,
  tools: RULE.chatTools,
  functions: RULE.chatTools,
  tool_choice: RULE.chatTools,
  toolChoice: RULE.chatTools,
  function_call: RULE.chatTools,
  functionCall: RULE.chatTools,
  prompt_cache_retention: RULE.promptCache,
  promptCacheRetention: RULE.promptCache,
};

/**
 * Models that never took a reasoning effort (gpt-4o and gpt-4.1 families and older chat models).
 * Moving them to effort "none" keeps behaviour closest. Reasoning models keep the effort they use today.
 */
export const NON_REASONING_SOURCE =
  /^(?:gpt-4o|gpt-4o-mini|gpt-4\.1|gpt-4\.1-mini|gpt-4\.1-nano|gpt-4|gpt-4-turbo|gpt-3\.5-turbo)(?:-\d{4}-\d{2}-\d{2}|-\d{4}|-preview)?$/;

/** True when the fixer moves this model to gpt-6-luna with reasoning effort "none" (it never took an effort). */
export function addsEffortNone(model: string): boolean {
  return NON_REASONING_SOURCE.test(model);
}

export function hasLunaRule(e: BreakEvent): boolean {
  return (e.migrationRules ?? []).includes(LUNA_RULE);
}

export function severityFor(e: BreakEvent): Severity {
  switch (e.kind) {
    case "price-change":
    case "free-tier-cut":
      return "changes";
    default:
      return "breaks";
  }
}

function whenText(date: string, daysLeft: number, past: string, future: string): string {
  const d = formatDate(date);
  if (daysLeft < 0) return `${past} on ${d} (${plural(-daysLeft, "day")} ago).`;
  if (daysLeft === 0) return `${future} today, ${d}.`;
  return `${future} on ${d} (${plural(daysLeft, "day")}).`;
}

function trackerNote(e: BreakEvent): string {
  return e.confidence === "tracker" ? " Reported date, check vendor." : "";
}

/** Display name for a cloud platform that resells models, when its date differs from the maker's. */
export function platformLabel(provider: string): string | undefined {
  switch (provider) {
    case "google-vertex":
      return "Vertex AI";
    case "aws-bedrock":
      return "Amazon Bedrock";
    case "azure-openai":
      return "Azure";
    default:
      return undefined;
  }
}

const PROVIDER_NAMES: Readonly<Record<string, string>> = {
  openai: "OpenAI",
  anthropic: "Anthropic",
  google: "Google",
  "google-vertex": "Vertex AI",
  "aws-bedrock": "Amazon Bedrock",
  "azure-openai": "Azure",
  mistral: "Mistral",
  deepseek: "DeepSeek",
  xai: "xAI",
  cohere: "Cohere",
  meta: "Meta",
};

/** Display name for an event's provider slug: "openai" is "OpenAI", "google-vertex" is "Vertex AI". */
export function providerName(provider: string): string {
  return PROVIDER_NAMES[provider] ?? provider.replace(/(^|-)([a-z])/g, (_, sep: string, c: string) => (sep ? " " : "") + c.toUpperCase());
}

export function modelMessage(model: string, e: BreakEvent, daysLeft: number, replacement: string | undefined, platform?: string): string {
  let head: string;
  if (e.kind === "model-retirement") {
    head = whenText(e.date, daysLeft, `${model} already stopped working`, `${model} stops working`);
  } else if (e.kind === "price-change") {
    head = whenText(e.date, daysLeft, `${model} changed price`, `${model} changes price`);
  } else if (e.kind === "free-tier-cut") {
    head = whenText(e.date, daysLeft, `The free tier for ${model} was cut`, `The free tier for ${model} is cut`);
  } else {
    head = whenText(e.date, daysLeft, `${model} already stopped working`, `${model} stops working`);
  }
  const tail =
    e.kind === "model-retirement" || e.kind === "service-shutdown" || e.kind === "endpoint-retirement"
      ? replacement
        ? ` Replace with ${replacement}.`
        : " Check the vendor page for what to use instead."
      : "";
  return (platform ? `On ${platform}, ` : "") + head + trackerNote(e) + tail;
}

/** Info finding for a model that is only used to pick a tokenizer. */
export function tokenizerMessage(model: string): string {
  return `${model} is only used here to pick a tokenizer or count tokens. That does not call the API, so this line keeps working.`;
}

export function fineTuneMessage(base: string, e: BreakEvent, daysLeft: number): string {
  return (
    whenText(e.date, daysLeft, `This fine-tune of ${base} already stopped working`, `This fine-tune of ${base} stops working`) +
    trackerNote(e) +
    (daysLeft >= 0 ? " Save its answers before then." : "")
  );
}

export function endpointMessage(endpoint: string, e: BreakEvent, daysLeft: number): string {
  return whenText(e.date, daysLeft, `${endpoint} already stopped working`, `${endpoint} stops working`) + trackerNote(e);
}

/** Note for an API path that only sits in a list of routes (a table of known paths), not in a request. */
export function routeListMessage(endpoint: string, e: BreakEvent): string {
  return `${endpoint} is listed in a list of API routes here, not requested, so this line keeps working. ${e.title.replace(/\.$/, "")} on ${formatDate(e.date)}.${trackerNote(e)}`;
}

/** Note for an OpenAI API path in a file that only talks to Azure OpenAI: OpenAI's change does not apply there. */
export function azureEndpointMessage(endpoint: string, e: BreakEvent): string {
  return `This file talks to Azure OpenAI, so ${endpoint} here goes to an Azure deployment. ${e.title.replace(/\.$/, "")} on ${formatDate(e.date)} applies to OpenAI's own API, not to Azure. Check Azure's retirement dates for this route.${trackerNote(e)}`;
}

/** Note for an OpenAI API route called through another provider's SDK (Groq, Together AI): OpenAI's change does not apply. */
export function otherSdkEndpointMessage(endpoint: string, e: BreakEvent, provider: string): string {
  return `This file uses the ${provider} SDK and no OpenAI client, so ${endpoint} here goes to ${provider}'s API. ${e.title.replace(/\.$/, "")} on ${formatDate(e.date)} applies to OpenAI's own API, not to ${provider}.${trackerNote(e)}`;
}

/** "a", "a or b", "a, b or c" */
export function orList(names: readonly string[]): string {
  const u = [...new Set(names)];
  if (u.length <= 1) return u[0] ?? "";
  return `${u.slice(0, -1).join(", ")} or ${u[u.length - 1]}`;
}

/**
 * What a replacement needs that the old model did not, so the manual step can say it. From OpenAI's deprecations
 * page (the text-to-speech replacement cannot run on /v1/audio/speech and needs the Realtime API) and the
 * gpt-transcribe and gpt-live-transcribe model pages (only gpt-transcribe runs on /v1/audio/transcriptions), read
 * 22 Dec 2026. OpenAI events only: other platforms have their own endpoints.
 */
export function replacementNote(e: BreakEvent, model: string): string | undefined {
  if (e.provider !== "openai") return undefined;
  const reps = e.replacements ?? [];
  if (reps.includes("gpt-transcribe") && reps.includes("gpt-live-transcribe")) {
    return "Only gpt-transcribe runs on /v1/audio/transcriptions. gpt-live-transcribe needs a realtime transcription session.";
  }
  const realtime = reps.find((r) => r.startsWith("gpt-realtime"));
  if (realtime && /(?:^|-)tts(?:-|$)/.test(model)) {
    return `${realtime} does not run on /v1/audio/speech. It needs the Realtime API.`;
  }
  return undefined;
}

/**
 * The versions an event's date applies to when the match is a plain model name and other versions of it retire
 * later (Azure). Undefined for a dated ID like gpt-4o-2024-05-13, which has one date of its own.
 */
export function plainVersions(e: BreakEvent, model: string): string[] | undefined {
  const vs = e.versions;
  if (!vs?.length || e.kind !== "model-retirement") return undefined;
  if (vs.some((v) => model.endsWith(`-${v}`))) return undefined;
  return vs;
}

function versionsPhrase(vs: readonly string[]): string {
  return vs.length === 1 ? `version ${vs[0]}` : `versions ${vs.slice(0, -1).join(", ")} and ${vs[vs.length - 1]}`;
}

/** How a manual step names the model: "gpt-4o", or "Azure version 2024-05-13 of gpt-4o" for a plain Azure name. */
export function stepSubject(e: BreakEvent, model: string): { text: string; many: boolean; later: string } {
  const vs = plainVersions(e, model);
  if (!vs) return { text: model, many: false, later: "" };
  return { text: `Azure ${versionsPhrase(vs)} of ${model}`, many: vs.length > 1, later: "; other versions retire later" };
}

/** A plain Azure model name whose versions retire on different dates: name the versions that retire first. */
export function azureVersionMessage(model: string, versions: string[], e: BreakEvent, daysLeft: number, replacement: string | undefined, pinned = false): string {
  const subject = `Azure ${versionsPhrase(versions)} of ${model}`;
  const verb = versions.length === 1 ? "retires" : "retire";
  const d = formatDate(e.date);
  const head =
    daysLeft < 0
      ? `${subject} retired on ${d} (${plural(-daysLeft, "day")} ago)`
      : daysLeft === 0
        ? `${subject} ${verb} today, ${d}`
        : `${subject} ${verb} on ${d} (${plural(daysLeft, "day")})`;
  const tail = replacement ? ` Replace with ${replacement}.` : " Check the vendor page for what to use instead.";
  return `${head}${pinned ? ". Your deployment files name this version" : "; other versions retire later"}.${trackerNote(e)}${tail}`;
}

export function azureMessage(model: string): string {
  return `This file uses Azure OpenAI. Azure has its own retirement dates for ${model}, so check the Azure page too.`;
}

/**
 * Info finding for files that use both OpenAI and Azure OpenAI when a line could be either. `other` is the event
 * from the non-Azure side, which is not always OpenAI's (a Vertex AI or Bedrock row), so it is named by provider.
 */
export function mixedAzureMessage(model: string, other: BreakEvent | undefined, azure: BreakEvent | undefined): string {
  const head = "This file uses both OpenAI and Azure OpenAI.";
  if (other && azure && other.date !== azure.date) {
    const vs = plainVersions(azure, model);
    const az = vs ? `Azure ${versionsPhrase(vs)}` : "Azure";
    const tracker = other.confidence === "tracker" || azure.confidence === "tracker" ? " Reported date, check vendor." : "";
    return `${head} ${providerName(other.provider)} shuts ${model} down on ${formatDate(other.date)} and ${az} on ${formatDate(azure.date)}. Check which one this line uses.${tracker}`;
  }
  return `${head} Azure has its own retirement dates for ${model}, so check which one this line uses.`;
}

/**
 * A model whose only date here is Azure's, on a line that may or may not go to Azure: the date applies only if it does.
 * `both` says the file calls OpenAI and Azure OpenAI; otherwise the file only shows an Azure sign near the line.
 * Azure serves other makers' models (Claude, DeepSeek, Grok) through Microsoft Foundry, so those name Foundry.
 */
export function azureMaybeMessage(model: string, e: BreakEvent, daysLeft: number, both = true, foundry = false): string {
  const vs = plainVersions(e, model);
  const who = vs ? `Azure ${versionsPhrase(vs)} of ${model}` : model;
  const d = formatDate(e.date);
  const when =
    daysLeft < 0 ? `Azure retired ${who} on ${d} (${plural(-daysLeft, "day")} ago)` : daysLeft === 0 ? `Azure retires ${who} today, ${d}` : `Azure retires ${who} on ${d} (${plural(daysLeft, "day")})`;
  const head = both ? "This file uses both OpenAI and Azure OpenAI." : "Breakdate cannot tell whether this line goes to Azure.";
  const via = foundry ? " Azure serves this model through Microsoft Foundry." : "";
  return `${head} If this line sends ${model} to Azure: ${when}.${via}${trackerNote(e)}`;
}

/**
 * A model only a cloud platform lists (Vertex AI, Bedrock), on a line with no sign of that platform. The date is the
 * platform's, so it is a note, never a break.
 */
export function platformNoteMessage(model: string, e: BreakEvent, daysLeft: number, platform: string): string {
  const head = whenText(e.date, daysLeft, `${model} already stopped working`, `${model} stops working`);
  return `On ${platform}, ${head}${trackerNote(e)} Nothing here shows ${platform}, so this applies only if this code calls ${model} on ${platform}.`;
}

/** Added to a finding whose date comes from the maker when a platform with no sign here retires the model earlier. */
export function platformEarlierNote(model: string, e: BreakEvent, platform: string): string {
  return `On ${platform}, ${model} stops earlier, on ${formatDate(e.date)}.${trackerNote(e)}`;
}

/** What a redirect event says: from its date, calls to the model are answered by another model instead of failing. */
export interface Redirect {
  to: string;
  /** the vendor says redirected calls are billed at the new model's rates */
  billedAsTarget: boolean;
  /** the vendor says new projects cannot call the old model at all */
  newProjectsFail: boolean;
}

/**
 * The redirect an event marks, read defensively from an optional `redirect` field ({ to?, billedAsTarget?,
 * newProjectsFail? }): a model-retirement event whose calls go to another model on the date. Undefined otherwise.
 */
export function redirectOf(e: BreakEvent): Redirect | undefined {
  if (e.kind !== "model-retirement") return undefined;
  const raw: unknown = (e as { redirect?: unknown }).redirect;
  if (raw === undefined || raw === null || raw === false) return undefined;
  const r = typeof raw === "object" ? (raw as Record<string, unknown>) : {};
  const to = typeof r.to === "string" && r.to ? r.to : e.replacements?.[0];
  if (!to) return undefined;
  return { to, billedAsTarget: r.billedAsTarget === true, newProjectsFail: r.newProjectsFail === true };
}

/** Finding message for a model on a redirect event. */
export function redirectMessage(model: string, e: BreakEvent, daysLeft: number, r: Redirect): string {
  const d = formatDate(e.date);
  const when = daysLeft < 0 ? `Since ${d} (${plural(-daysLeft, "day")} ago)` : daysLeft === 0 ? `From today, ${d}` : `From ${d} (${plural(daysLeft, "day")})`;
  const billed = r.billedAsTarget ? ` and billed at ${r.to} rates` : "";
  const fails = r.newProjectsFail ? ` New projects cannot call ${model}.` : "";
  return `${when}, calls to ${model} are answered by ${r.to}${billed}.${fails}${trackerNote(e)} Change the model string to ${r.to}.`;
}

const PRICE_UP = /\b(?:doubles?|rises?|increases?|starts? costing|costs? more|higher)\b/i;

/** Finding message for a model a call uses when a price change or a free-tier cut names it. */
export function priceMessage(model: string, e: BreakEvent, daysLeft: number): string {
  const d = formatDate(e.date);
  const title = e.title.replace(/\.$/, "");
  const ago = daysLeft < 0 ? ` (${plural(-daysLeft, "day")} ago)` : daysLeft === 0 ? " (today)" : ` (${plural(daysLeft, "day")})`;
  if (e.kind === "free-tier-cut") return `The free tier for ${model} ${daysLeft < 0 ? "was" : "is"} cut on ${d}${ago}: ${title}.${trackerNote(e)}`;
  if (PRICE_UP.test(e.title)) return `${model} costs more ${daysLeft < 0 ? "since" : "from"} ${d}${ago}: ${title}.${trackerNote(e)}`;
  return `${model} ${daysLeft < 0 ? "changed price" : "changes price"} on ${d}${ago}: ${title}.${trackerNote(e)}`;
}

/** Note for a price change on a line that names the model without calling it (a type, a table, a list, text). */
export function priceInfoMessage(model: string, e: BreakEvent, daysLeft: number, where: string): string {
  const d = formatDate(e.date);
  return `${model} is ${where} here, not set as the model a call uses, so this line does not change what you pay. ${e.title.replace(/\.$/, "")} on ${d}.${trackerNote(e)}`;
}

/** Message for a model set for a local model server (Ollama, LM Studio): it runs on the machine, not on the vendor's API. */
export function localRuntimeMessage(model: string, e: BreakEvent, daysLeft: number): string {
  const d = formatDate(e.date);
  const when = daysLeft < 0 ? `stopped serving it on ${d}` : `stops serving it on ${d}`;
  return `${model} runs on a local model server here (Ollama, LM Studio or llama.cpp), not on the vendor's API. The vendor ${when}, which does not stop a model you run yourself, so this line keeps working.${trackerNote(e)}`;
}

/**
 * Message for a model line in a file whose OpenAI clients all talk to a custom endpoint (a base URL from a variable
 * that is not OpenAI's own, or a local server). The date applies only if that endpoint is OpenAI's.
 */
export function customEndpointMessage(model: string, e: BreakEvent, daysLeft: number, where: string): string {
  const d = formatDate(e.date);
  const when = daysLeft < 0 ? `It stopped working on ${d} (${plural(-daysLeft, "day")} ago)` : daysLeft === 0 ? `It stops working today, ${d}` : `It stops working on ${d} (${plural(daysLeft, "day")})`;
  return `${model} goes to a custom endpoint here (${where}), not to api.openai.com as far as Breakdate can see. ${when} only if this endpoint is api.openai.com.${trackerNote(e)}`;
}

/**
 * Message for a line that uses a service, host or platform feature that an event changes (from the event's endpoints
 * or detect rules). With `presence`, the file being in the project is the sign ("This project has railway.json.").
 */
export function serviceMessage(what: string, e: BreakEvent, daysLeft: number, presence = false): string {
  const d = formatDate(e.date);
  const title = e.title.replace(/\.$/, "");
  const lead = presence ? `This project has ${what}` : `This line uses ${what}`;
  if (daysLeft < 0) return `${lead}. ${title}: that took effect on ${d} (${plural(-daysLeft, "day")} ago).${trackerNote(e)}`;
  if (daysLeft === 0) return `${lead}. ${title} today, ${d}.${trackerNote(e)}`;
  return `${lead}. ${title} on ${d} (${plural(daysLeft, "day")}).${trackerNote(e)}`;
}

export function riskMessage(rule: RiskRule, param: string, target: string, fixable: boolean, aiSdk = false): string {
  const fix = fixable ? ` Breakdate sets reasoning effort to "none" here.` : "";
  switch (rule) {
    case RULE.chatTools:
      if (aiSdk) {
        return (
          `${target} supports ${param} in Chat Completions only with reasoning effort "none". Any other effort is rejected.` +
          ` Set providerOptions: { openai: { reasoningEffort: "none" } } or use openai.responses(...) for this call.`
        );
      }
      return (
        `${target} supports ${param} in Chat Completions only with reasoning_effort "none". Any other effort is rejected.` +
        (fixable ? fix : ` Set reasoning_effort to "none" or move this call to the Responses API.`)
      );
    case RULE.promptCache:
      return (
        `For ${target}, OpenAI says to replace ${param} with prompt_cache_options and ttl "30m".` +
        (fixable ? " Breakdate replaces it." : " Replace it by hand.")
      );
    case RULE.logprobs:
      return (
        `${param} is rejected by ${target} when reasoning effort is not "none".` +
        (fixable ? fix : ` Set reasoning effort to "none" or remove ${param}.`)
      );
    default:
      return (
        `${param} is rejected by ${target} when reasoning effort is not "none".` +
        (fixable ? fix : ` Set reasoning effort to "none" or remove ${param}.`)
      );
  }
}
