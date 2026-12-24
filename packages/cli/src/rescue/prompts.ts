// Prompt files and saved-answer files for `breakdate rescue`. Both are JSON Lines.
import { createHash } from "node:crypto";

/** Chat Completions parameters a prompt line may set, at the top level or under "params". */
export const CHAT_PARAMS = [
  "temperature",
  "top_p",
  "max_tokens",
  "max_completion_tokens",
  "seed",
  "stop",
  "response_format",
  "tools",
  "tool_choice",
  "parallel_tool_calls",
  "frequency_penalty",
  "presence_penalty",
  "logit_bias",
  "logprobs",
  "top_logprobs",
  "n",
  "user",
  "metadata",
  "store",
  "service_tier",
] as const;

const KNOWN_TOP = new Set<string>(["messages", "params", "id", "model", ...CHAT_PARAMS]);
/** Keys that would change an object's prototype instead of setting a request parameter. */
const UNSAFE_KEYS = new Set(["__proto__", "constructor", "prototype"]);

export interface PromptLine {
  /** 1-based line number in the prompts file. */
  line: number;
  id?: string | number;
  messages: unknown[];
  params: Record<string, unknown>;
  /** sha256 of the model, messages and params. Used to resume. */
  key: string;
}

export interface PromptFile {
  prompts: PromptLine[];
  problems: string[];
  duplicates: number;
}

/** JSON with object keys sorted, so equal inputs hash the same. */
export function canonicalJson(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(canonicalJson).join(",")}]`;
  if (v && typeof v === "object") {
    const o = v as Record<string, unknown>;
    return `{${Object.keys(o)
      .filter((k) => o[k] !== undefined)
      .sort()
      .map((k) => `${JSON.stringify(k)}:${canonicalJson(o[k])}`)
      .join(",")}}`;
  }
  return JSON.stringify(v ?? null);
}

export function promptKey(model: string, messages: unknown[], params: Record<string, unknown>): string {
  return createHash("sha256").update(canonicalJson({ model, messages, params })).digest("hex");
}

function isObj(v: unknown): v is Record<string, unknown> {
  return !!v && typeof v === "object" && !Array.isArray(v);
}

/**
 * Parse a prompts file. Each non-blank line is {"messages": [...], "params": {...}, "id": "..."}.
 * Chat parameters may also sit at the top level. "stream" is not allowed. "model" is ignored: --model wins.
 */
export function parsePrompts(text: string, model: string): PromptFile {
  const prompts: PromptLine[] = [];
  const problems: string[] = [];
  const seen = new Set<string>();
  let duplicates = 0;
  const lines = text.replace(/^\uFEFF/, "").split(/\r?\n/);
  lines.forEach((raw, i) => {
    const n = i + 1;
    if (!raw.trim()) return;
    let v: unknown;
    try {
      v = JSON.parse(raw);
    } catch {
      problems.push(`line ${n}: not valid JSON`);
      return;
    }
    if (Array.isArray(v)) v = { messages: v };
    if (!isObj(v)) {
      problems.push(`line ${n}: expected an object with "messages"`);
      return;
    }
    const messages = v.messages;
    if (!Array.isArray(messages) || messages.length === 0) {
      problems.push(`line ${n}: "messages" must be a non-empty list`);
      return;
    }
    const bad = messages.findIndex((m) => !isObj(m) || typeof m.role !== "string");
    if (bad >= 0) {
      problems.push(`line ${n}: message ${bad + 1} needs a "role"`);
      return;
    }
    if (v.params !== undefined && !isObj(v.params)) {
      problems.push(`line ${n}: "params" must be an object`);
      return;
    }
    // Build params from own keys into an object with no prototype. JSON.parse keeps "__proto__" as an own key,
    // and Object.assign would turn it into a prototype that the cost estimate reads but the request never sends.
    const params: Record<string, unknown> = Object.create(null);
    for (const k of CHAT_PARAMS) if (Object.hasOwn(v, k) && v[k] !== undefined) params[k] = v[k];
    const given = (v.params as Record<string, unknown> | undefined) ?? {};
    const unsafe = Object.keys(given).filter((k) => UNSAFE_KEYS.has(k));
    if (unsafe.length) {
      problems.push(`line ${n}: "params" cannot have ${unsafe.map((k) => `"${k}"`).join(", ")}`);
      return;
    }
    for (const [k, x] of Object.entries(given)) params[k] = x;
    if ("stream" in v || "stream" in params) {
      problems.push(`line ${n}: "stream" is not supported. Remove it`);
      return;
    }
    const unknown = Object.keys(v).filter((k) => !KNOWN_TOP.has(k));
    if (unknown.length) {
      problems.push(`line ${n}: unknown field ${unknown.map((k) => `"${k}"`).join(", ")} (put request settings under "params")`);
      return;
    }
    delete params.model;
    const key = promptKey(model, messages, params);
    if (seen.has(key)) {
      duplicates++;
      return;
    }
    seen.add(key);
    const p: PromptLine = { line: n, messages, params, key };
    if (typeof v.id === "string" || typeof v.id === "number") p.id = v.id;
    prompts.push(p);
  });
  return { prompts, problems, duplicates };
}

export interface SavedRecord {
  key: string;
  line?: number;
  id?: string | number;
  model: string;
  request: { messages: unknown[]; params: Record<string, unknown> };
  output: Record<string, unknown> | null;
  choices?: unknown[];
  finish_reason: string | null;
  usage: Record<string, unknown> | null;
  latency_ms: number;
  params: Record<string, unknown>;
  response: { id: string | null; model: string | null; created: number | null; system_fingerprint: string | null };
  request_id: string | null;
  attempts: number;
  saved_at: string;
  tool: string;
}

/** Read a saved-answers file. Lines that are not complete records (a cut-off last line, say) are counted and skipped. */
export function parseSaved(text: string): { records: SavedRecord[]; bad: number } {
  const records: SavedRecord[] = [];
  let bad = 0;
  for (const raw of text.split(/\r?\n/)) {
    if (!raw.trim()) continue;
    try {
      const v = JSON.parse(raw);
      if (isObj(v) && typeof v.key === "string" && isObj(v.request) && "output" in v) records.push(v as unknown as SavedRecord);
      else bad++;
    } catch {
      bad++;
    }
  }
  return { records, bad };
}

/** Rough input token count: 4 characters per token plus 4 per message. Labelled as an estimate everywhere. */
export function estimateTokens(messages: unknown[], params: Record<string, unknown>): number {
  let chars = 0;
  const count = (v: unknown): void => {
    if (typeof v === "string") chars += v.length;
    else if (Array.isArray(v)) v.forEach(count);
    else if (isObj(v)) {
      for (const [k, x] of Object.entries(v)) {
        if (k === "image_url" || k === "input_audio" || k === "file") continue;
        count(x);
      }
    }
  };
  count(messages);
  if (params.tools) count(params.tools);
  return Math.ceil(chars / 4) + 4 * messages.length + 3;
}
