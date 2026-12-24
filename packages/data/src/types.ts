// Contract shared by every Breakdate package. Every package builds on it, so change it with care.

export type EventKind =
  | "model-retirement"   // a model ID stops answering
  | "endpoint-retirement" // an API endpoint or feature stops
  | "service-shutdown"   // a whole product or service closes
  | "price-change"       // prices go up or down on a date
  | "free-tier-cut";     // a free plan shrinks or ends

export type Confidence = "official" | "tracker";

export interface Source {
  url: string;
  title: string;
  /** ISO date the page was read, e.g. "2026-12-22" */
  checkedOn: string;
}

export interface DetectRule {
  files?: string;
  pattern?: string;
  /**
   * With `files` and no `pattern`: JavaScript regex source (flags "m") the file's text must match. For file names that
   * other tools use too: a railway.json that lists SDK method names is not a Railway config.
   */
  contains?: string;
  label?: string;
  /**
   * "changes" when what the rule finds may keep working because the event hits only some of its users (Reddit cuts
   * apps that have not registered). Findings then say "check", not "breaks". Leave out for a break.
   */
  severity?: "changes";
}

export interface BreakEvent {
  /** Stable slug, e.g. "openai-2027-01-14-gpt-4o" */
  id: string;
  kind: EventKind;
  /** "openai" | "anthropic" | "google" | "mistral" | "aws-bedrock" | "azure-openai" | other lowercase slug */
  provider: string;
  /** Plain English, short: "OpenAI shuts down gpt-4o" */
  title: string;
  /** ISO date (YYYY-MM-DD) of the first day it no longer works */
  date: string;
  /** ISO date the vendor announced it, if known */
  noticeDate?: string;
  /** Exact model IDs affected, including dated snapshots. Model events only. */
  models?: string[];
  /**
   * Platform versions this event's date applies to, when the event holds a plain model name and other versions of
   * that name retire later. Azure lists a model and its versions in separate columns, and code names a deployment,
   * usually the plain name, so the plain name sits with the versions that retire first. Example: ["2024-05-13"].
   */
  versions?: string[];
  /** Official recommended replacement IDs (first one is the default for fixes) */
  replacements?: string[];
  /** True if fine-tunes of these models die on the same date */
  fineTunesAffected?: boolean;
  /**
   * From the date, calls to these models are answered by another model instead of failing. Model-retirement events
   * only, and only when the vendor's own page says the calls are rerouted. `to`: the model that answers (left out,
   * core uses the first replacement). `billedAsTarget`: the vendor says rerouted calls are billed at the new model's
   * rates. `newProjectsFail`: the vendor says new projects cannot call the old model at all. Core reports a redirect
   * as a change to make, and as a break only when `newProjectsFail` is true.
   */
  redirect?: { to?: string; billedAsTarget?: boolean; newProjectsFail?: boolean };
  /**
   * Endpoint paths ("/v1/audio/translations") or hosts with an optional path ("api.val.town",
   * "www.googleapis.com/customsearch/v1"); matched for every event kind. An http(s):// prefix is stripped by core.
   */
  endpoints?: string[];
  /**
   * Extra signs in a codebase for services and platform changes that no model ID or endpoint shows.
   * `files`: an ignore-style glob such as "railway.json" or ".github/workflows/*.yml". `pattern`: JavaScript regex
   * source, case-sensitive, compiled with flags "gm". With only `files`, the file being there is the sign.
   * `label`: what the finding names, e.g. "the ubuntu-22.04 runner". Each rule needs `files` or `pattern`.
   */
  detect?: DetectRule[];
  confidence: Confidence;
  sources: Source[];
  /** IDs of migration rule sets in packages/core that apply, e.g. "openai-to-gpt-6-luna" */
  migrationRules?: string[];
  /** One or two plain sentences: who is affected, what to do */
  summary: string;
  /** Optional where-to-move hints for the switch list */
  alternatives?: { name: string; url: string; note?: string }[];
}
