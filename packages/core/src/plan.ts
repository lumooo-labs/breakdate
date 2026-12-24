// Decides, for one model match, which edits are safe and which steps stay manual.
// Edits follow OpenAI's gpt-6-luna migration quickstart. Anything uncertain is a manual step.
import type { BreakEvent, Severity } from "./contract.js";
import {
  type Call,
  type CodeFile,
  type EnvSource,
  type Entry,
  INFO_SPECIALS,
  type Risk,
  type Role,
  type Special,
  backingOf,
  lineEndOf,
  lineStartOf,
} from "./code.js";
import type { ConfigCtx } from "./config.js";
import { daysBetween, formatDate } from "./dates.js";
import { type Bracket, type StrTok, lex } from "./lex.js";
import {
  AZURE_RETIREMENTS_URL,
  DEPRECATIONS_URL,
  LUNA_DOCS_URL,
  LUNA_EFFORTS,
  LUNA_MODEL,
  NON_REASONING_SOURCE,
  OVERRIDE_RULES,
  PROMPT_CACHE_URL,
  RISKY_PARAMS,
  RULE,
  type RiskRule,
  STEP,
  hasLunaRule,
  orList,
  redirectMessage,
  redirectOf,
  replacementNote,
  stepSubject,
  tokenizerMessage,
} from "./rules.js";

const TIKTOKEN_URL = "https://github.com/openai/tiktoken/blob/main/tiktoken/model.py";

export interface Target {
  /** model the literal is changed to */
  model: string;
  /** true when the target is gpt-6-luna, so reasoning effort "none" may be added */
  luna: boolean;
  /** set when the user chose the replacement */
  override?: string;
  /** set when the user chose a replacement Breakdate does not know for this event */
  invalid?: string[];
}

/** How code is written in messages. "aisdk": a Vercel AI SDK call, which sets effort in providerOptions.openai. */
export type Syntax = "python" | "js" | "config" | "aisdk";

export interface PlanCtx {
  /** offsets of the model ID in the analysed text */
  start: number;
  end: number;
  matchText: string;
  model: string;
  fineTuneId?: string;
  /** text right after a fine-tune ID, to spot IDs built at run time */
  afterFineTune?: string;
  event: BreakEvent;
  target: Target;
  /** the line may talk to Azure: never edit, the value is a deployment name */
  azure: boolean;
  /** the line talks to Azure (not merely unclear): any manual step is the Azure one */
  azureSure?: boolean;
  today: string;
  /** FixOptions.swapModelOnly: also change IDs where Breakdate cannot set reasoning effort at the call */
  swapOnly: boolean;
  syntax: Syntax;
  /** notebooks: inserted arguments stay on the model's line */
  inline?: boolean;
}

export interface PlanEdit {
  start: number;
  end: number;
  newText: string;
  ruleId: string;
}

export interface PlanStep {
  pos: number;
  message: string;
  docsUrl?: string;
  ruleId: string;
}

export interface PlanRisk {
  rule: RiskRule;
  param: string;
  pos: number;
  fixable: boolean;
}

/** SDK features the edits rely on, checked against the project's openai version in planFixes. */
export type Need = "py-effort" | "py-cache" | "node-none" | "node-cache";

export interface Plan {
  fixable: boolean;
  edits: PlanEdit[];
  manual: PlanStep[];
  risks: PlanRisk[];
  /** replaces the finding's severity (tokenizer lookups, name checks and links do not break) */
  severity?: Severity;
  /** replaces the finding's message */
  message?: string;
  needs?: Need[];
  /** for info plans of lines that keep working: why the line keeps working */
  why?: Special;
  /** a Vercel AI SDK call: messages name providerOptions.openai.reasoningEffort, never reasoning_effort */
  aiSdk?: boolean;
}

function plan(fixable: boolean, edits: PlanEdit[] = [], manual: PlanStep[] = [], risks: PlanRisk[] = []): Plan {
  return { fixable, edits, manual, risks };
}

function step(pos: number, ruleId: string, message: string, docsUrl?: string): PlanStep {
  return docsUrl ? { pos, ruleId, message, docsUrl } : { pos, ruleId, message };
}

function list(names: string[]): string {
  const u = [...new Set(names)];
  if (u.length <= 1) return u[0] ?? "";
  return `${u.slice(0, -1).join(", ")} and ${u[u.length - 1]}`;
}

function eventDocs(e: BreakEvent): string | undefined {
  return e.sources[0]?.url;
}

function swapEdit(p: PlanCtx): PlanEdit {
  return { start: p.start, end: p.end, newText: p.target.model, ruleId: STEP.replaceModel };
}

function isPcr(name: string): boolean {
  return RISKY_PARAMS[name] === RULE.promptCache || /prompt_?cache_?retention/i.test(name);
}

// ---------------------------------------------------------------- messages

/** The AI SDK way to set reasoning effort, for both Chat Completions and Responses models. */
export const AI_SDK_EFFORT_NONE = `providerOptions: { openai: { reasoningEffort: "none" } }`;

function effortHow(s: Syntax): string {
  if (s === "aisdk") return `${AI_SDK_EFFORT_NONE} in the call's options`;
  if (s === "python") return `reasoning_effort="none" in Chat Completions, reasoning={"effort": "none"} in Responses`;
  if (s === "js") return `reasoning_effort: "none" in Chat Completions, reasoning: { effort: "none" } in Responses`;
  return "reasoning_effort in Chat Completions, reasoning.effort in Responses";
}

function keepDefault(t: string, s?: Syntax): string {
  if (s === "aisdk") {
    return `Or keep ${t}'s default effort "medium": then remove temperature, top_p, top_logprobs and logprobs, and send tool calls through the Responses API (openai.responses(...), or openai(...) since AI SDK 5).`;
  }
  return `Or keep ${t}'s default effort "medium": then remove temperature, top_p, top_logprobs and logprobs, and move tool calls to the Responses API.`;
}

/** The parameter name for reasoning effort in this syntax, for warnings about older models. */
function effortParam(p: PlanCtx): string {
  return p.syntax === "aisdk" ? "providerOptions.openai.reasoningEffort" : "reasoning_effort";
}

/** What to do where the model is called, for a model that never took a reasoning effort. */
function effortAdvice(p: PlanCtx): string {
  const t = p.target.model;
  if (!p.target.luna) return `Check which parameters ${t} accepts before you ship.`;
  if (!NON_REASONING_SOURCE.test(p.model)) return `Set the same reasoning effort on ${t} that you use today.`;
  return `Set reasoning effort to "none" where the model is called.`;
}

function keepEffortStep(p: PlanCtx, pos = p.start): PlanStep {
  return step(
    pos,
    STEP.checkEffort,
    `${p.model} is a reasoning model. Set the same reasoning effort on ${p.target.model} that you use today. ` +
      `${p.target.model} defaults to "medium" and accepts none, low, medium, high, xhigh and max.`,
    LUNA_DOCS_URL,
  );
}

function setEffortStep(p: PlanCtx): PlanStep {
  if (!p.target.luna) return overrideStep(p);
  if (!NON_REASONING_SOURCE.test(p.model)) return keepEffortStep(p);
  return step(
    p.start,
    STEP.setEffortNone,
    `Set reasoning effort to "none" where this model is called: ${effortHow(p.syntax)}. ${keepDefault(p.target.model, p.syntax)}`,
    LUNA_DOCS_URL,
  );
}

function overrideStep(p: PlanCtx, pos = p.start): PlanStep {
  const m = p.target.model;
  return step(
    pos,
    STEP.checkOverride,
    `You chose ${m}, so Breakdate did not add reasoning effort. Check which parameters ${m} accepts (temperature, top_p, logprobs, tools, prompt_cache_retention) before you ship.`,
    LUNA_DOCS_URL,
  );
}

/** Default for a model value whose call Breakdate cannot see: no edit, say what to do. */
function needsEffortStep(p: PlanCtx): PlanStep {
  const t = p.target.model;
  const how = p.target.luna && NON_REASONING_SOURCE.test(p.model) ? ` (${effortHow(p.syntax)})` : "";
  return step(
    p.start,
    STEP.blocked,
    `Not changed: Breakdate cannot see the call that uses this value, so it cannot set reasoning effort there. ` +
      `Change it to ${t}. ${effortAdvice(p).replace(/\.$/, "")}${how}.`,
    LUNA_DOCS_URL,
  );
}

// ---------------------------------------------------------------- values from the environment

function envVar(env: EnvSource): string {
  return env.name ?? "that variable";
}

function envFrom(env: EnvSource): string {
  return env.name ? `the ${env.name} environment variable` : "an environment variable";
}

/** Older models may reject what the fix adds at the call (reasoning effort for gpt-4o and gpt-4.1). */
function addsEffort(p: PlanCtx): boolean {
  return p.target.luna && NON_REASONING_SOURCE.test(p.model);
}

/** What to do at the call when the model comes from the environment. */
function envEffort(p: PlanCtx): string {
  const t = p.target.model;
  if (!p.target.luna) return `check which parameters ${t} accepts where the model is called`;
  if (!addsEffort(p)) return `set the same reasoning effort on ${t} at the call that you use today`;
  return `set reasoning effort to "none" at the call (${effortHow(p.syntax)})`;
}

/**
 * Default for a model value the environment can override: no edit. Breakdate cannot see the environment value, and
 * if it still names an older model after the default and the call change, that model gets reasoning effort.
 */
function envStep(p: PlanCtx, env: EnvSource, name?: string): PlanStep {
  const t = p.target.model;
  const v = envVar(env);
  return step(
    p.start,
    STEP.envValue,
    `Not changed: ${name ?? "this model"} comes from ${envFrom(env)} when it is set, and Breakdate cannot see that value. ` +
      `In one change, set ${v} to ${t} wherever it is set (.env files, CI, hosting), change this default to ${t}, and ${envEffort(p)}.` +
      (addsEffort(p) ? ` If ${v} still names an older model, that model may reject ${effortParam(p)}.` : ""),
    LUNA_DOCS_URL,
  );
}

/** With swapModelOnly the default is changed: say the environment value must change with it. */
function envWarnStep(p: PlanCtx, env: EnvSource, name?: string): PlanStep {
  const t = p.target.model;
  return step(
    p.start,
    STEP.envValue,
    `${name ?? "This model"} can also come from ${envFrom(env)}. Set ${envVar(env)} to ${t} wherever it is set (.env files, CI, hosting) in the same change` +
      (addsEffort(p) ? `, because older models may reject ${effortParam(p)}.` : "."),
    LUNA_DOCS_URL,
  );
}

/** The literal is a fallback for another value in the code (a parameter, a config value). */
function fallbackStep(p: PlanCtx, name?: string): PlanStep {
  const t = p.target.model;
  return step(
    p.start,
    STEP.checkUse,
    `${name ?? "This call"} uses this default only when another value is not set. If that value can name another model, change it to ${t} too` +
      (addsEffort(p) ? `, because older models may reject ${effortParam(p)}.` : "."),
    LUNA_DOCS_URL,
  );
}

/**
 * Apply what backs the literal to a plan for its call. Environment: no edit unless swapModelOnly, and then a warning.
 * Other fallback: keep the fix and add a note.
 */
function withBacking(p: PlanCtx, pl: Plan, b: { env?: EnvSource; fallback?: boolean }, name?: string): Plan {
  if (b.env) {
    if (pl.fixable && p.swapOnly) return { ...pl, manual: [...pl.manual, envWarnStep(p, b.env, name)] };
    return plan(false, [], [envStep(p, b.env, name), ...(pl.fixable ? [] : pl.manual)], pl.risks.map((r) => ({ ...r, fixable: false })));
  }
  if (b.fallback && pl.fixable && pl.edits.length) return { ...pl, manual: [...pl.manual, fallbackStep(p, name)] };
  return pl;
}

/**
 * A JS template that only wraps an env read and its default: `${process.env.X ?? "gpt-4o"}`. Never edited (the literal
 * sits inside the template), but it gets the env step rather than the step for names joined with other text.
 */
function templateEnv(cf: CodeFile, p: PlanCtx): EnvSource | undefined {
  const str = cf.L.stringAt(p.start);
  if (!str || str.q !== "`" || !cf.text.startsWith("${", str.cs) || cf.text[str.ce - 1] !== "}") return undefined;
  const q = cf.text[p.start - 1];
  if ((q !== '"' && q !== "'") || cf.text[p.end] !== q) return undefined;
  const prev = cf.text.slice(str.cs + 2, p.start - 1);
  if (prev.includes("}") || !/^\s*$/.test(cf.text.slice(p.end + 1, str.ce - 1))) return undefined;
  return backingOf(prev).env;
}

function envOnlyPlan(p: PlanCtx, env: EnvSource): Plan {
  return plan(false, [], [envStep(p, env)]);
}

/** A swap that leaves reasoning effort to someone else: only with FixOptions.swapModelOnly. */
function swapOnlyPlan(p: PlanCtx, extra: PlanStep[] = [], risks: PlanRisk[] = [], env?: EnvSource, name?: string): Plan {
  if (p.swapOnly) return plan(true, [swapEdit(p)], [setEffortStep(p), ...extra, ...(env ? [envWarnStep(p, env, name)] : [])], risks);
  return plan(false, [], [env ? envStep(p, env, name) : needsEffortStep(p), ...extra], risks);
}

type Where = "call" | "section" | "file" | "variable";

function blockedParamsStep(p: PlanCtx, params: string[], where: Where, envNames = false): PlanStep {
  const t = p.target.model;
  const ps = list(params);
  const inCall = where === "call" ? "in this call" : "where the model is called";
  if (envNames) {
    return step(
      p.start,
      STEP.blocked,
      `Not changed: this file sets ${ps}. If that sets the model's temperature, top_p, logprobs or tools, ${t} rejects it unless reasoning effort is "none". ` +
        `Set reasoning effort to "none" where the model is called, or remove it, then change the model to ${t}.`,
      LUNA_DOCS_URL,
    );
  }
  return step(
    p.start,
    STEP.blocked,
    `Not changed: this ${where} sets ${ps}. ${t} rejects ${ps} unless reasoning effort is "none". ` +
      `Set reasoning effort to "none" ${inCall}, or remove ${ps}, then change the model to ${t}.`,
    LUNA_DOCS_URL,
  );
}

function pcrStep(p: PlanCtx, pos: number, where: Where, param = "prompt_cache_retention"): PlanStep {
  return step(
    pos,
    STEP.promptCacheReview,
    `This ${where} sets ${param}. For ${p.target.model}, replace it with prompt_cache_options and ttl "30m", then check cache boundaries and cache-write billing.`,
    PROMPT_CACHE_URL,
  );
}

function pcrReviewStep(p: PlanCtx, pos: number, inMemory: boolean): PlanStep {
  return step(
    pos,
    STEP.promptCacheReview,
    `Breakdate replaced prompt_cache_retention with prompt_cache_options and ttl "30m". Check cache boundaries and cache-write billing for ${p.target.model}.` +
      (inMemory ? ` You had "in_memory", which limits how long cached data is kept. Check that ttl "30m" fits your data controls.` : ""),
    PROMPT_CACHE_URL,
  );
}

/** Fine-tunes, non-luna events and unknown overrides never get edits. Returns null when the luna rules apply. */
export function preamble(p: PlanCtx): Plan | null {
  const e = p.event;
  const days = daysBetween(p.today, e.date);
  const when = formatDate(e.date);
  const rep = e.replacements?.[0];
  // A redirect: calls keep getting answers, from another model at its rates. A change to make, not a break, unless
  // the vendor says some callers (new projects) cannot call the old model at all.
  const redirect = p.fineTuneId ? undefined : redirectOf(e);
  if (redirect) {
    const msg = redirectMessage(p.model, e, days, redirect);
    const out = plan(false, [], [
      step(
        p.start,
        STEP.replaceModel,
        `${msg} This is not a simple rename, so Breakdate does not change it. Check the vendor's migration notes before you switch.`,
        eventDocs(e),
      ),
    ]);
    out.message = msg;
    if (!redirect.newProjectsFail) out.severity = "changes";
    return out;
  }
  if (p.fineTuneId) {
    const runtime = /:$/.test(p.fineTuneId) || /^\s*(?:\$\{|\{|["'`]?\s*\+|%)/.test(p.afterFineTune ?? "");
    const id = runtime ? "<your fine-tune ID>" : p.fineTuneId;
    const msg =
      days >= 0
        ? `Save this fine-tune's answers before ${when}: npx breakdate rescue --model ${id} --prompts prompts.jsonl --out saved.jsonl.` +
          (runtime ? " This ID is built when the code runs, so pass the full ID." : "") +
          (rep === LUNA_MODEL ? ` ${LUNA_MODEL} cannot be fine-tuned.` : "")
        : `This fine-tune already stopped working on ${when}, when ${p.model} shut down.` + (rep ? ` Move to ${rep}.` : "");
    return plan(false, [], [step(p.start, STEP.fineTune, msg, eventDocs(e))]);
  }
  if (e.kind !== "model-retirement" && e.kind !== "service-shutdown" && e.kind !== "endpoint-retirement") return plan(false);
  if (!hasLunaRule(e)) {
    const who = stepSubject(e, p.model);
    const verb = days >= 0 ? (who.many ? "stop working on" : "stops working on") : "already stopped working on";
    const note = replacementNote(e, p.model);
    const head = `${who.text} ${verb} ${when}${who.later}.`;
    // On Azure the model value is a deployment name: the fix is a new deployment, never a new name in the code.
    if (e.provider === "azure-openai") {
      const listed = rep ? ` Azure lists ${orList(e.replacements ?? [])} as the replacement.` : "";
      return plan(false, [], [
        step(
          p.start,
          STEP.azure,
          `Not changed: on Azure the model value is a deployment name. ${head}${listed} Deploy a replacement that Azure lists for your region, then point this code at the new deployment.`,
          eventDocs(e) ?? AZURE_RETIREMENTS_URL,
        ),
      ]);
    }
    const msg = rep
      ? `${head} Move to ${orList(e.replacements ?? [])}.${note ? ` ${note}` : ""} This is not a simple rename, so Breakdate does not change it. Follow the vendor's migration notes.`
      : `${head} Pick a new model from the vendor's page.`;
    return plan(false, [], [step(p.start, STEP.replaceModel, msg, eventDocs(e))]);
  }
  if (p.target.invalid) {
    return plan(false, [], [
      step(
        p.start,
        STEP.checkOverride,
        `Not changed: ${p.target.model} is not a replacement Breakdate knows for ${p.model}. Use one of: ${list(p.target.invalid)}.`,
        LUNA_DOCS_URL,
      ),
    ]);
  }
  return null;
}

export type CheckUseKind = "default" | "composed" | "long";

export function checkUsePlan(p: PlanCtx, kind: CheckUseKind = "default"): Plan {
  const t = p.target.model;
  const advice = effortAdvice(p);
  const msg =
    kind === "composed"
      ? `Not changed: the model name here is joined with other text, so changing ${p.matchText} could build a name that does not exist. Change it to ${t} by hand. ${advice}`
      : kind === "long"
        ? `Not changed: this line is very long, so Breakdate does not edit it. Change ${p.matchText} to ${t} by hand. ${advice}`
        : `Not changed: ${p.matchText} appears here, but not as a model setting Breakdate can change safely. If it picks the model, change it to ${t} by hand. ${advice}`;
  return plan(false, [], [step(p.start, STEP.checkUse, msg, kind === "default" ? eventDocs(p.event) : LUNA_DOCS_URL)]);
}

export function azurePlan(p: PlanCtx, risks: Risk[]): Plan {
  return plan(
    false,
    [],
    [
      step(
        p.start,
        STEP.azure,
        `Not changed: on Azure the model value is a deployment name. Pick a replacement that Azure lists for your region, deploy it, and point this code at the new deployment.`,
        AZURE_RETIREMENTS_URL,
      ),
    ],
    risks.map((r) => ({ ...r, fixable: false })),
  );
}

function hostPlan(p: PlanCtx, host: string): Plan {
  return plan(false, [], [
    step(
      p.start,
      STEP.otherHost,
      `Not changed: this client talks to ${host}, not api.openai.com. That host has its own model list and dates. Check them before you change this model.`,
      eventDocs(p.event),
    ),
  ]);
}

function tokenizerVarPlan(p: PlanCtx, name: string): Plan {
  return plan(false, [], [
    step(
      p.start,
      STEP.tokenizer,
      `Not changed: ${name} also picks a tokenizer here, and tiktoken cannot map ${p.target.model} yet, so encoding_for_model would raise an error. ` +
        `Choose the encoding with tiktoken.get_encoding first, then change the model to ${p.target.model}.`,
      TIKTOKEN_URL,
    ),
  ]);
}

function fineTuneBasePlan(p: PlanCtx, name: string): Plan {
  return plan(false, [], [
    step(
      p.start,
      STEP.fineTune,
      `Not changed: ${name} is also used to build a fine-tune ID (ft:...). Changing it would point at a fine-tune that does not exist. ` +
        `Save the fine-tune's answers before ${formatDate(p.event.date)} with npx breakdate rescue, then move to ${p.target.model}.`,
      eventDocs(p.event),
    ),
  ]);
}

/** Where a model sits, for lines that keep working: "listed in a type", "a key in a table". */
export const SPECIAL_WHERE: Readonly<Partial<Record<Special, string>>> = {
  tokenizer: "only used to pick a tokenizer",
  "name-check": "used to check model names",
  link: "in a link",
  prose: "in text (a message, help text or a description)",
  table: "a key in a table of numbers, flags or dates",
  "type-list": "only listed in a type",
  response: "in a saved API response",
  catalog: "listed in a model list or catalog",
  label: "display text (a label or title)",
  recording: "in a recorded HTTP exchange or trace",
  history: "in a database migration that has already run",
  datafile: "in a data file (results, prices or logs)",
  image: "in an image file (an SVG chart or drawing)",
  patch: "in a patch file, which changes other code",
  example: "in an example (API docs, a sample request or a sample payload)",
  generated: "in a generated file (build output or a cache)",
  lookup: "in code that works out prices or counts tokens",
  telemetry: "a property of an analytics or telemetry event",
  "type-check": "in a type check, not a request",
  mock: "in a call with mock_response, which answers itself",
  deployed: "next to the Azure deployment name, which is what the request sends",
};

/** A fine-tune ID on a line that keeps working: the line is info, and the message still says when the fine-tune dies. */
function fineTuneInfo(p: PlanCtx, why: Special): Plan {
  const days = daysBetween(p.today, p.event.date);
  const when = formatDate(p.event.date);
  const dies = days >= 0 ? `The fine-tune itself stops working on ${when}, when ${p.model} shuts down.` : `The fine-tune itself stopped working on ${when}.`;
  return {
    ...plan(false),
    severity: "info",
    message: `The fine-tune ${p.fineTuneId} is ${SPECIAL_WHERE[why] ?? "named"} here, not set as the model a call uses, so this line keeps working. ${dies}`,
  };
}

export function specialPlan(p: PlanCtx, why: Special, label?: string): Plan {
  const out = p.fineTuneId && INFO_SPECIALS.has(why) ? fineTuneInfo(p, why) : specialPlanOf(p, why, label);
  if (out.severity === "info") out.why = why;
  return out;
}

function specialPlanOf(p: PlanCtx, why: Special, label?: string): Plan {
  const t = p.target.model;
  // For lines that keep working, name the event's own replacement, not gpt-6-luna, when the luna rules do not apply.
  const next = hasLunaRule(p.event) ? t : (p.event.replacements?.[0] ?? "the new model");
  switch (why) {
    case "fine-tuning":
      return plan(false, [], [
        step(
          p.start,
          STEP.unsupportedEndpoint,
          `Not changed: this uses the fine-tuning API. OpenAI closed self-serve fine-tuning on 15 Dec 2026, and ${t} cannot be fine-tuned. Remove or replace this code.`,
          DEPRECATIONS_URL,
        ),
      ]);
    case "assistants":
      return plan(false, [], [
        step(
          p.start,
          STEP.unsupportedEndpoint,
          `Not changed: this uses the Assistants API, which OpenAI shut down on 26 Aug 2026. ${t} does not support it. Move this code to the Responses API.`,
          DEPRECATIONS_URL,
        ),
      ]);
    case "endpoint":
      return plan(false, [], [
        step(
          p.start,
          STEP.unsupportedEndpoint,
          `Not changed: this calls ${label ?? "an endpoint"}, which ${t} does not support. Pick a model made for it.`,
          eventDocs(p.event),
        ),
      ]);
    case "tokenizer":
      return { ...plan(false), severity: "info", message: tokenizerMessage(p.model) };
    case "assert":
      return plan(false, [], [
        step(
          p.start,
          STEP.testData,
          `Not changed: this test checks the old model. When you change the app, update this check to expect ${t} and any reasoning effort the app now sends.`,
        ),
      ]);
    case "grader":
      return plan(false, [], [
        step(
          p.start,
          STEP.grader,
          `Not changed: ${p.model} is an eval grader here. If you replace it, check how often the new grader agrees with human labels.`,
          DEPRECATIONS_URL,
        ),
      ]);
    case "data":
      return plan(false, [], [
        step(
          p.start,
          STEP.checkUse,
          `Not changed: ${p.matchText} is stored here as data (a price, result or label), not as a model setting. Update it by hand if it should say ${t}.`,
          eventDocs(p.event),
        ),
      ]);
    case "name-check":
      return {
        ...plan(false),
        severity: "info",
        message: `${p.model} is used here to check model names, not to call a model. Check the check still matches after you move to ${next}.`,
      };
    case "link":
      return { ...plan(false), severity: "info", message: `${p.model} appears in a link or a path here, not in a call to a model.` };
    case "prose":
      return {
        ...plan(false),
        severity: "info",
        message: `${p.model} appears in text here (a message, help text or a description), not in a model setting, so this line keeps working.`,
      };
    case "table":
      return {
        ...plan(false),
        severity: "info",
        message: `${p.model} is a key in a table of numbers, flags or dates here (prices, limits, features or dates), not a model setting, so this line keeps working. Add an entry for ${next} if your code looks models up in it.`,
      };
    case "response":
      return {
        ...plan(false),
        severity: "info",
        message: `${p.model} is in a saved API response here (the model that answered), not in a request, so this line keeps working.`,
      };
    case "catalog": {
      const add = hasLunaRule(p.event) || p.event.replacements?.[0] ? ` Add ${next} if your code picks models from this list.` : "";
      return {
        ...plan(false),
        severity: "info",
        message: `${p.model} is listed in a model list or catalog here (known names, aliases or metadata), not set as the model a call uses, so this line keeps working.${add}`,
      };
    }
    case "label":
      return { ...plan(false), severity: "info", message: `${p.model} is display text here (a label or title), not a model setting, so this line keeps working.` };
    case "recording":
      return {
        ...plan(false),
        severity: "info",
        message: `${p.model} is in a recorded HTTP exchange or trace here. It is never sent again, so this line keeps working. Record it again after you change the model.`,
      };
    case "history":
      return {
        ...plan(false),
        severity: "info",
        message: `${p.model} is in a database migration that has already run, so this line is history. Check the newest migration or the database for the current default.`,
      };
    case "datafile":
      return {
        ...plan(false),
        severity: "info",
        message: `${p.model} is in a data file here (results, prices or logs), not in a model setting, so this line keeps working.`,
      };
    case "type-list": {
      const add = hasLunaRule(p.event) || p.event.replacements?.[0] ? ` If you do, add ${next}.` : "";
      return {
        ...plan(false),
        severity: "info",
        message: `Type list of accepted model names, not a call. ${p.model} is only listed in a type here, so this line keeps working. No change needed unless you maintain this list.${add}`,
      };
    }
    case "image":
      return {
        ...plan(false),
        severity: "info",
        message: `${p.model} is in an image file here (an SVG chart or drawing), not in code that calls a model, so this line keeps working.`,
      };
    case "patch":
      return {
        ...plan(false),
        severity: "info",
        message: `${p.model} is in a patch file here. A patch changes other code (another repository or a dependency), not this project's own files, so this line does not break here.`,
      };
    case "example":
      return {
        ...plan(false),
        severity: "info",
        message: `${p.model} is in an example here (API docs, a sample request or a sample payload), not in a model setting, so this line keeps working. Update the example if it should show ${next}.`,
      };
    case "generated":
      return {
        ...plan(false),
        severity: "info",
        message: `${p.model} is in a generated file here (build output or a cache), not in a setting you edit, so this line keeps working. If the source this file is built from sets ${p.model}, change it there and build again.`,
      };
    case "lookup":
      return {
        ...plan(false),
        severity: "info",
        message: `${p.model} is in code that works out prices or counts tokens here, not in a call to a model, so this line keeps working. Add ${next} if your code looks models up here.`,
      };
    case "telemetry":
      return {
        ...plan(false),
        severity: "info",
        message: `${p.model} is a property of an analytics or telemetry event here, not the model a request uses, so this line keeps working.`,
      };
    case "type-check":
      return {
        ...plan(false),
        severity: "info",
        message: `${p.model} is in a type check, not a request: this code is only compiled to test types and never sends anything, so this line keeps working.`,
      };
    case "deployed":
      return {
        ...plan(false),
        severity: "info",
        message: `${p.model} is only a label here. Azure is sent the deployment name next to it, so that line is the one to change.`,
      };
    case "mock":
      return {
        ...plan(false),
        severity: "info",
        message: `${p.model} is in a call that sets mock_response, so the call answers itself and never reaches the provider. This line keeps working.`,
      };
  }
}

/** Added to the finding message for a line that names a model with no proof that it is used. */
export const CHECK_NOTE = "Breakdate cannot see a call that uses it, so it does not count as a break. Check this line yourself.";
/** No edits and no step: the line is listed for a person to check. */
export function checkPlan(): Plan {
  return { ...plan(false), severity: "info" };
}

/** Added to the finding message for a line in a test that shows no sign of calling the live API. */
export const TEST_TIER_NOTE = "This line is in a test with no sign of a live API call (no API key read, no live or integration folder), so it does not count as a break.";
/** The same note for a test in an integration folder or a file named as a live test, which shows mocks or no call. */
export const TEST_TIER_NOTE_INTEGRATION =
  "This line is in an integration test that shows no live API call here (it uses mocks or a local server, or calls no provider), so it does not count as a break.";

/** A line in a test that does not call the live API: info, no edit and no step. */
export function testTierPlan(): Plan {
  return { ...plan(false), severity: "info" };
}

/**
 * One step for every line of a test that calls the live API: the same position and text for each line, so planFixes
 * lists it once per file.
 */
export function liveTestPlan(pos: number): Plan {
  return plan(false, [], [
    step(
      pos,
      STEP.testData,
      `Not changed: this test calls the live API and names models that retire. Update them by hand when you change the models your app uses, then run the test.`,
    ),
  ]);
}

/**
 * A column default in a migration that has already run, but that no later migration changes: new rows still get the
 * old model. Old migrations are never edited; a new one sets the default.
 */
export function liveDefaultPlan(p: PlanCtx): Plan {
  return plan(false, [], [
    step(
      p.start,
      STEP.checkUse,
      `Not changed: this migration has already run, but no later migration changes this column's default, so new rows still get ${p.model}. Add a new migration that sets the default to ${p.target.model}, and update rows that still hold ${p.model}.`,
      eventDocs(p.event),
    ),
  ]);
}

/** Notebooks, long lines and test data: report, never edit. */
export function testDataPlan(p: PlanCtx): Plan {
  return plan(false, [], [
    step(
      p.start,
      STEP.testData,
      `Not changed: this file looks like a test, a fixture or saved results. Update it by hand if it should use ${p.target.model}.`,
    ),
  ]);
}

// ---------------------------------------------------------------- code

export function quoteFor(str: StrTok | undefined): string {
  if (!str) return '"';
  return str.q === "'" ? "'" : '"';
}

type Effort = { t: "absent" } | { t: "literal"; v: string } | { t: "var" } | { t: "empty" };

interface SdkFacts {
  chat: boolean;
  risks: Risk[];
  effort: Effort;
  hasTools: boolean;
  pcr?: Entry;
  pco?: Entry;
  pcrCamel?: Entry;
  pcrInExtraBody?: Entry;
  /** spread or **kwargs entries */
  spreads: Entry[];
  /** parameters newer models may reject: max_tokens, n, ... */
  checkParams: Array<{ name: string; pos: number }>;
}

type Style = "py-call" | "py-dict" | "js-object" | "json";

const CHECK_PARAMS = new Set(["max_tokens", "n", "logit_bias", "prediction", "presence_penalty", "frequency_penalty"]);

function named(entries: Entry[], k: string): Entry | undefined {
  return entries.find((e) => e.key === k && (e.kind === "kw" || e.kind === "key" || e.kind === "shorthand"));
}

/** Reasoning effort as written: a literal, a variable, an object or None without an effort, or nothing. */
function parseEffort(v: string): Effort {
  const s = v.trim();
  let m = /^["'`]([A-Za-z]+)["'`](?:\s+as\s+const)?$/.exec(s);
  if (m) return { t: "literal", v: m[1]! };
  if (/^(?:None|null|undefined)$/.test(s)) return { t: "empty" };
  if (s.startsWith("{")) {
    m = /["']?effort["']?\s*[:=]\s*["'`]([A-Za-z]+)["'`]/.exec(s);
    if (m) return { t: "literal", v: m[1]! };
    if (/["']?effort["']?\s*[:=]/.test(s)) return { t: "var" };
    return { t: "empty" };
  }
  m = /^dict\s*\(([\s\S]*)\)$/.exec(s);
  if (m) {
    const e = /\beffort\s*=\s*["']([A-Za-z]+)["']/.exec(m[1]!);
    if (e) return { t: "literal", v: e[1]! };
    return /\beffort\s*=/.test(m[1]!) ? { t: "var" } : { t: "empty" };
  }
  return { t: "var" };
}

function sdkFacts(cf: CodeFile, call: Call): SdkFacts {
  return cf.cached(`facts\u0000${call.container.br.open}\u0000${call.kind}`, () => sdkFactsOf(cf, call));
}

function sdkFactsOf(cf: CodeFile, call: Call): SdkFacts {
  const chat = call.kind === "openai-chat" || call.kind === "raw-chat" || call.kind === "framework-chat";
  const entries = call.container.entries;
  const risks: Risk[] = [];
  const spreads: Entry[] = [];
  const checkParams: Array<{ name: string; pos: number }> = [];
  for (const e of entries) {
    if (e.kind === "spread") {
      spreads.push(e);
      continue;
    }
    if (!e.key || e.kind === "pos") continue;
    if (CHECK_PARAMS.has(e.key)) checkParams.push({ name: e.key, pos: e.keyStart ?? e.start });
    const rule = RISKY_PARAMS[e.key];
    if (!rule) continue;
    if (!chat && (rule === RULE.chatTools || rule === RULE.logprobs)) continue;
    risks.push({ rule, param: e.key, pos: e.keyStart ?? e.start });
  }
  if (!chat) {
    const inc = named(entries, "include");
    if (inc) {
      const k = cf.valueText(inc).indexOf("message.output_text.logprobs");
      if (k >= 0) risks.push({ rule: RULE.logprobs, param: `include "message.output_text.logprobs"`, pos: inc.valueStart + k });
    }
  }
  const reasoning = named(entries, "reasoning_effort") ?? named(entries, "reasoning");
  let effort: Effort = { t: "absent" };
  if (reasoning) effort = parseEffort(cf.valueText(reasoning));
  else {
    // A literal dict spread can set it: **{"reasoning_effort": "low"}
    for (const s of spreads) {
      const txt = cf.text.slice(s.start, s.end);
      const m = /["']reasoning_effort["']\s*:\s*["']([A-Za-z]+)["']/.exec(txt);
      if (m) effort = { t: "literal", v: m[1]! };
      else if (/["']reasoning(?:_effort)?["']\s*:/.test(txt)) effort = { t: "var" };
    }
    const xb = named(entries, "extra_body");
    if (effort.t === "absent" && xb && /reasoning/.test(cf.valueText(xb))) effort = { t: "var" };
  }
  const xb = named(entries, "extra_body");
  const pcrInExtraBody = xb && /prompt_cache_retention/.test(cf.valueText(xb)) ? xb : undefined;
  return {
    chat,
    risks,
    effort,
    hasTools: risks.some((r) => r.rule === RULE.chatTools),
    pcr: named(entries, "prompt_cache_retention"),
    pco: named(entries, "prompt_cache_options"),
    pcrCamel: named(entries, "promptCacheRetention"),
    pcrInExtraBody,
    spreads,
    checkParams,
  };
}

function styleOf(cf: CodeFile, call: Call): Style {
  if (cf.json) return "json";
  if (cf.lang === "python") return call.container.br.ch === "(" ? "py-call" : "py-dict";
  return "js-object";
}

/** One quote style per call, so every literal in the call inserts the same text (identical inserts dedupe). */
function callQuote(cf: CodeFile, call: Call, style: Style, fallback: string): string {
  if (style === "json") return '"';
  const m = call.model;
  if (m) {
    const s = stringsIn(cf, m.valueStart, m.valueEnd)[0];
    if (s) return s.q === "'" ? "'" : '"';
  }
  return fallback;
}

function stringsIn(cf: CodeFile, a: number, b: number): StrTok[] {
  const arr = cf.L.strings;
  let lo = 0;
  let hi = arr.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (arr[mid]!.start < a) lo = mid + 1;
    else hi = mid;
  }
  const out: StrTok[] = [];
  for (let i = lo; i < arr.length && arr[i]!.start < b; i++) out.push(arr[i]!);
  return out;
}

function effortText(style: Style, chat: boolean, q: string, compact: boolean): string {
  switch (style) {
    case "py-call":
      return chat ? `reasoning_effort=${q}none${q}` : `reasoning={${q}effort${q}: ${q}none${q}}`;
    case "py-dict":
      return chat ? `${q}reasoning_effort${q}: ${q}none${q}` : `${q}reasoning${q}: {${q}effort${q}: ${q}none${q}}`;
    case "js-object":
      return chat ? `reasoning_effort: ${q}none${q}` : `reasoning: { effort: ${q}none${q} }`;
    case "json":
      if (compact) return chat ? `"reasoning_effort":"none"` : `"reasoning":{"effort":"none"}`;
      return chat ? `"reasoning_effort": "none"` : `"reasoning": {"effort": "none"}`;
  }
}

function promptCacheText(style: Style, q: string, compact: boolean): string {
  switch (style) {
    case "py-call":
      return `prompt_cache_options={${q}ttl${q}: ${q}30m${q}}`;
    case "py-dict":
      return `${q}prompt_cache_options${q}: {${q}ttl${q}: ${q}30m${q}}`;
    case "js-object":
      return `prompt_cache_options: { ttl: ${q}30m${q} }`;
    case "json":
      return compact ? `"prompt_cache_options":{"ttl":"30m"}` : `"prompt_cache_options": {"ttl": "30m"}`;
  }
}

function eolAt(text: string, pos: number): string {
  const le = lineEndOf(text, pos);
  return text.charCodeAt(le) === 13 ? "\r\n" : "\n";
}

function leadingWs(text: string, pos: number): { ws: string; first: boolean } {
  const ls = lineStartOf(text, pos);
  const m = /^[ \t]*/.exec(text.slice(ls, pos + 1))!;
  return { ws: m[0], first: ls + m[0].length === pos };
}

/**
 * Insert `ins` as a new argument right after `entry`, matching the call's layout.
 * Never inserts inside a comment or a string. Returns null when no safe spot is found.
 */
export function insertAfterEntry(cf: CodeFile, call: Call, entry: Entry, ins: string, inline = false): PlanEdit[] | null {
  const t = cf.text;
  const L = cf.L;
  const close = call.container.br.close;
  const rule = STEP.addEffort;
  let edits: PlanEdit[];
  if (inline) {
    edits =
      entry.comma >= 0
        ? [{ start: entry.comma + 1, end: entry.comma + 1, newText: ` ${ins},`, ruleId: rule }]
        : [{ start: entry.end, end: entry.end, newText: `, ${ins}`, ruleId: rule }];
  } else {
    const eol = eolAt(t, entry.end);
    const entries = call.container.entries;
    const next = entries[entry.index + 1];
    const own = leadingWs(t, entry.start);
    const indent = own.first ? own.ws : next && leadingWs(t, next.start).first ? leadingWs(t, next.start).ws : own.ws;
    if (entry.comma >= 0) {
      const le = lineEndOf(t, entry.comma);
      let k = entry.comma + 1;
      while (k < le && (t[k] === " " || t[k] === "\t")) k++;
      const ce = L.comByStart.get(k);
      // After the comma: nothing, or one comment that ends on this line. A block comment that runs onto
      // later lines does not count: inserting at the end of the line would land inside it.
      const onlyTrivia = k >= le || (ce !== undefined && ce <= le && /^[ \t]*$/.test(t.slice(ce, le)));
      edits =
        onlyTrivia && le < close && !L.inComment(le)
          ? [{ start: le, end: le, newText: `${eol}${indent}${ins},`, ruleId: rule }]
          : [{ start: entry.comma + 1, end: entry.comma + 1, newText: `${/[ \t\r\n]/.test(t[entry.comma + 1] ?? "") ? " " : ""}${ins},`, ruleId: rule }];
    } else {
      const le = lineEndOf(t, entry.end);
      if (close > le && !L.inComment(le)) {
        edits = /^[ \t]*$/.test(t.slice(entry.end, le))
          ? [{ start: entry.end, end: entry.end, newText: `,${eol}${indent}${ins}`, ruleId: rule }]
          : [
              { start: entry.end, end: entry.end, newText: ",", ruleId: rule },
              { start: le, end: le, newText: `${eol}${indent}${ins}`, ruleId: rule },
            ];
      } else {
        edits = [{ start: entry.end, end: entry.end, newText: `, ${ins}`, ruleId: rule }];
      }
    }
  }
  for (const e of edits) {
    if (L.inComment(e.start)) return null;
    const s = L.stringAt(e.start);
    if (s && s.start !== e.start) return null;
  }
  return edits;
}

/**
 * Re-lex the call with the edits applied and check every inserted argument sits in code, inside the call.
 * Only the call's own brackets are lexed: the container opens in code, so lexing can start there. That keeps the
 * check proportional to the call, not the file (a file of many calls would otherwise be lexed once per call).
 */
function insertsAreCode(cf: CodeFile, call: Call, edits: PlanEdit[], inserted: PlanEdit[]): boolean {
  const br = call.container.br;
  const local = edits.every((e) => e.start >= br.open && e.end <= br.close + 1);
  const from = local ? br.open : 0;
  const to = local ? Math.min(cf.text.length, br.close + 1) : cf.text.length;
  const sorted = [...edits].sort((a, b) => a.start - b.start || a.end - a.start - (b.end - b.start));
  const key = `inserts\u0000${br.open}\u0000${sorted.map((e) => `${e.start},${e.end},${inserted.includes(e) ? 1 : 0},${e.newText}`).join("\u0000")}`;
  return cf.cached(key, () => {
    const parts: string[] = [];
    let len = 0;
    let pos = from;
    const at = new Map<PlanEdit, number>();
    for (const e of sorted) {
      const keep = cf.text.slice(pos, e.start);
      parts.push(keep, e.newText);
      len += keep.length;
      at.set(e, len);
      len += e.newText.length;
      pos = e.end;
    }
    parts.push(cf.text.slice(pos, to));
    const L2 = lex(parts.join(""), cf.lang === "python" ? "python" : "js");
    const open = br.open - from;
    for (const e of inserted) {
      const base = at.get(e);
      if (base === undefined) return false;
      const lead = /^[\s,]*/.exec(e.newText)![0].length;
      if (lead >= e.newText.length) continue;
      const np = base + lead;
      if (L2.inComment(np)) return false;
      const s = L2.stringAt(np);
      if (s && s.start !== np) return false;
      if (L2.enclosing(np)?.open !== open) return false;
    }
    return true;
  });
}

/** Model literals in one value that need different effort rules (gpt-4o and gpt-5.4-nano in one ternary). */
function mixedEffortLiterals(cf: CodeFile, call: Call): string[] | null {
  const m = call.model;
  if (!m) return null;
  const non: string[] = [];
  const reasoning: string[] = [];
  for (const s of stringsIn(cf, m.valueStart, m.valueEnd)) {
    const c = cf.text.slice(s.cs, s.ce);
    if (NON_REASONING_SOURCE.test(c)) non.push(c);
    else if (/^(?:o\d|gpt-5)/.test(c)) reasoning.push(c);
  }
  return non.length && reasoning.length ? [non[0]!, reasoning[0]!] : null;
}

/**
 * Full fix for an OpenAI SDK call or a raw request body: swap the model, add reasoning effort "none",
 * move prompt caching. Blocks with a manual step whenever a rule from the migration quickstart is unclear.
 */
export function sdkPlan(cf: CodeFile, call: Call, p: PlanCtx, literalEdits: PlanEdit[], fallbackQuote = '"'): Plan {
  const style = styleOf(cf, call);
  const q = callQuote(cf, call, style, fallbackQuote);
  const f = sdkFacts(cf, call);
  const t = p.target.model;
  const luna = p.target.luna;
  const raw = call.kind === "raw-chat" || call.kind === "raw-responses";
  const blocking = f.risks.filter((r) => r.rule !== RULE.promptCache);
  const pos = call.model?.start ?? p.start;
  const manual: PlanStep[] = [];
  let blocked: PlanStep | null = null;
  let insert = false;
  const nonReasoning = NON_REASONING_SOURCE.test(p.model);
  const mixed = mixedEffortLiterals(cf, call);
  if (mixed) {
    blocked = step(
      pos,
      STEP.blocked,
      `Not changed: this call picks between ${mixed[0]} and ${mixed[1]}, which need different reasoning effort settings on ${t}. Change it by hand.`,
      LUNA_DOCS_URL,
    );
  }
  if (!blocked && !luna) {
    const rules = OVERRIDE_RULES[t];
    if (f.effort.t === "literal" && f.effort.v === "none" && rules && !rules.supportsNone) {
      blocked = step(
        pos,
        STEP.blocked,
        `Not changed: this call sets reasoning effort "none", and ${t} does not support "none". Use "low" or pick another model, then change it.`,
        LUNA_DOCS_URL,
      );
    } else if (f.chat && f.hasTools && rules?.chatTools === "responses-only") {
      blocked = step(
        pos,
        STEP.blocked,
        `Not changed: this call uses tools in Chat Completions, and ${t} needs the Responses API for tool calling. Move this call to Responses first.`,
        LUNA_DOCS_URL,
      );
    }
  }
  const effort = f.effort;
  if (!blocked) {
    if (effort.t === "absent") {
      if (luna && nonReasoning) insert = true;
      else if (luna && blocking.length) {
        const ps = list(blocking.map((r) => r.param));
        blocked = step(
          pos,
          STEP.blocked,
          `Not changed: this call sets ${ps} and no reasoning effort. ${t} rejects ${ps} unless effort is "none". ` +
            `Set the effort you want (use "none" to keep ${ps}), then change the model to ${t}.`,
          LUNA_DOCS_URL,
        );
      } else if (luna) manual.push(keepEffortStep(p, pos));
    } else if (effort.t === "empty") {
      if (luna) {
        blocked = step(
          pos,
          STEP.blocked,
          `Not changed: this call sets reasoning without an effort value. Add effort ${nonReasoning ? '"none"' : "the value you use today"} to it, then change the model to ${t}.`,
          LUNA_DOCS_URL,
        );
      }
    } else if (effort.t === "literal" && effort.v === "none") {
      // already safe for temperature, top_p, logprobs and tools
    } else if (blocking.length) {
      const ps = list(blocking.map((r) => r.param));
      const eff = effort.t === "var" ? "a reasoning effort from a variable" : `reasoning effort "${effort.v}"`;
      blocked = step(
        pos,
        STEP.blocked,
        `Not changed: this call sets ${eff} and ${ps}. ${t} rejects ${ps} unless effort is "none". ` +
          `Either set effort to "none" and keep ${ps}, or remove ${ps} and keep your effort. Then change the model to ${t}.`,
        LUNA_DOCS_URL,
      );
    } else if (effort.t === "var") {
      manual.push(
        step(pos, STEP.checkEffort, `This call sets reasoning effort from a variable. ${t} accepts none, low, medium, high, xhigh and max.`, LUNA_DOCS_URL),
      );
    } else if (!LUNA_EFFORTS.includes(effort.v)) {
      blocked = step(
        pos,
        STEP.blocked,
        `Not changed: ${t} does not accept reasoning effort "${effort.v}". It accepts none, low, medium, high, xhigh and max.` +
          (effort.v === "minimal" ? ` OpenAI suggests starting with "low".` : "") +
          ` Pick one, then change the model to ${t}.`,
        LUNA_DOCS_URL,
      );
    }
  }
  if (!blocked && f.pcr && f.pco) {
    blocked = step(
      pos,
      STEP.blocked,
      `Not changed: this call sets both prompt_cache_retention and prompt_cache_options. Remove prompt_cache_retention, set prompt_cache_options ttl to "30m", then change the model to ${t}.`,
      LUNA_DOCS_URL,
    );
  }
  const effortNone = effort.t === "literal" && effort.v === "none";
  const riskFor = (r: Risk, ok: boolean): PlanRisk => ({ ...r, fixable: ok });
  const risks = (ok: boolean): PlanRisk[] =>
    f.risks
      .filter((r) => !effortNone || r.rule === RULE.promptCache)
      .map((r) => riskFor(r, ok && (r.rule === RULE.promptCache ? luna && r.param === "prompt_cache_retention" : insert)));
  if (blocked) return plan(false, [], [blocked], risks(false));
  const edits = [...literalEdits];
  const needs: Need[] = [];
  const ts = cf.lang === "js" && !cf.json;
  if (insert && call.model) {
    // A JS spread after the model could override the effort: insert after the last one.
    const lastSpread = cf.lang === "js" ? f.spreads.filter((s) => s.index > call.model!.index).pop() : undefined;
    const anchor = lastSpread ?? call.model;
    const compact = style === "json" && /:"/.test(cf.text.slice(call.model.start, call.model.valueStart + 1));
    const ins = insertAfterEntry(cf, call, anchor, effortText(style, f.chat, q, compact), p.inline);
    if (!ins || !insertsAreCode(cf, call, [...edits, ...ins], ins)) {
      return plan(false, [], [
        step(
          pos,
          STEP.blocked,
          `Not changed: Breakdate could not find a safe place to add reasoning effort in this call. Set reasoning effort to "none" and change the model to ${t} by hand.`,
          LUNA_DOCS_URL,
        ),
      ], risks(false));
    }
    edits.push(...ins);
    if (!raw) {
      if (cf.lang === "python" && f.chat) needs.push("py-effort");
      if (ts) needs.push("node-none");
    }
    if (cf.lang === "python" && f.spreads.length && !raw) {
      manual.push(
        step(
          pos,
          STEP.checkEffort,
          `This call also passes **kwargs. If they set reasoning_effort, remove it there, or Python raises a TypeError for the repeated argument.`,
          LUNA_DOCS_URL,
        ),
      );
    }
  }
  if (f.pcr && luna) {
    const compact = style === "json" && !/:\s/.test(cf.text.slice(f.pcr.start, f.pcr.valueStart));
    edits.push({ start: f.pcr.keyStart ?? f.pcr.start, end: f.pcr.valueEnd, newText: promptCacheText(style, q, compact), ruleId: STEP.promptCacheOptions });
    manual.push(pcrReviewStep(p, f.pcr.start, /in_memory/.test(cf.valueText(f.pcr))));
    if (!raw) {
      if (cf.lang === "python") needs.push("py-cache");
      if (ts) needs.push("node-cache");
    }
  }
  if (f.pcrCamel && luna) manual.push(pcrStep(p, f.pcrCamel.start, "call", "promptCacheRetention"));
  if (f.pcrInExtraBody && luna) manual.push(pcrStep(p, f.pcrInExtraBody.start, "call", "prompt_cache_retention inside extra_body"));
  if (f.checkParams.length) {
    manual.push(
      step(
        f.checkParams[0]!.pos,
        STEP.checkParams,
        `Check that ${t} accepts ${list(f.checkParams.map((c) => c.name))}. Some newer models reject them. Send one test request before you ship.`,
        DEPRECATIONS_URL,
      ),
    );
  }
  if (!luna) manual.push(overrideStep(p, pos));
  const out = plan(true, edits, manual, risks(true));
  if (needs.length) out.needs = needs;
  return out;
}

/**
 * File-wide risks used when no call is in sight. prompt_cache_retention is left out: the fixer rewrites it
 * in located calls, so counting it here would make a second run change more (not idempotent).
 */
function stableFileRisks(cf: CodeFile): Risk[] {
  return cf.cached("stableRisks", () => cf.fileRisks().filter((r) => r.rule !== RULE.promptCache));
}

const EFFORT_NONE_RE = /(?:reasoning_effort|reasoningEffort|effort)["']?\s*[:=]\s*["'`]none["'`]/;

/**
 * Framework or unknown call: swap the ID only when reasoning effort "none" is visibly set, or with swapModelOnly.
 * A model value the environment can override is never swapped by default.
 */
export function callPlan(cf: CodeFile, call: Call, p: PlanCtx, jsonMode: boolean, env?: EnvSource): Plan {
  const br = call.container.br;
  const chatish = !/responses/.test(call.kind);
  // SDK calls nested inside are judged on their own (and the fixer edits them), so leave them out here.
  const nested = cf.nestedSdkRanges(br.open, br.close);
  const inNested = (pos: number) => nested.some(([a, b]) => pos > a && pos < b);
  let risks = cf
    .risksIn(br.open, br.close + 1)
    .filter((r) => !inNested(r.pos))
    // Only the request's own parameters: not a temperature a tool returns or a key in a tool's JSON schema.
    .filter((r) => cf.requestLevel(r.pos, br))
    // In Responses, logprobs is not a request parameter, except in the AI SDK: providerOptions.openai.logprobs asks
    // for log probabilities there too, and newer models do not support them.
    .filter((r) => chatish || (r.rule !== RULE.chatTools && (r.rule !== RULE.logprobs || call.label === "Vercel AI SDK")));
  const effortNone = cf.cached(`effortNone\u0000${br.open}`, () => {
    let own = cf.text.slice(br.open, br.close + 1);
    for (const [a, b] of [...nested].reverse()) own = own.slice(0, a - br.open) + own.slice(b + 1 - br.open);
    return EFFORT_NONE_RE.test(own);
  });
  if (effortNone) risks = risks.filter((r) => r.rule === RULE.promptCache);
  const rejecting = risks.filter((r) => r.rule !== RULE.promptCache);
  const pcr = risks.filter((r) => r.rule === RULE.promptCache);
  let extra: PlanStep | null = null;
  if (!effortNone && chatish && call.kind.startsWith("framework") && cf.hasToolBinding()) {
    extra = step(
      p.start,
      STEP.blocked,
      `Not changed: this file adds tools or structured output to the model, and ${p.target.model} supports tools in Chat Completions only with reasoning effort "none". ` +
        `Set reasoning effort to "none" where the model is made, then change it to ${p.target.model}.`,
      LUNA_DOCS_URL,
    );
  }
  if (!effortNone && call.kind === "unknown" && !jsonMode) {
    const outside = stableFileRisks(cf).filter((r) => r.pos < br.open || r.pos > br.close);
    if (outside.length && !extra) extra = blockedParamsStep(p, outside.map((r) => r.param), "variable");
  }
  const report: PlanRisk[] = call.kind === "unknown" ? [] : risks.map((r) => ({ ...r, fixable: false }));
  const envTail = env ? [envStep(p, env)] : [];
  // A JSON or config object is a section, not a call.
  const where: Where = jsonMode || call.label === "config" ? "section" : "call";
  if (rejecting.length) return plan(false, [], [blockedParamsStep(p, rejecting.map((r) => r.param), where), ...envTail], report);
  if (extra) return plan(false, [], [extra, ...envTail], report);
  const advice = pcr.length ? [pcrStep(p, pcr[0]!.pos, "call", pcr[0]!.param)] : [];
  if (effortNone && p.target.luna) {
    if (!env) return plan(true, [swapEdit(p)], advice, report);
    if (p.swapOnly) return plan(true, [swapEdit(p)], [...advice, envWarnStep(p, env)], report);
    return plan(false, [], [envStep(p, env), ...advice], report);
  }
  return swapOnlyPlan(p, advice, report, env);
}

/** A model-ish literal with no call in sight: look at the whole file. */
export function filePlan(cf: CodeFile, p: PlanCtx, name?: string, scope?: [number, number], env?: EnvSource): Plan {
  if (name) {
    if (cf.tokenizerUse(name, scope)) return tokenizerVarPlan(p, name);
    const c = cf.composedUse(name, -1, scope);
    if (c.ft) return fineTuneBasePlan(p, name);
    if (c.any) return checkUsePlan(p, "composed");
  }
  const risks = stableFileRisks(cf);
  if (risks.length) return plan(false, [], [blockedParamsStep(p, risks.map((r) => r.param), "file")]);
  if (cf.hasToolBinding()) {
    return plan(false, [], [
      step(
        p.start,
        STEP.blocked,
        `Not changed: this file adds tools or structured output, and ${p.target.model} supports tools in Chat Completions only with reasoning effort "none". Set it to "none", then change the model to ${p.target.model}.`,
        LUNA_DOCS_URL,
      ),
    ]);
  }
  // A parameter default that a call in the same function uses: Breakdate sees the call, but callers can pass another model.
  if (name && scope && !env && !p.swapOnly && cf.callsUsingIn(name, scope).length) {
    return plan(false, [], [
      step(
        p.start,
        STEP.blocked,
        `Not changed: callers can pass their own ${name}, so this default is not the only model this function uses. ` +
          `Change the default to ${p.target.model}, ${envEffort(p)}, and check the models callers pass.`,
        LUNA_DOCS_URL,
      ),
    ]);
  }
  return swapOnlyPlan(p, [], [], env, name);
}

/** True when the literal holding the match is exactly the model ID (optionally "openai/" or "openai:" first) and a whole value. */
function exactLiteral(cf: CodeFile, p: PlanCtx, entry: Entry | undefined, allowPrefix: boolean): boolean {
  const str = cf.L.stringAt(p.start);
  if (!str || str.q === "/") return false;
  const content = cf.text.slice(str.cs, str.ce);
  const ok = content === p.matchText || (allowPrefix && (content === `openai/${p.matchText}` || content === `openai:${p.matchText}`));
  if (!ok) return false;
  if (!entry) return true;
  return cf.isWholeOperand(str, entry.valueStart, entry.valueEnd);
}

export interface CodeOpts {
  json: boolean;
  inline: boolean;
  /** another project file that imports this name, if any */
  importedBy?: (name: string) => string | undefined;
  /** a Batch API input file (.jsonl with custom_id and body): its bodies are requests */
  batch?: boolean;
}

/** Fields only a saved response or a log record has. A request body never carries them. */
const RESPONSE_ONLY_KEY =
  /^(?:id|object|created|created_at|createdAt|response_time|responseTime|latency|latency_ms|usage|choices|system_fingerprint|prompt_tokens|completion_tokens|total_tokens|response|output|status|spend|cost)$/;
/** A request path or host of the OpenAI API in the file. */
const OPENAI_REQUEST_PATH = /chat\/completions|\/v1\/responses\b|["'`]\/responses["'`]|api\.openai\.com/;
/** TypeScript types of OpenAI request params, and loose types that accept any key. */
const OPEN_TYPE = /(?:ChatCompletion|Response|Completion)\w*Params|^(?:any|unknown|object|Record<.*>|\{.*\})$/;

/** The TypeScript type an object literal is declared with: `(): T => ({`, `const x: T = {`, `{...} as T`, `{...} satisfies T`. */
function declaredType(cf: CodeFile, br: Bracket): string | undefined {
  if (cf.lang !== "js" || cf.json) return undefined;
  const t = cf.text;
  const pe = cf.L.trimTriviaEnd(0, br.open);
  const head = t.slice(Math.max(0, pe - 300), pe);
  let m = /\)\s*:\s*([A-Za-z_$][\w$.]*(?:<[^=]*>)?(?:\[\])?)\s*=>\s*\(?$/.exec(head);
  m ??= /(?:const|let|var)\s+[A-Za-z_$][\w$]*\s*:\s*([^=;]+?)\s*=$/.exec(head);
  if (m) return m[1]!.trim();
  const ns = cf.L.skipTrivia(br.close + 1, t.length);
  const a = /^(?:as|satisfies)\s+([A-Za-z_$][\w$.]*(?:<[^;,)]*>)?)/.exec(t.slice(ns, ns + 200));
  return a && a[1] !== "const" ? a[1] : undefined;
}

/**
 * Why an object with a model and messages (or input) is not treated as a request Breakdate may change, or null when
 * it is: a Batch API body, or an object in code that sits in a file that names an OpenAI request path, has no
 * response-only fields and is not declared with a type that may lack reasoning_effort.
 */
function rawBodyBlock(cf: CodeFile, call: Call, opts: CodeOpts): string | null {
  if (opts.batch) return null;
  if (cf.json) return "Breakdate does not add fields in JSON files";
  if (call.container.entries.some((e) => e.key !== undefined && RESPONSE_ONLY_KEY.test(e.key))) {
    return "it also has fields only a saved response or a log has, so it looks like a record, not a request";
  }
  const type = declaredType(cf, call.container.br);
  if (type && !OPEN_TYPE.test(type)) return `it is declared as ${type}, which may not have a reasoning_effort field`;
  if (sentAsRequest(cf, call.container.br)) return null;
  return "Breakdate cannot see it sent to OpenAI (no OpenAI request path in this file, and it is not passed to an HTTP or SDK call)";
}

/** Calls that send a body: HTTP clients, fetch, and the SDK's own create, parse and stream. */
const SEND_CALLEE = /(?:^|\.)(?:post|put|request|fetch|urlopen|Request|create|acreate|parse|stream|send|ky|got|axios)$/;
/** Wrappers that turn a body into text on the way to a call. */
const BODY_WRAPPER = /(?:^|\.)(?:dumps|stringify|dict)$/;

/**
 * True when an object with a model and messages is sent: the file names an OpenAI request path or host, the object
 * is written inside an HTTP or SDK call (directly, or through json.dumps or JSON.stringify), or the name it is
 * assigned to is passed to such a call (`json=body`, `**params`, `...params`).
 */
function sentAsRequest(cf: CodeFile, br: Bracket): boolean {
  if (cf.cached("openaiRequestPath", () => OPENAI_REQUEST_PATH.test(cf.text))) return true;
  let b = cf.L.enclosing(br.open);
  for (let depth = 0; b && depth < 4; depth++, b = b.parent ?? undefined) {
    if (b.ch !== "(") continue;
    const callee = cf.callee(b.open).text;
    if (SEND_CALLEE.test(callee)) return true;
    if (!BODY_WRAPPER.test(callee) && callee !== "") break;
  }
  const ls = lineStartOf(cf.text, br.open);
  const m = /(?:^|[\s;])(?:(?:const|let|var)\s+)?([A-Za-z_$][\w$]*)\s*(?::[^=]*)?=\s*$/.exec(cf.text.slice(ls, br.open));
  if (!m) return false;
  const name = m[1]!.replace(/[$]/g, "\\$");
  const use = new RegExp(
    `(?:\\*\\*|\\.\\.\\.)${name}\\b|\\b(?:json|data|body|content)\\s*[=:]\\s*(?:[\\w.]*(?:dumps|stringify)\\(\\s*)?${name}\\b|\\b(?:post|put|request|fetch|create|parse|stream|send)\\s*\\([^)]*?\\b${name}\\b`,
  );
  return use.test(cf.text);
}

function rawBlockedPlan(p: PlanCtx, why: string): Plan {
  return plan(false, [], [
    step(
      p.start,
      STEP.blocked,
      `Not changed: this object has a model and messages, but ${why}. If it is a request to OpenAI, change the model to ${p.target.model} and set reasoning effort to "none" in it (${effortHow(p.syntax)}).`,
      LUNA_DOCS_URL,
    ),
  ]);
}

export function planCode(cf: CodeFile, role: Role, p: PlanCtx, opts: CodeOpts): Plan {
  // Lines that keep working (tokenizer lookups, name checks, links, prose, table keys, type lists, saved responses) are
  // info for every event, and for fine-tune IDs too.
  if (role.t === "special" && INFO_SPECIALS.has(role.why)) return specialPlan(p, role.why, role.label);
  // The name only picks a tiktoken encoding or counts tokens: that works offline after the model shuts down.
  if (role.t === "modelish" && role.name && !p.fineTuneId && cf.tokenizerOnly(role.name, role.scope)) return specialPlan(p, "tokenizer");
  const pre = preamble(p);
  if (pre) return pre;
  switch (role.t) {
    case "comment":
    case "bare":
      return checkUsePlan(p);
    case "other": {
      if (p.azureSure) return azurePlan(p, []);
      const env = templateEnv(cf, p);
      return env ? envOnlyPlan(p, env) : checkUsePlan(p);
    }
    case "special":
      return specialPlan(p, role.why, role.label);
    case "sdk": {
      if (p.azure) return azurePlan(p, sdkFacts(cf, role.call).risks);
      const host = cf.clientOf(role.call).host;
      if (host) return hostPlan(p, host);
      if (!exactLiteral(cf, p, role.call.model, false)) return composedPlan(cf, p);
      return withBacking(p, sdkPlan(cf, role.call, p, [swapEdit(p)], quoteFor(cf.L.stringAt(p.start))), role);
    }
    case "call": {
      // A Vercel AI SDK call sets reasoning effort in providerOptions.openai: say so in every step and risk.
      if (role.call.label === "Vercel AI SDK") {
        const out = planCall(cf, role, { ...p, syntax: "aisdk" }, opts);
        return { ...out, aiSdk: true };
      }
      return planCall(cf, role, p, opts);
    }
    case "var":
      return varPlan(cf, role, p, opts);
    case "modelish": {
      if (p.azure) return azurePlan(p, []);
      if (!exactLiteral(cf, p, undefined, true)) return checkUsePlan(p, "composed");
      if (role.aiSdk) return { ...filePlan(cf, { ...p, syntax: "aisdk" }, role.name, role.scope, role.env), aiSdk: true };
      return filePlan(cf, p, role.name, role.scope, role.env);
    }
  }
}

/** A framework, raw-body or unknown call that holds the model. */
function planCall(cf: CodeFile, role: Extract<Role, { t: "call" }>, p: PlanCtx, opts: CodeOpts): Plan {
  const cbr = role.call.container.br;
  if (p.azure) return azurePlan(p, role.call.kind === "unknown" ? [] : cf.risksIn(cbr.open, cbr.close + 1).filter((r) => cf.requestLevel(r.pos, cbr)));
  if (!exactLiteral(cf, p, role.call.model, true)) return composedPlan(cf, p);
  if (role.call.kind === "raw-chat" || role.call.kind === "raw-responses") {
    if (!exactLiteral(cf, p, role.call.model, false)) return composedPlan(cf, p);
    const why = rawBodyBlock(cf, role.call, opts);
    if (why) return withBacking(p, rawBlockedPlan(p, why), role);
    return withBacking(p, sdkPlan(cf, role.call, p, [swapEdit(p)], quoteFor(cf.L.stringAt(p.start))), role);
  }
  if (role.env) return callPlan(cf, role.call, p, opts.json, role.env);
  return withBacking(p, callPlan(cf, role.call, p, opts.json), role);
}

/** The model ID is not the whole literal: a joined name, or a template around an env read and its default. */
function composedPlan(cf: CodeFile, p: PlanCtx): Plan {
  const env = templateEnv(cf, p);
  return env ? envOnlyPlan(p, env) : checkUsePlan(p, "composed");
}

/** A variable that feeds one or more SDK calls in this file. */
function varPlan(cf: CodeFile, role: Extract<Role, { t: "var" }>, p: PlanCtx, opts: CodeOpts): Plan {
  if (p.azure) return azurePlan(p, role.calls.flatMap((c) => sdkFacts(cf, c).risks));
  if (cf.tokenizerUse(role.name)) return tokenizerVarPlan(p, role.name);
  const comp = cf.composedUse(role.name, role.namePos);
  if (comp.ft) return fineTuneBasePlan(p, role.name);
  if (comp.any || !exactLiteral(cf, p, undefined, false)) return checkUsePlan(p, "composed");
  for (const c of role.calls) {
    const host = cf.clientOf(c).host;
    if (host) return hostPlan(p, host);
  }
  // What backs the literal (an environment variable, another value) applies from here on.
  const backed = (pl: Plan) => withBacking(p, pl, role, role.name);
  // Other files may use a module-level constant: an exported JS const, or a top-level Python name.
  const topLevel = role.exported || (cf.lang === "python" && role.namePos === lineStartOf(cf.text, role.namePos));
  const importer = topLevel ? opts.importedBy?.(role.name) : undefined;
  if (importer && !p.swapOnly) {
    return backed(
      plan(false, [], [
        step(
          p.start,
          STEP.exported,
          `Not changed: ${role.name} is also used in ${importer}, where Breakdate cannot set reasoning effort. ` +
            `${effortAdvice(p).replace(/\.$/, "")} there, then change ${role.name} to ${p.target.model}.`,
          LUNA_DOCS_URL,
        ),
      ]),
    );
  }
  const q = quoteFor(cf.L.stringAt(p.start));
  // The plan for each call depends on the call and the model, not on which assignment feeds it: work it out once.
  const ps = cf.cached(`varCalls\u0000${role.name}\u0000${p.model}\u0000${p.target.model}\u0000${p.target.luna}\u0000${!!p.inline}\u0000${q}`, () =>
    role.calls.map((c) => sdkPlan(cf, c, p, [], q)),
  );
  const risks = ps.flatMap((x) => x.risks);
  if (ps.some((x) => !x.fixable)) {
    return backed(plan(false, [], ps.flatMap((x) => x.manual), risks.map((r) => ({ ...r, fixable: false }))));
  }
  const manual = ps.flatMap((x) => x.manual);
  if (role.otherUses > 0) {
    manual.push(
      step(
        p.start,
        STEP.exported,
        `${role.name} is also used elsewhere in this file. Check those uses work with ${p.target.model} and reasoning effort "none".`,
        LUNA_DOCS_URL,
      ),
    );
  }
  if (role.exported) {
    manual.push(
      step(
        p.start,
        STEP.exported,
        importer
          ? `${role.name} is also used in ${importer}. Set reasoning effort to "none" where that file calls the model.`
          : `${role.name} is exported. Where other files use it to call the model, set reasoning effort to "none" there too.`,
        LUNA_DOCS_URL,
      ),
    );
  }
  const out = plan(true, [swapEdit(p), ...ps.flatMap((x) => x.edits)], manual, risks);
  const needs = [...new Set(ps.flatMap((x) => x.needs ?? []))];
  if (needs.length) out.needs = needs;
  return backed(out);
}

// ---------------------------------------------------------------- config and other languages

export function planConfig(cc: ConfigCtx, p: PlanCtx): Plan {
  const pre = preamble(p);
  if (pre) return pre;
  // On Azure the value is a deployment name, whatever key holds it (deployment: gpt-4o).
  if (!cc.modelish) return p.azureSure || cc.azureKey ? azurePlan(p, []) : checkUsePlan(p);
  if (p.azure || cc.azureKey) return azurePlan(p, []);
  if (cc.composed) return checkUsePlan(p, "composed");
  const rejecting = cc.risky.filter((x) => !isPcr(x));
  const pcr = cc.risky.filter(isPcr);
  const where: Where = cc.where ?? "section";
  if (rejecting.length && !cc.effortNone) return plan(false, [], [blockedParamsStep(p, rejecting, where, where === "file" && /[A-Z]/.test(rejecting[0]!))]);
  const advice = pcr.length ? [pcrStep(p, p.start, where, pcr[0]!)] : [];
  if (cc.effortNone && p.target.luna) return plan(true, [swapEdit(p)], advice);
  return swapOnlyPlan(p, advice);
}

export function planGeneric(modelish: boolean, risky: string[], p: PlanCtx, composed = false): Plan {
  return planConfig({ comment: false, modelish, azureKey: false, risky, effortNone: false, where: "file", composed }, p);
}
