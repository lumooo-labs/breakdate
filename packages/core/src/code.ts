// Call-site location for Python and JS/TS. Given the offset of a model ID inside a string literal,
// work out what the literal is: the model argument of an OpenAI SDK call, a framework model setting,
// a raw HTTP body, a variable that feeds a call, or something else.
import { callsProvider } from "./kinds.js";
import { type Bracket, type Lexed, type StrTok, isIdentChar, lex } from "./lex.js";
import { RISKY_PARAMS, type RiskRule } from "./rules.js";
import { sqlDefaultAt, sqlDefaults } from "./sql.js";

export type Lang = "python" | "js";

export interface Entry {
  /** trimmed segment range */
  start: number;
  end: number;
  /** position of the comma after this entry, or -1 */
  comma: number;
  kind: "kw" | "pos" | "spread" | "key" | "shorthand";
  key?: string;
  keyStart?: number;
  valueStart: number;
  valueEnd: number;
  index: number;
}

export interface Container {
  br: Bracket;
  entries: Entry[];
}

export type CallKind =
  | "openai-chat"
  | "openai-responses"
  | "framework-chat"
  | "framework-responses"
  | "raw-chat"
  | "raw-responses"
  | "unknown";

export interface Call {
  kind: CallKind;
  container: Container;
  /** the entry that holds the model */
  model?: Entry;
  label: string;
}

/**
 * Literals that name a model but are not a model setting Breakdate may change:
 * fine-tuning jobs, the Assistants API and other endpoints gpt-6-luna does not support, tokenizer lookups,
 * test assertions, eval graders, data tables (prices, results, metadata), name checks, documentation links,
 * type-level lists of accepted names (Python Literal[...], TypeScript and Flow string-literal unions) and saved
 * API responses (an object whose `object` field names a response type).
 */
export type Special =
  | "fine-tuning"
  | "assistants"
  | "endpoint"
  | "tokenizer"
  | "assert"
  | "grader"
  | "data"
  | "name-check"
  | "link"
  | "prose"
  | "table"
  | "type-list"
  | "response"
  | "catalog"
  | "label"
  | "recording"
  | "history"
  | "datafile"
  | "image"
  | "patch"
  | "example"
  | "generated"
  | "lookup"
  | "telemetry"
  | "type-check"
  | "deployed"
  | "mock";

/** Special roles that only change the severity to info: the line keeps working on the date. */
export const INFO_SPECIALS: ReadonlySet<Special> = new Set<Special>([
  "tokenizer",
  "name-check",
  "link",
  "prose",
  "table",
  "type-list",
  "response",
  "catalog",
  "label",
  "recording",
  "history",
  "datafile",
  "image",
  "patch",
  "example",
  "generated",
  "lookup",
  "telemetry",
  "deployed",
  "type-check",
  "mock",
]);

/** Special roles that never make a generic ID (tts, o1, whisper) a model setting. */
const WEAK_SPECIALS: ReadonlySet<Special> = new Set<Special>([...INFO_SPECIALS].filter((x) => x !== "tokenizer").concat(["data"]));

/** An environment variable a model literal is the default for: process.env.X ?? "gpt-4o", os.getenv("X", "gpt-4o"). */
export interface EnvSource {
  /** the variable name when the code names it, e.g. "OPENAI_MODEL" */
  name?: string;
}

/** How a model literal sits in its value: the default for an environment variable, or for some other value. */
interface Backing {
  /** set when the literal is only used if an environment variable is not set */
  env?: EnvSource;
  /** the literal is a fallback for another value: `x or "gpt-4o"`, `x ?? "gpt-4o"`, a getter default */
  fallback?: boolean;
}

export type Role =
  | { t: "comment" }
  | { t: "bare" }
  | { t: "other" }
  | { t: "special"; why: Special; label?: string }
  | ({ t: "modelish"; name?: string; scope?: [number, number]; aiSdk?: boolean } & Backing)
  | ({ t: "sdk"; call: Call } & Backing)
  | ({ t: "call"; call: Call } & Backing)
  | ({
      t: "var";
      name: string;
      namePos: number;
      exported: boolean;
      calls: Call[];
      otherUses: number;
    } & Backing);

/** Reads of an environment variable. The first capture group that matched is the variable name. */
const ENV_READS: RegExp[] = [
  /\bprocess\s*\.\s*env\b\s*(?:\.\s*([A-Za-z_$][\w$]*)|\[\s*["'`]([^"'`\s]+)["'`]\s*\])?/,
  /\bimport\s*\.\s*meta\s*\.\s*env\b\s*(?:\.\s*([A-Za-z_$][\w$]*))?/,
  /\bDeno\s*\.\s*env\s*\.\s*get\s*\(\s*(?:["'`]([^"'`\s]+)["'`])?/,
  /\bBun\s*\.\s*env\b\s*(?:\.\s*([A-Za-z_$][\w$]*))?/,
  /(?<![\w$.])(?:os\s*\.\s*)?getenv\s*\(\s*(?:["']([^"'\s]+)["'])?/,
  /(?<![\w$.])(?:os\s*\.\s*)?environ\s*(?:\.\s*get\s*\(\s*(?:["']([^"'\s]+)["'])?|\[\s*(?:["']([^"'\s]+)["'])?)/,
  // environs and django-environ: env("X", default=...), env.str("X", "...")
  /(?<![\w$.])env\s*(?:\.\s*(?:str|get)\s*)?\(\s*(?:["']([^"'\s]+)["'])?/,
  // env bindings with upper-case names: env.OPENAI_MODEL (Workers), c.env.OPENAI_MODEL (Hono)
  /(?<![\w$])env\s*\.\s*([A-Z][A-Z0-9_]*)(?![\w$])/,
];

/** The first environment read in code text, or null. */
export function envRead(code: string): EnvSource | null {
  let best: RegExpExecArray | null = null;
  for (const re of ENV_READS) {
    const m = re.exec(code);
    if (m && (!best || m.index < best.index)) best = m;
  }
  if (!best) return null;
  const name = best.slice(1).find((g) => g !== undefined);
  return name ? { name } : {};
}

/**
 * Given the code before a model literal inside its value, say what backs the literal: `env ?? "lit"`,
 * `env || "lit"`, `env or "lit"`, `env ? env : "lit"`, `env if env else "lit"`, or a getter default
 * (`os.getenv("X", "lit")`). A literal picked by a condition on the environment (`NODE_ENV === "x" ? "a" : "b"`)
 * is not backed by it.
 */
export function backingOf(prev: string): Backing {
  const p = prev.replace(/\s+$/, "");
  let src: string | null = null;
  let fallback = false;
  let m: RegExpExecArray | null;
  if ((m = /^([\s\S]*?)(?:\?\?|\|\||(?<![\w$])or)$/.exec(p))) {
    src = m[1]!;
    fallback = true;
  } else if (/(?:,|(?<![\w$])default\s*=)$/.test(p)) {
    src = p;
    fallback = true;
  } else if (/(?<![\w$])else$/.test(p) && (m = /^([\s\S]*?)(?<![\w$])if(?![\w$])[\s\S]*(?<![\w$])else$/.exec(p))) {
    // `x if cond else "gpt-4o"`: the literal is used only when the condition is false.
    src = m[1]!;
    fallback = !isLiteralText(src);
  } else if ((m = /\?(?![?.])([^?]*):$/.exec(p))) {
    // `cond ? x : "gpt-4o"`
    src = m[1]!;
    fallback = !isLiteralText(src);
  }
  const env = src === null ? null : envRead(src);
  const out: Backing = {};
  if (env) out.env = env;
  if (fallback) out.fallback = true;
  return out;
}

/** A plain string literal, or an empty value (None, null, undefined): not another source for the model. */
export function isLiteralText(s: string): boolean {
  const v = s.trim().replace(/\s+(?:as\s+const|satisfies\s+[\w$.]+)$/, "");
  if (v.includes("${")) return false;
  return /^[rRuU]?(["'`])[^"'`\\]*\1$/.test(v) || /^(?:None|null|undefined)$/.test(v);
}

function isTokenCode(c: number): boolean {
  return (c >= 48 && c <= 57) || (c >= 65 && c <= 90) || (c >= 97 && c <= 122) || c === 45 || c === 46 || c === 95;
}

/** Text right before a model ID that makes it a setting even inside a sentence: "model: ", "--model ", "-m ". */
export const SETTING_CUE = /(?:model|engine|deployment|llm)["']?\s*[=:]\s*["']?$|(?:^|\s)--?m(?:odel)?(?:\s+|=)["']?$/i;

/**
 * True when the model ID at `at` in a string's content sits in a sentence: at least two other words around it
 * and no setting cue right before it ("Use gpt-4o for this task", "Model, e.g. gpt-4o or gpt-4o-mini").
 * Words have letters only: model IDs and paths do not count, so "gpt-4o gpt-4o-mini" is a list, not prose.
 * `ignoreCue` is for text that is a message whatever it says (an error, a warning, help text): a flag written inside
 * it ("Use --model gpt-4o instead") is part of the sentence, not a setting.
 */
export function isProseAround(content: string, at: number, ignoreCue = false): boolean {
  let e = at;
  // A fine-tune ID ("ft:gpt-4o-mini:acme::id") is one word, colons included.
  const ft = content.startsWith("ft:", at);
  while (e < content.length && (isTokenCode(content.charCodeAt(e)) || (ft && content.charCodeAt(e) === 58))) e++;
  const before = content.slice(Math.max(0, at - 160), at);
  const after = content.slice(e, e + 160);
  let cue = !ignoreCue && SETTING_CUE.test(before);
  // A provider prefix joined to the ID ("openai/gpt-4o-mini" in "e.g. openai/gpt-4o-mini") is part of the word.
  const pm = /(?:^|[\s("'`*,\u201c])((?:openai|anthropic|azure|google|gemini|vertex_ai|bedrock|mistral|groq|ollama|deepseek|xai|together_ai|openrouter|cohere)[/:])$/i.exec(before);
  if (pm) {
    at -= pm[1]!.length;
    cue ||= !ignoreCue && SETTING_CUE.test(content.slice(Math.max(0, at - 160), at));
  }
  // The ID stands as a word: "models/gpt-4o" or "openai:gpt-4o" is a path or a provider prefix, not prose.
  const prev = at > 0 ? content[at - 1]! : " ";
  // An escaped quote after the ID (\`gpt-4o\` in a template literal) is a quote.
  const next = e < content.length ? (content[e] === "\\" && /["'`]/.test(content[e + 1] ?? "") ? content[e + 1]! : content[e]!) : " ";
  // Full-width brackets and punctuation in Chinese, Japanese and Korean text count like their ASCII forms.
  if (!/[\s("'`*,\u201c\uff08\uff1a\uff0c\u3001\u300c\u300e\u3010]/.test(prev) || !/[\s)"'`*\u201d,.;:!?\uff09\uff0c\u3002\u3001\u300d\u300f\u3011\uff1b\uff01\uff1f]/.test(next)) return false;
  let text = `${before} ${after}`;
  if (cue) {
    // A setting cue keeps the ID a setting, unless it is code quoted inside a sentence ("Pass a Pydantic AI model
    // string: llm='openai:gpt-4o'."): the ID sits in its own quotes, the string is not a JSON body, and three words
    // stand outside every quoted part.
    if (!/["'`]/.test(prev) || next !== prev || /^\s*[{[]/.test(content)) return false;
    text = `${before.replace(/(["'`])[^"'`]*\1/g, " ")} ${after.replace(/(["'`])[^"'`]*\1/g, " ")}`;
  }
  const need = cue ? 3 : 2;
  let words = 0;
  for (const w of text.split(/\s+/)) {
    if (!w) continue;
    // Chinese, Japanese, Korean and Thai run without spaces: two or more of their letters count as a word, four or
    // more as two.
    const cjk = /[^\x00-\x7f]/.test(w) ? (w.match(/[\p{sc=Han}\p{sc=Hiragana}\p{sc=Katakana}\p{sc=Hangul}\p{sc=Thai}]/gu)?.length ?? 0) : 0;
    if (cjk >= 2) words += cjk >= 4 ? 2 : 1;
    else if (/^[A-Za-z'(][A-Za-z'.,;:!?()]*$/.test(w) && /[A-Za-z].*[A-Za-z]/.test(w)) words++;
    // Words in other spaced scripts (Cyrillic, Greek, Arabic, accented Latin) count one each.
    else if (/[^\x00-\x7f]/.test(w) && /^[\p{L}\p{M}'(][\p{L}\p{M}'.,;:!?()]*$/u.test(w) && /\p{L}\p{M}*\p{L}/u.test(w)) words++;
    if (words >= need) return true;
  }
  return false;
}

const MODEL_NAME = /model|engine|deploy|llm/i;
/** Names of folders, files and URLs: WHISPER_MODEL_DIR, model_path, modelUrl. Their values are never model IDs. */
const PATH_NAME = /(?:^|_)(?:DIR|PATH|FILE|FOLDER|URL|dir|path|file|folder|url)$|[a-z0-9](?:Dir|Path|File|Folder|Url)$/;

/** The model that answered, in a record of it: model_used, modelUsed, answered_by_model. */
const USED_MODEL_KEY = /^(?:model_?used|used_?model|modelUsed|usedModel)$/;

/** The `model` of a call or object that also names its Azure deployment. The deployment name is what is sent. */
function besideDeployment(e: Entry, entries: readonly Entry[]): boolean {
  return /^(?:model|model_?name|modelName)$/.test(e.key ?? "") && entries.some((x) => x !== e && /^azure_?deployment(?:_?name)?$|^azureDeployment(?:Name)?$|^azureOpenAIApiDeploymentName$/i.test(x.key ?? ""));
}

/** True when the role is clearly a model setting (used to gate generic IDs like "tts" or "o1"). */
export function isStrongRole(role: Role): boolean {
  switch (role.t) {
    case "sdk":
      return true;
    case "call":
      return role.call.kind !== "unknown" || MODEL_NAME.test(role.call.model?.key ?? "") || PY_MODEL_CLASS.test(role.call.label);
    case "var":
      return !PATH_NAME.test(role.name);
    case "modelish":
      return role.name === undefined || (MODEL_NAME.test(role.name) && !PATH_NAME.test(role.name));
    case "special":
      return !WEAK_SPECIALS.has(role.why);
    default:
      return false;
  }
}

const TOKENIZER_CALLEE =
  /(?:^|\.)_?(?:encoding_for_model|encoding_name_for_model|encodingForModel|getEncodingNameForModel|get_encoding_for_model)$/;
const TOKENIZER_USE = "_?(?:encoding_for_model|encoding_name_for_model|encodingForModel|getEncodingNameForModel|get_encoding_for_model)";
/**
 * Functions that count tokens or look up a token limit, by name: count_tokens, count_text_tokens, estimateTokenCount,
 * token_limit, num_tokens_from_messages. They work offline, unless they call the provider's own counting endpoint.
 */
const TOKEN_COUNT_FN =
  /^_*(?:(?:count|estimate|num|calculate|calc|measure|get_num|approx\w*)_(?:\w+_)?tokens?(?:_\w+)?|(?:\w+_)?tokens?_(?:count|counter|counts|limit|limits|estimate|length)(?:_\w+)?|(?:count|estimate|num|calculate|measure|getNum)(?:[A-Z]\w*)?Tokens?(?:[A-Z]\w*)?|tokenCount\w*|tokenLimit\w*)$/;
/** The provider's own token counting endpoints: client.messages.count_tokens, client.models.count_tokens, countTokens. */
const TOKEN_COUNT_API = /(?:messages|models|client|beta|genai|anthropic|aio)\s*\.\s*(?:count_tokens|countTokens)\s*\(/;
/**
 * Calls that send an event to analytics or telemetry: posthog.capture, captureTaskCreated, trackEvent, analytics.track,
 * recordUsageEvent. A model named in one is a property of the event.
 */
const EVENT_CALLEE =
  /(?:^|\.)(?:capture|track|identify)(?:[A-Z_]\w*)?$|(?:^|\.)(?:log|record|emit|report|send|publish)_?(?:[A-Za-z]*_?)(?:[eE]vent|[tT]elemetry|[aA]nalytics|[mM]etric|[uU]sage)s?$/;
const ASSERT_CALLEE =
  /(?:^|\.)(?:assert_called_with|assert_called_once_with|assert_any_call|assert_has_calls|toHaveBeenCalledWith|toBeCalledWith|toHaveBeenLastCalledWith|lastCalledWith|toHaveBeenNthCalledWith|nthCalledWith|calledWith|calledWithMatch|calledOnceWith|calledOnceWithExactly|calledWithExactly)$/;
const NAME_CHECK_CALLEE =
  /(?:^|\.)(?:startswith|endswith|startsWith|endsWith|includes|indexOf|lastIndexOf|find|rfind|count|search|match|fullmatch|test|RegExp)$|(?:^|\.)(?:re|regex)\.(?:compile|sub|subn|split|findall|finditer)$/;
/** Keys and keyword names that hold text shown to people. */
const LABEL_KEY =
  /^(?:label|label_?name|labelName|display_?name|displayName|title|description|placeholder|tooltip|help_?text|helpText|hint|caption|examples?|samples?|suggestions?|[\w-]*_placeholder|[\w-]*[a-z]Placeholder)$/;
/** Keys and keyword names whose value is a message for people: errors, warnings, help and descriptions. */
const MESSAGE_KEY =
  /^(?:description|desc|help|help_?text|helpText|detail|usage|message|msg|error|error_?message|errorMessage|warning|hint|reason|summary|long_?description|longDescription|short_?description|shortDescription)$/;
/** Calls whose arguments are messages for people: warnings, logs, exits, and errors built to be raised or thrown. */
const MESSAGE_CALLEE =
  /(?:^|\.)(?:warn|warning|error|exception|critical|fatal|info|debug|log|_die|die|abort|fail|exit|panic|bail|throw|print|echo)$|(?:^|\.)(?:[A-Z]\w*)?(?:Error|Exception|Warning)$/;
/** Keys that hold sample values for documentation: examples, OpenAPI code samples and request or response examples. */
const EXAMPLE_KEY =
  /^(?:examples?|samples?|suggestions?|x-code-?samples|code_?samples|codeSamples|request_?examples?|requestExamples?|response_?examples?|responseExamples?)$/i;
/** Calls that attach an example to an API schema (zod-openapi and similar helpers): their arguments are docs. */
const EXAMPLE_CALLEE = /(?:^|\.)(?:example|examples|requestExample|responseExample|withExample|openapiExample)$/;
/** JSON schema keys whose list holds the accepted values, not the value a call uses. */
const SCHEMA_LIST_KEY = /^(?:enum|discriminator_?values|discriminatorValues|x-enum\w*|allowed_?values|allowedValues|choices)$/;

/** Text that opens with "e.g.", "i.e." or "Example:": sample text for people, never a working model value. */
export const EXAMPLE_TEXT = /^\s*(?:e\.\s?g\.|eg[.:,]\s|i\.\s?e\.|ex(?:ample)?s?\s*:|for example\b|such as\b)/i;
/** Markup and JSX attributes whose value is shown to people (lower case, any "...placeholder" too). */
const MARKUP_LABEL_ATTR =
  /^(?:placeholder|title|alt|label|tooltip|hint|caption|description|helpertext|helper-text|aria-(?:label|placeholder|description|roledescription|valuetext)|data-(?:tooltip|title|placeholder|label)|[\w-]*placeholder)$/;
/** Calls that translate a message (i18n): t("..."), $t, i18n.t, $i18n.t, intl.formatMessage. */
const I18N_CALLEE = /(?:^|\.)(?:\$?t|\$tc|\$te|tc|formatMessage|translate|\$translate|gettext|ngettext|_t)$|^\$?_$/;
/** Keys under which a request carries model parameters besides its top level. */
const PARAM_WRAPPER_KEY =
  /^(?:extra_?body|extraBody|model_?kwargs|modelKwargs|additional_?kwargs|additionalKwargs|provider_?options|providerOptions|openai|azure|generation_?config|generationConfig|config|configuration|options|params|parameters|settings|default_?params|defaultParams|call_?options|callOptions|invocation_?params|invocationParams)$/;
/** Callees that send a model a request, by name: test_model(llm, name), run_model, chat, complete, generate, invoke. */
const CALLISH = /model|llm|chat|complet|generat|invoke|predict|infer/i;
/** SQL statements in a string: DDL and data changes in either case, SELECT ... FROM in upper case. */
const SQL_UPPER_SELECT = /\bSELECT\b[\s\S]{1,400}?\bFROM\b/;
const SQL_DDL = /\b(?:CREATE\s+(?:OR\s+REPLACE\s+)?(?:TEMP(?:ORARY)?\s+)?TABLE|ALTER\s+TABLE|INSERT\s+INTO|DELETE\s+FROM)\b|\bUPDATE\s+[\w."\x60]+\s+SET\b/i;

/** True when text is SQL: a DDL or data-change statement, or an upper-case SELECT ... FROM. */
export function looksLikeSql(text: string): boolean {
  return SQL_DDL.test(text) || SQL_UPPER_SELECT.test(text);
}

/**
 * The attribute a string is the value of, in markup or JSX: `placeholder="gpt-4o"` or `placeholder={'gpt-4o'}` inside
 * `<input ...>`. Undefined when the string is not an attribute value in a tag. `selected` says the tag also has a
 * selected attribute (the default option of a list).
 */
export function markupAttrAt(L: Lexed, text: string, strStart: number): { attr: string; tag: string; tagStart: number; selected: boolean } | undefined {
  let p = strStart - 1;
  while (p >= 0 && (text.charCodeAt(p) === 32 || text.charCodeAt(p) === 9)) p--;
  if (text.charCodeAt(p) === 123) {
    p--;
    while (p >= 0 && (text.charCodeAt(p) === 32 || text.charCodeAt(p) === 9)) p--;
  }
  if (text.charCodeAt(p) !== 61) return undefined;
  const eq = p;
  let s = eq;
  while (s > 0 && /[\w:@.$-]/.test(text[s - 1]!)) s--;
  if (s === eq || s === 0 || !/\s/.test(text[s - 1]!)) return undefined;
  const attr = text.slice(s, eq);
  const stop = Math.max(0, strStart - 4000);
  for (let k = s - 1; k >= stop; ) {
    const c = text.charCodeAt(k);
    if (c === 34 || c === 39 || c === 96) {
      const st = L.stringAt(k);
      if (!st || st.start >= k) return undefined;
      k = st.start - 1;
      continue;
    }
    if (c === 125) {
      const b = L.brByClose.get(k);
      if (!b) return undefined;
      k = b.open - 1;
      continue;
    }
    // A tag end, a statement end or brackets outside a {...} value: the string is not in a tag.
    if (c === 62 || c === 59 || c === 40 || c === 41 || c === 91 || c === 93 || c === 123) return undefined;
    if (c === 60) {
      const m = /^<([A-Za-z][\w.:-]*)\s/.exec(text.slice(k, k + 80));
      if (!m) return undefined;
      return { attr, tag: m[1]!, tagStart: k, selected: tagHasSelected(L, text, strStart) };
    }
    k--;
  }
  return undefined;
}

/** True when the tag that holds the attribute value at strStart has a `selected` attribute (not selected={false}). */
function tagHasSelected(L: Lexed, text: string, strStart: number): boolean {
  const st = L.stringAt(strStart);
  let k = st ? st.end : strStart + 1;
  const stop = Math.min(text.length, k + 2000);
  let tail = "";
  while (k < stop) {
    const c = text.charCodeAt(k);
    if (c === 62) break;
    const s2 = c === 34 || c === 39 || c === 96 ? L.strByStart.get(k) : undefined;
    if (s2) {
      tail += " ";
      k = s2.end;
      continue;
    }
    const b = c === 123 ? L.brByOpen.get(k) : undefined;
    if (b && b.close > k) {
      tail += /^\{\s*false\s*\}$/.test(text.slice(b.open, b.close + 1)) ? "{false}" : "{}";
      k = b.close + 1;
      continue;
    }
    tail += text[k];
    k++;
  }
  const head = text.slice(Math.max(0, text.lastIndexOf("<", strStart)), strStart);
  return /(?:^|\s)selected(?!\s*=\s*\{false\})(?=[\s/=]|$)/.test(`${head} ${tail}`);
}

/** The <select> or <datalist> still open before pos (an <option> there is an item of an option list), or undefined. */
function openOptionList(text: string, pos: number): { kind: "select" | "datalist"; open: number } | undefined {
  const from = Math.max(0, pos - 20000);
  const head = text.slice(from, pos).toLowerCase();
  const sel = head.lastIndexOf("<select");
  const dl = head.lastIndexOf("<datalist");
  const open = Math.max(sel, dl);
  const close = Math.max(head.lastIndexOf("</select"), head.lastIndexOf("</datalist"));
  if (open < 0 || open <= close) return undefined;
  return { kind: open === sel ? "select" : "datalist", open: from + open };
}

/**
 * The option at tagStart is the first of a <select> that marks no option selected and sets no value itself: the
 * browser selects it by default, so it is the default choice.
 */
function firstOptionDefault(text: string, open: number, tagStart: number): boolean {
  const tagEnd = text.indexOf(">", open);
  if (tagEnd < 0 || tagEnd > tagStart) return false;
  if (/\s(?:value|defaultValue|v-model|bind:value|:value|ng-model|\[\(ngModel\)\])\s*=/.test(text.slice(open, tagEnd))) return false;
  if (/<option\b/i.test(text.slice(tagEnd, tagStart))) return false;
  const close = text.toLowerCase().indexOf("</select", tagStart);
  const body = text.slice(tagEnd, close < 0 ? Math.min(text.length, tagStart + 20000) : close);
  return !/<option\b[^>]*\sselected\b/i.test(body);
}

/**
 * What a markup or JSX attribute value is: display text (placeholder, title, alt, aria-label) or an item of an option
 * list (<option value> in a <select> or <datalist>), unless it is the default: the selected option, or the first one of
 * a <select> that selects nothing and sets no value. Undefined for anything else.
 */
export function markupRole(L: Lexed, text: string, strStart: number): "label" | "catalog" | undefined {
  const a = markupAttrAt(L, text, strStart);
  if (!a) return undefined;
  const attr = a.attr.replace(/^(?:v-bind)?:/, "").toLowerCase();
  if (MARKUP_LABEL_ATTR.test(attr)) return "label";
  if (attr === "value" && a.tag.toLowerCase() === "option" && !a.selected) {
    const list = openOptionList(text, a.tagStart);
    if (!list || (list.kind === "select" && firstOptionDefault(text, list.open, a.tagStart))) return undefined;
    return "catalog";
  }
  return undefined;
}

/**
 * True when pos sits in an object literal given to a translation call after its message: t('Use {{model}}',
 * { model: 'gpt-4o' }). The values fill in the text shown to people.
 */
export function i18nValueAt(L: Lexed, text: string, pos: number): boolean {
  for (let b = L.enclosing(pos), depth = 0; b && depth < 3; b = b.parent ?? undefined, depth++) {
    if (b.ch !== "{") continue;
    const call = b.parent;
    if (!call || call.ch !== "(") return false;
    const before = text.slice(Math.max(0, call.open - 120), call.open);
    const m = /((?:[\w$]+\s*\.\s*)*\$?[\w$]+)\s*$/.exec(before);
    if (!m || !I18N_CALLEE.test(m[1]!.replace(/\s+/g, ""))) return false;
    const first = L.skipTrivia(call.open + 1, call.close);
    const msg = L.strByStart.get(first);
    return !!msg && msg.q !== "/" && msg.end <= b.open;
  }
  return false;
}

/** Keys of a catalog entry that point at the model it describes. */
const ENTRY_ID_KEY = /^(?:name|id|value|key|slug|model_?id|modelId|model_?name|modelName|actual_?name|actualName|api_?name|apiName)$/;
/** Keys that hold the name of the field a condition reads: { field: "model", value: "dall-e-3" }. */
const CONDITION_FIELD_KEY = /^(?:field|field_?name|fieldName|field_?id|fieldId|column|property|attribute|fact|operand|depends_?on|dependsOn|watch)$/;
/** Keys that hold the value a condition compares with. */
const CONDITION_VALUE_KEY = /^(?:values?|equals|eq|is|in|not|not_?equals|notEquals|neq|contains|one_?of|oneOf)$/;
/** Names of tokenizer settings: TIKTOKEN_MODEL_NAME, tokenizer_model, tokenizerModel. They pick an encoding, offline. */
const TOKENIZER_NAME = /tiktoken|tokeni[sz]er/i;
/** Classes that count tokens: TiktokenTokenizer("gpt-4o"), OpenAITokenCounter(model="gpt-4o"). */
const TOKENIZER_CLASS = /(?:^|\.)(?:[A-Z]\w*)?(?:Tokeni[sz]er|TokenCounter|Tiktoken\w*)$/;
/** Names of constants that hold the start or the pattern of a model name: O3_MODEL_PREFIX, modelPattern. */
const PATTERN_NAME = /(?:^|_)(?:PREFIX(?:ES)?|SUFFIX(?:ES)?|PATTERNS?|REGEX|prefix(?:es)?|suffix(?:es)?|patterns?|regex)$|[a-z0-9](?:Prefix(?:es)?|Suffix(?:es)?|Patterns?|Regex)$/;
/** A model shown with its maker's name ("OpenAI o1", "Google Gemini"): an ID has no spaces, so it is display text. */
const VENDOR_LABEL = /^(?:Azure |Microsoft )?(?:OpenAI|Open AI|ChatGPT|Google|Anthropic|Azure|Microsoft|Meta|Mistral(?: AI)?|DeepSeek|xAI|Cohere|AWS|Amazon|Groq)(?:['\u2019]s)? [\w.-]+(?: \([^()]*\))?$/;

/** Text in a string that shows a model: markup built in code (placeholder="e.g. gpt-4o"), a trace step ("chat gpt-5"). */
const MARKUP_ATTR_TEXT = /\s(?:placeholder|title|alt|aria-label)\s*=\s*\\?["'][^"'<>]*$/i;
const SPAN_NAME = /^(?:chat|embeddings|text_completion|generate_content|invoke_agent) [\w./:@-]+$/;

/** True for text written for people that is not a sentence: a maker's name and a model, a trace step, a markup attribute. */
export function displayText(content: string, at: number): boolean {
  return VENDOR_LABEL.test(content) || SPAN_NAME.test(content) || MARKUP_ATTR_TEXT.test(content.slice(Math.max(0, at - 200), at));
}

/** A path of a file in a folder named after a model ("reports/gpt-5-nano/report.jsonl"). */
const FILE_PATH = /^[\w./ -]*\/[\w.-]+\.(?:jsonl?|csv|tsv|txt|md|mdx|html?|ya?ml|png|jpe?g|svg|webp|pdf|parquet|log|pkl|zip)$/;

/**
 * A path of a web page on the app's own site that names a model ("/models/openai/gpt-5", "/compare/gpt-5-vs-x",
 * `${DOCS_URL}/models/gpt-5`): a link. API routes (/v1/..., /openai/deployments/..., /models/<id>, "...:generate") are
 * not.
 */
function sitePath(content: string): boolean {
  if (FILE_PATH.test(content)) return true;
  if (/[\s:*]/.test(content.replace(/^\$\{[^}]*\}/, "")) || content.length > 300) return false;
  if (/^\$\{[^}]*(?:DOCS?|SITE|WEB|HOME|docs?|site|Docs?|Site)[^}]*\}\//.test(content)) return true;
  return /^\/[\w-]+\/[\w-]/.test(content) && !/^\/(?:v\d|openai\/|api\/|ai\/run|models\/[^/]+$|model\/)|\/(?:v\d\w*|deployments|engines|completions|invoke|converse)(?:\/|$)/.test(content);
}
/** Keys that describe a model in a catalog (metadata), not a request. */
const META_KEY =
  /^(?:display_?name|displayName|label|label_?name|labelName|title|description|context_?(?:window|length)|contextWindow|contextLength|max_?input_?tokens|maxInputTokens|input_?(?:price|cost)s?|output_?(?:price|cost)s?|inputPrice|outputPrice|pricing|prices?|costs?|family|status|deprecated|deprecation_?date|deprecationDate|release_?date|releaseDate|knowledge_?cutoff|knowledgeCutoff|capabilities|modalities|owned_?by|ownedBy|documented|image|reasoning_?efforts|reasoningEfforts|abilities|supports_\w+|supports[A-Z]\w*|provider_?name|providerName)$/;
/** Keys only a request has. */
const REQUEST_KEY =
  /^(?:messages|input|prompt|temperature|top_p|topP|tools|stream|max_tokens|maxTokens|max_output_tokens|maxOutputTokens|max_completion_tokens|response_format|responseFormat|instructions|system|system_?(?:prompt|message)|systemPrompt|systemMessage|stop|seed|n)$/;
/** Output limits: a request sets one, and a model catalog lists one next to the context window. */
const LIMIT_KEY = /^(?:max_tokens|maxTokens|max_output_tokens|maxOutputTokens|max_completion_tokens)$/;
/** Keys only a catalog entry has: the context window and the prices. */
const CATALOG_ONLY_KEY = /^(?:context_?(?:window|length)|contextWindow|contextLength|pricing|prices?)$/;

/**
 * True when the keys hold one only a request has. An output limit next to a context window or a price describes a model
 * ({ id, name, contextWindow, maxTokens, pricing }), so it does not count, unless the entry sets `model` (a client or a
 * user's config: OpenAI(model=..., context_window=..., max_tokens=...)).
 */
function hasRequestKey(entries: readonly Entry[]): boolean {
  const keys = entries.map((x) => x.key).filter((x): x is string => x !== undefined);
  const describes = keys.some((k) => CATALOG_ONLY_KEY.test(k)) && !keys.some((k) => /^(?:model|modelName|model_name)$/.test(k));
  return keys.some((k) => REQUEST_KEY.test(k) && !(describes && LIMIT_KEY.test(k)));
}

/** Names of variables and keys that hold lists of known names rather than one setting. */
const CATALOG_NAME =
  /models$|(?:^|_)(?:models|prefixes|patterns|aliases|catalog|registry|retired|deprecated|legacy|supported|known|allowed)(?:_|$)/i;
/** Schema helpers whose list argument holds the accepted values: z.enum, nativeEnum, yup oneOf, Type.Union. */
const SCHEMA_ENUM_CALLEE = /(?:^|\.)(?:enum|nativeEnum|picklist|oneOf|isIn|literal|union|Union|Enum|StringEnum)$/;
/** Calls that only turn a list into another collection. */
const COLLECTION_CALLEE = /^(?:set|frozenset|tuple|list|sorted|Set|Object\.freeze|new\s*Set|Array\.from|ReadonlySet)$/;
/** A string that names a model maker's model, for keys and values of alias maps ("gpt-4o-latest": "gpt-4o"). */
const MODEL_LIKE =
  /^(?:[\w.-]+[/:])?(?:ft:)?(?:gpt|o\d|chatgpt|text-|textembedding|embedding|davinci|babbage|curie|claude|gemini|gemma|imagen|veo|chat-bison|llama|meta-llama|mistral|mixtral|codestral|pixtral|ministral|magistral|devstral|command|deepseek|grok|qwen|phi|dall-e|tts|whisper|sora|omni|computer-use|jamba|nova|titan|anthropic\.|amazon\.|cohere)[\w.:@-]*$/i;
/** True when a string is shaped like a model maker's model name ("gemini-3.8-flash", "openai/gpt-4o", "ft:gpt-4o:x"). */
export function looksLikeModelName(s: string): boolean {
  return MODEL_LIKE.test(s) || BEDROCK_LIKE.test(s);
}
/** A Bedrock model ID or inference profile: "meta.llama3-3-70b-instruct-v1:0", "us.anthropic.claude-sonnet-4-6". */
const BEDROCK_LIKE = /^(?:(?:us|eu|ap|apac|jp|au|ca|us-gov|global)\.)?(?:anthropic|amazon|meta|mistral|cohere|ai21|deepseek|qwen|openai|google|nvidia|writer|stability|moonshot|minimax|zai)\.[a-z][\w.:-]*$/;
const DATA_KEY =
  /^(?:prices?|pricing|costs?|(?:input|output|prompt|completion)_?(?:price|cost)s?|\w*_per_(?:1m|1k|million|thousand|mtok|token)s?\w*|accuracy|scores?|latency|metrics?|results?|usage|choices|object|created|created_at|timestamp|elapsed|duration|win_rate|elo|rank)$/i;
const DATA_PARENT_KEY = /^(?:metadata|tags|labels)$/;
/** Hosts that serve model APIs. A model ID in a URL on any other host is a link, not a call. */
const API_HOST =
  /(?:^|\.)(?:api\.openai\.com|azure\.com|googleapis\.com|api\.anthropic\.com|amazonaws\.com|api\.mistral\.ai|openrouter\.ai|api\.together\.xyz|api\.groq\.com|api\.deepseek\.com|localhost|127\.0\.0\.1)(?::\d+)?$/i;

/** Python's typing special form, bare or through its module: Literal, typing.Literal, typing_extensions.Literal, t.Literal. */
const PY_LITERAL = /^(?:[A-Za-z_]\w*\.)?Literal$/;
/** typing.Annotated: items after the first are metadata on a type, never values. */
const PY_ANNOTATED = /^(?:[A-Za-z_]\w*\.)?Annotated$/;
/** Text before `=` that makes it a TypeScript or Flow type alias: `export type ChatModel<T> =`. */
const TS_TYPE_ALIAS = /(?:^|[\s;{}(])(?:export\s+)?(?:declare\s+)?(?:opaque\s+)?type\s+[A-Za-z_$][\w$]*\s*(?:<.*>)?\s*$/;
/** Text before `{` that makes it an interface body: `export interface Params<T> extends Base {`. */
const TS_INTERFACE = /(?:^|[\s;{}])interface\s+[A-Za-z_$][\w$]*\s*(?:<[^{};]*>)?(?:\s+extends\s+[^{};=]+)?\s*$/;

/** A table cell that is never a model setting: a number, a flag, an empty value or a quoted ISO date (or year and month). */
const TABLE_SCALAR =
  /^(?:[-+]?(?:\d[\d_]*(?:\.\d*)?|\.\d+)(?:[eE][-+]?\d+)?|true|false|True|False|null|None|(["'`])\d{4}-\d{2}(?:-\d{2}(?:[T ][\d:.]+Z?)?)?\1)$/;
/** The `object` field of an API response (Chat Completions, Responses, legacy Completions, Realtime). Requests never carry it. */
const RESPONSE_OBJECT = /^(["'`])(?:chat\.completion(?:\.chunk)?|text_completion|response|realtime\.response)\1$/;
/**
 * The same `object` field written inside text: a recorded response body, a printed snapshot or a streamed event
 * ("object": "chat.completion", \"object\":\"response\", object='chat.completion').
 */
export const RESPONSE_TEXT =
  /(?<![\w$])\\?["']?object\\?["']?\s*[:=]\s*\\?["'](?:chat\.completion(?:\.chunk)?|text_completion|response|realtime\.response)\\?["']/;
const NUMBER = /^[-+]?(?:\d[\d_]*(?:\.\d*)?|\.\d+)(?:[eE][-+]?\d+)?$/;
/** Calls that build a lookup table from [key, value] pairs. */
const PAIR_TABLE_CALLEE = /^(?:Map|Object\.fromEntries)$/;

/** OpenAI SDK resources other than Chat Completions and Responses. */
function sdkOther(callee: string): Role | null {
  const t = callee.replace(/\?\./g, ".");
  if (/(?:^|\.)(?:fine_tuning|fineTuning)\.jobs\.\w+$/.test(t) || /(?:^|\.)(?:FineTuningJob|FineTune)\.create$/.test(t)) {
    return { t: "special", why: "fine-tuning" };
  }
  if (/(?:^|\.)(?:assistants|threads)(?:\.runs)?\.\w+$/.test(t) && /(?:^|\.)(?:beta\.)?(?:assistants|threads)\b/.test(t)) {
    return { t: "special", why: "assistants" };
  }
  if (/(?:^|\.)evals\.\w+$/.test(t)) return { t: "special", why: "grader" };
  if (/(?:^|\.)(?:embeddings|Embedding)\.create$/.test(t)) return { t: "special", why: "endpoint", label: "Embeddings" };
  if (/(?:^|\.)images\.\w+$/.test(t)) return { t: "special", why: "endpoint", label: "Images" };
  if (/(?:^|\.)audio\.\w+\.\w+$/.test(t)) return { t: "special", why: "endpoint", label: "Audio" };
  if (/(?:^|\.)moderations\.create$/.test(t)) return { t: "special", why: "endpoint", label: "Moderations" };
  if (/(?:^|\.)(?:completions|Completion)\.create$/.test(t) && !/chat\.completions\.create$/.test(t)) {
    return { t: "special", why: "endpoint", label: "the legacy Completions API" };
  }
  return null;
}

export interface Risk {
  rule: RiskRule;
  /** parameter as written, e.g. "temperature" or "topP" */
  param: string;
  pos: number;
}

type EntryMode = "py-call" | "py-dict" | "js-call" | "js-object";

const SDK_CHAT =
  /(?:^|\.)(?:chat\.completions|ChatCompletion)(?:\.with_raw_response|\.with_streaming_response|\.withRawResponse)?\.(?:create|parse|stream|acreate)$/;
const SDK_RESPONSES = /(?:^|\.)responses(?:\.with_raw_response|\.with_streaming_response|\.withRawResponse)?\.(?:create|parse|stream)$/;
const SDK_SEARCH =
  /(?:chat\s*\.\s*completions|ChatCompletion|responses)\s*(?:\.\s*(?:with_raw_response|with_streaming_response|withRawResponse)\s*)?\.\s*(?:create|parse|stream|acreate)\s*\(/g;

const PY_FRAMEWORK_KW =
  /(?:^|\.)(ChatOpenAI|AzureChatOpenAI|OpenAI|AzureOpenAI|ChatLiteLLM|OpenAIChat|OpenAIResponses|completion|acompletion|init_chat_model|OpenAIModel|OpenAIChatModel|OpenAIResponsesModel)$/;
const PY_FRAMEWORK_POS = /(?:^|\.)(init_chat_model|OpenAIModel|OpenAIChatModel|OpenAIResponsesModel|Agent)$/;
/**
 * Model classes that take the model ID as `id=` (Agno: Gemini(id=...), OpenAIChat(id=...), Claude(id=...)). A call to
 * one of them makes the model a call uses.
 */
const PY_MODEL_CLASS =
  /(?:^|\.)(?:Gemini|OpenAIChat|OpenAIResponses|OpenAILike|Claude|AzureOpenAI|AzureAIFoundry|AwsBedrock|Bedrock\w*|VertexAI\w*|Groq|Mistral\w*|Cohere|DeepSeek|xAI|Ollama|Together|OpenRouter|LiteLLM\w*|Perplexity|Fireworks|Nvidia|Nebius|Cerebras\w*|DeepInfra|Sambanova|HuggingFace\w*|IBMWatsonx|LMStudio|Portkey|Requesty|Vercel\w*|Meta\w*)$/;
/** Keys that set the model used when none is picked: defaultModelId, default_model, defaultModelName. */
const DEFAULT_MODEL_KEY = /^default_?model(?:_?id|Id|_?name|Name)?$/i;
/** Keys and keywords that name another model as metadata: the replacement of a retiring model, an alias. */
const REPLACEMENT_KEY = /^(?:replacement|replacements|replaced_?by|replacedBy|successor|superseded_?by|supersededBy|deprecated_?by|upgrade_?to|migrate_?to|aliases|alias_?of|aliasOf|recommended_?replacement)$/;
/** Calls whose arguments are a record of data (a dataclass or a named tuple), named in CapWords. */
const RECORD_CALLEE = /^(?:[A-Za-z_]\w*\.)*[A-Z][A-Za-z0-9]*$|^(?:frozenset|set|dict|tuple|Decimal|date|datetime)$/;
const JS_FRAMEWORK_OBJ = /(?:^|\.)(ChatOpenAI|AzureChatOpenAI|OpenAI|AzureOpenAI|OpenAIAgent)$/;
const JS_FRAMEWORK_POS = /(?:^|\.)initChatModel$/;
const VERCEL_GEN = /(?:^|\.)(generateText|streamText|generateObject|streamObject)$/;
const ENV_GETTER = /(?:^|\.)(getenv|environ\.get|get|env|str)$/;
/** Getters that read the environment (a narrower set than ENV_GETTER, which also matches config.get). */
const ENV_ONLY_GETTER = /^(?:(?:os\.)?getenv|(?:os\.)?environ\.get|env|env\.(?:str|get))$/;

const RISK_RE =
  /(?<![\w$])["']?(temperature|top_p|topP|top_logprobs|topLogprobs|logprobs|tool_choice|toolChoice|function_call|functionCall|prompt_cache_retention|promptCacheRetention|tools|functions)["']?\s*(?:=(?!=)|:(?!:))/g;
const TOOL_BINDING_RE =
  /(?<![\w$])(bind_tools|bindTools|create_react_agent|createReactAgent|AgentExecutor|with_structured_output|withStructuredOutput|create_tool_calling_agent|createToolCallingAgent)(?![\w$])/g;

function isSpace(c: number): boolean {
  return c === 32 || c === 9 || c === 10 || c === 13;
}

export function sdkKind(callee: string): "openai-chat" | "openai-responses" | null {
  const t = callee.replace(/\?\./g, ".");
  if (SDK_CHAT.test(t)) return "openai-chat";
  if (SDK_RESPONSES.test(t)) return "openai-responses";
  return null;
}

function escapeRe(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

export function lineStartOf(text: string, pos: number): number {
  const k = text.lastIndexOf("\n", pos - 1);
  return k + 1;
}

/** End of the line containing pos, before "\r\n" or "\n". */
export function lineEndOf(text: string, pos: number): number {
  const k = text.indexOf("\n", pos);
  if (k < 0) return text.length;
  return k > 0 && text.charCodeAt(k - 1) === 13 ? k - 1 : k;
}

/** First index in a sorted array whose key is greater than `pos`, minus one: the last item starting at or before pos. */
function lastAtOrBefore<T>(arr: readonly T[], pos: number, key: (x: T) => number): number {
  let lo = 0;
  let hi = arr.length - 1;
  let best = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (key(arr[mid]!) <= pos) {
      best = mid;
      lo = mid + 1;
    } else hi = mid - 1;
  }
  return best;
}

export class CodeFile {
  readonly L: Lexed;
  private readonly entryCache = new Map<string, Entry[]>();
  /** Per-file results that would otherwise be recomputed for every match (per name, per call, per bracket). */
  private readonly memo = new Map<string, unknown>();
  private sdkCache?: Call[];
  private fileRiskCache?: Risk[];
  private toolBindingCache?: boolean;
  private readonly vercelProviders: Set<string>;
  /** set by the caller: true when a string is a model ID the dataset knows (optionally after a provider prefix) */
  knownModel?: (s: string) => boolean;
  /** set by the caller: the project uses AI SDK 5 or later, so openai("id") calls the Responses API */
  aiSdkResponses = false;

  /** A string that names a model: a dataset ID, or a name in a model maker's naming scheme. */
  modelName(s: string): boolean {
    return MODEL_LIKE.test(s) || (this.knownModel?.(s) ?? false);
  }

  constructor(
    readonly text: string,
    readonly lang: Lang,
    /** JSON data: every brace is an object, never a block */
    readonly json = false,
    /** the file may hold TypeScript or Flow types (.ts, .tsx, .mts, .cts, or JS with an @flow pragma) */
    readonly types = false,
  ) {
    this.L = lex(text, lang === "python" ? "python" : "js");
    this.vercelProviders = new Set(["openai", "azure"]);
    if (lang === "js") {
      const re = /(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*=\s*create(?:OpenAI|Azure)\s*\(/g;
      let m: RegExpExecArray | null;
      while ((m = re.exec(text))) this.vercelProviders.add(m[1]!);
    }
  }

  /** Compute once per file and key. Keeps the cost of a file linear in its size, not in matches times size. */
  cached<T>(key: string, make: () => T): T {
    if (this.memo.has(key)) return this.memo.get(key) as T;
    const v = make();
    this.memo.set(key, v);
    return v;
  }

  /**
   * True for a Python string that stands alone as a statement: a module, class or function docstring, or any other
   * bare string. Its value is thrown away, so it is documentation, never a model setting.
   */
  isDocString(str: StrTok): boolean {
    if (this.lang !== "python" || str.q === "/") return false;
    const t = this.text;
    const L = this.L;
    if (L.enclosing(str.start)) return false;
    const ls = lineStartOf(t, str.start);
    for (let k = ls; k < str.start; k++) {
      const c = t.charCodeAt(k);
      if (c !== 32 && c !== 9 && c !== 12) return false;
    }
    // A backslash at the end of the previous line joins the two lines: `x = \` then the string.
    let p = ls - 2;
    if (p >= 0 && t.charCodeAt(p) === 13) p--;
    if (p >= 0 && t.charCodeAt(p) === 92) return false;
    let k = str.end;
    for (;;) {
      while (k < t.length && (t.charCodeAt(k) === 32 || t.charCodeAt(k) === 9)) k++;
      const next = L.strByStart.get(k);
      if (next) {
        k = next.end;
        continue;
      }
      break;
    }
    if (k >= t.length) return true;
    const c = t.charCodeAt(k);
    return c === 10 || c === 13 || c === 35 || c === 59;
  }

  /**
   * True when the string literal is an item of a type-level list of names, by syntax that proves a type position:
   * - Python: a direct item of Literal[...] (also typing.Literal, typing_extensions.Literal), wherever it sits
   *   (Union, Optional, `|` unions, TypeAlias, parameter, return and attribute annotations).
   * - TypeScript and Flow: a member of a string-literal union (joined by a single `|`), the whole right side of a
   *   type alias (`type M = 'gpt-4o'`), or anything inside an interface body or a bracket that a type alias opens.
   *   At run time `|` is bitwise OR, which turns strings into numbers, so a string joined by `|` is a type.
   * Defaults, dict and object values, arrays, `as const` lists and enum members are values and stay as they are.
   */
  typeListAt(str: StrTok): boolean {
    if (str.q === "/") return false;
    const L = this.L;
    if (this.lang === "python") {
      const br = L.enclosing(str.start);
      if (!br || br.ch !== "[") return false;
      const callee = this.callee(br.open).text;
      if (PY_LITERAL.test(callee)) return true;
      // Annotated[T, "metadata"]: a string after the first item is metadata on the type
      return PY_ANNOTATED.test(callee) && (this.entries(br, "py-call")[0]?.end ?? Infinity) < str.start;
    }
    if (!this.types) return false;
    const t = this.text;
    const pe = L.trimTriviaEnd(0, str.start);
    if (t.charCodeAt(pe - 1) === 124 && t.charCodeAt(pe - 2) !== 124) return true;
    const ns = L.skipTrivia(str.end, t.length);
    if (t.charCodeAt(ns) === 124 && t.charCodeAt(ns + 1) !== 124 && t.charCodeAt(ns + 1) !== 61) return true;
    if (this.typeAliasBefore(str.start)) return true;
    let b = L.enclosing(str.start);
    for (let depth = 0; b && depth < 8; depth++, b = b.parent ?? undefined) {
      if (this.cached(`typebody\u0000${b.open}`, () => this.typeAliasBefore(b!.open) || (b!.ch === "{" && this.interfaceBody(b!)))) return true;
    }
    return false;
  }

  /** The code right before pos is `type Name =` (TypeScript or Flow), so what follows is a type. */
  private typeAliasBefore(pos: number): boolean {
    const t = this.text;
    const pe = this.L.trimTriviaEnd(0, pos);
    if (t.charCodeAt(pe - 1) !== 61 || "=!<>+-*/%&|^?".includes(t[pe - 2] ?? "")) return false;
    const ls = lineStartOf(t, pe - 1);
    return TS_TYPE_ALIAS.test(t.slice(Math.max(ls, pe - 1 - 300), pe - 1));
  }

  /** `interface Name ... {`: the brace opens an interface body, which holds only types. */
  private interfaceBody(b: Bracket): boolean {
    const t = this.text;
    const pe = this.L.trimTriviaEnd(0, b.open);
    return TS_INTERFACE.test(t.slice(Math.max(0, pe - 300), pe));
  }

  /** Callee expression before an opening paren, whitespace removed. */
  callee(open: number): { text: string; start: number } {
    const t = this.text;
    let p = open - 1;
    while (p >= 0 && (t.charCodeAt(p) === 32 || t.charCodeAt(p) === 9)) p--;
    const end = p + 1;
    while (p >= 0) {
      const c = t.charCodeAt(p);
      if (isIdentChar(c) || c === 46) {
        p--;
        continue;
      }
      if (c === 63 && t.charCodeAt(p + 1) === 46) {
        p--;
        continue;
      }
      if (c === 41 || c === 93) {
        const b = this.L.brByClose.get(p);
        if (b) {
          p = b.open - 1;
          continue;
        }
        break;
      }
      if (isSpace(c)) {
        let q = p;
        while (q >= 0 && isSpace(t.charCodeAt(q))) q--;
        // A comment line above ends with a period ("# from the thinking table."): that is not a method chain.
        if (q >= 0 && this.L.inComment(q)) break;
        if (t.charCodeAt(p + 1) === 46 || (q >= 0 && t.charCodeAt(q) === 46)) {
          p = q;
          continue;
        }
        break;
      }
      break;
    }
    const start = p + 1;
    return { text: t.slice(start, end).replace(/\s+/g, ""), start };
  }

  /** Top-level entries of a bracket: call arguments, dict/object properties, list items. */
  entries(br: Bracket, mode: EntryMode): Entry[] {
    const key = `${br.open}:${mode}`;
    const hit = this.entryCache.get(key);
    if (hit) return hit;
    const L = this.L;
    const t = this.text;
    const segs: Array<[number, number, number]> = [];
    let segStart = br.open + 1;
    L.forEachTopLevel(br.open + 1, br.close, (k, ch) => {
      if (ch === 44) {
        segs.push([segStart, k, k]);
        segStart = k + 1;
      }
    });
    segs.push([segStart, br.close, -1]);
    const out: Entry[] = [];
    for (const [s0, e0, comma] of segs) {
      const s = L.skipTrivia(s0, e0);
      const e = L.trimTriviaEnd(s, e0);
      if (s >= e) continue;
      const seg = t.slice(s, e);
      const entry: Entry = { start: s, end: e, comma, kind: "pos", valueStart: s, valueEnd: e, index: out.length };
      if (mode === "py-call") {
        if (seg.startsWith("*")) entry.kind = "spread";
        else {
          const m = /^([A-Za-z_][A-Za-z0-9_]*)\s*=(?!=)/.exec(seg);
          if (m) {
            entry.kind = "kw";
            entry.key = m[1];
            entry.keyStart = s;
            entry.valueStart = L.skipTrivia(s + m[0].length, e);
          }
        }
      } else if (mode === "py-dict" || mode === "js-object") {
        if (seg.startsWith("**") || seg.startsWith("...")) entry.kind = "spread";
        else {
          let colon = -1;
          L.forEachTopLevel(s, e, (k, ch) => {
            if (ch === 58 && t.charCodeAt(k + 1) !== 58) {
              colon = k;
              return true;
            }
            return false;
          });
          if (colon > 0) {
            const ks = s;
            const ke = L.trimTriviaEnd(s, colon);
            const str = L.strByStart.get(ks);
            let k: string | undefined;
            if (str && str.end === ke && str.q !== "/" && str.q !== "`") k = t.slice(str.cs, str.ce);
            else if (mode === "js-object" && /^[A-Za-z_$][\w$]*$/.test(t.slice(ks, ke))) k = t.slice(ks, ke);
            entry.kind = "key";
            entry.key = k;
            entry.keyStart = ks;
            entry.valueStart = L.skipTrivia(colon + 1, e);
          } else if (mode === "js-object" && /^[A-Za-z_$][\w$]*$/.test(seg)) {
            entry.kind = "shorthand";
            entry.key = seg;
            entry.keyStart = s;
          }
        }
      }
      out.push(entry);
    }
    this.entryCache.set(key, out);
    return out;
  }

  /** Bracket for an object literal that is exactly an entry's value, if any. */
  objectValue(e: Entry): Bracket | undefined {
    const b = this.L.brByOpen.get(e.valueStart);
    return b && b.ch === "{" && b.close + 1 === e.valueEnd ? b : undefined;
  }

  private entryContaining(entries: Entry[], s: StrTok): Entry | undefined {
    const i = lastAtOrBefore(entries, s.start, (x) => x.start);
    const x = i >= 0 ? entries[i] : undefined;
    return x && s.end <= x.end ? x : undefined;
  }

  /** The entry that holds the bracket `child`, by binary search (entries are in text order). */
  private entryAround(entries: Entry[], child: Bracket): Entry | undefined {
    const i = lastAtOrBefore(entries, child.open, (x) => x.start);
    const x = i >= 0 ? entries[i] : undefined;
    return x && child.close < x.end ? x : undefined;
  }

  /**
   * JS only: true when "{" opens a block (function, class or if body) rather than an object literal.
   * Object literals follow = ( , : [ ? & | ! or return/yield/await/default.
   */
  isBlock(br: Bracket): boolean {
    if (this.lang !== "js" || this.json || br.ch !== "{") return false;
    const t = this.text;
    let p = br.open - 1;
    for (;;) {
      while (p >= 0 && isSpace(t.charCodeAt(p))) p--;
      const cs = this.L.comByEnd.get(p + 1);
      if (cs !== undefined) {
        p = cs - 1;
        continue;
      }
      break;
    }
    if (p < 0) return true;
    const c = t[p]!;
    if (c === ">" && t[p - 1] === "=") return true;
    if ("=(,:[?&|!+".includes(c)) return false;
    if (isIdentChar(t.charCodeAt(p))) {
      let s = p;
      while (s > 0 && isIdentChar(t.charCodeAt(s - 1))) s--;
      return !["return", "yield", "await", "default", "in", "of"].includes(t.slice(s, p + 1));
    }
    return true;
  }

  /** Innermost enclosing bracket, ignoring JS block braces. */
  private enclosingExpr(pos: number): Bracket | undefined {
    const br = this.L.enclosing(pos);
    if (br && this.isBlock(br)) return undefined;
    return br;
  }

  role(start: number): Role {
    const L = this.L;
    if (L.inComment(start)) return { t: "comment" };
    const str = L.stringAt(start);
    if (!str || str.q === "/") return { t: "bare" };
    // A docstring is documentation, like a comment.
    if (this.isDocString(str)) return { t: "comment" };
    const content = this.text.slice(str.cs, str.ce);
    const url = /^[a-z][\w+.-]*:\/\/([^/\s"'`?#]+)/i.exec(content);
    if (url && start >= str.cs + url[0].length && !API_HOST.test(url[1]!)) return { t: "special", why: "link" };
    // "See https://platform.openai.com/docs/models/gpt-4": the ID is part of a link inside the text.
    if (!url && this.inLink(content, start - str.cs)) return { t: "special", why: "link" };
    // "e.g. gpt-4o", "Example: gpt-4o": sample text for people, never a working model value.
    if (EXAMPLE_TEXT.test(content) || displayText(content, start - str.cs)) return { t: "special", why: "label" };
    // JSX attributes: <input placeholder="gpt-4o" /> is display text, <option value="gpt-4o"> in a <select> an option.
    if (this.lang === "js" && !this.json) {
      const mk = this.cached(`markup\u0000${str.start}`, () => markupRole(this.L, this.text, str.start));
      if (mk) return { t: "special", why: mk };
    }
    // A type that lists accepted names (Literal["gpt-4o", ...], 'gpt-4o' | 'gpt-4o-mini') calls nothing.
    if (this.typeListAt(str)) return { t: "special", why: "type-list" };
    // A string that holds a recorded response (a snapshot, a mocked body) names the model that answered.
    if (this.cached(`response\u0000${str.start}`, () => RESPONSE_TEXT.test(content))) return { t: "special", why: "response" };
    // Strings joined into one ("a " "b" in Python, "a " + "b") are one piece of text.
    const run = this.cached(`run\u0000${str.start}`, () => this.stringRun(str));
    const joined = run.text;
    const at = run.offset + (start - str.cs);
    // SQL in a string (a migration step, a seed row) is code: a column default is a setting, a WHERE value a check.
    if (this.cached(`sql\u0000${str.start}`, () => looksLikeSql(joined))) {
      const sr = this.sqlRole(joined, at, start);
      if (sr) return sr;
    }
    // A sentence or a block of text (a report, a placeholder, a description) is text, whatever key holds it.
    if (this.cached(`text\u0000${str.start}\u0000${start}`, () => this.textString(str, joined, at))) return { t: "special", why: "prose" };
    // An error, a warning or help text is a message for people: a flag inside it ("Use --model gpt-4o") is part of it.
    if (str.q !== "/" && this.cached(`msg\u0000${str.start}`, () => this.messageString(str)) && isProseAround(joined, at, true)) {
      return { t: "special", why: "prose" };
    }
    // A pattern (a regex, a prefix check) or a comparison names models to recognise them, not to call one.
    if (this.patternString(str, content) || this.compared(str)) return { t: "special", why: "name-check" };
    // "gpt-4o,gpt-4.1" or Python's joined "gpt-4.1," "gpt-4o,": a comma-separated allow-list, never one setting.
    if (this.cached(`commas\u0000${str.start}`, () => this.commaList(str))) return { t: "special", why: "catalog" };
    const br = this.exprBracket(str);
    if (!br && (this.enumMember(str) || this.cached(`nameConst\u0000${str.start}`, () => this.nameConstant(str)))) return { t: "special", why: "catalog" };
    if (!br && this.exampleConstant(str)) return { t: "special", why: "label" };
    const known = this.cached(`shape\u0000${str.start}`, () => this.knownShape(str, br, content));
    if (known) return { t: "special", why: known };
    // Anything inside examples=[...] or "examples": [...] is sample input for documentation.
    if (br && this.underExamples(br)) return { t: "special", why: "label" };
    // example(Schema, { model: "gpt-4o" }) and requestExample: an example published with an API schema.
    if (br && this.cached(`exampleCall\u0000${br.open}`, () => this.underExampleCall(br))) return { t: "special", why: "example" };
    let r: Role | null = null;
    if (br) r = this.roleInBracket(str, br);
    r ??= this.assignment(str, br) ?? { t: "other" };
    // MISTRALAI_CODE_MODELS = "codestral-latest", used only in `m in MISTRALAI_CODE_MODELS`: a one-name list.
    if (r.t === "modelish" && r.name && /^[A-Z][A-Z0-9_]*$/.test(r.name) && CATALOG_NAME.test(r.name) && this.onlyChecked(r.name)) {
      r = { t: "special", why: "catalog" };
    }
    // GPT_IMAGE_2 = "gpt-image-2", used only in `if model == GPT_IMAGE_2`: a name to compare with.
    else if (r.t === "modelish" && r.name && !r.env && /^[A-Z][A-Z0-9_]*$/.test(r.name) && !/DEFAULT/.test(r.name) && this.onlyChecked(r.name)) {
      r = { t: "special", why: "name-check" };
    }
    if (r.t === "other" && this.nameCheckAfter(str, br)) r = { t: "special", why: "name-check" };
    if (r.t === "other" && this.tokenizerReturn(str)) r = { t: "special", why: "tokenizer" };
    // A model ID inside a sentence ("Use gpt-4o for this task") is text, not a setting.
    if (r.t === "other" && str.q !== "/" && isProseAround(joined, at)) r = { t: "special", why: "prose" };
    // Broken brackets (cut-off or mismatched code) make call boundaries unreliable: report, do not edit.
    if ((r.t === "sdk" || r.t === "call") && !this.callSound(r.call)) return { t: "other" };
    if (r.t === "var") {
      const calls = r.calls;
      if (!this.cached(`sound\u0000${r.name}`, () => calls.every((c) => this.callSound(c)))) return { t: "other" };
    }
    if ((r.t === "sdk" || r.t === "call") && r.call.model && str.start >= r.call.model.valueStart && str.end <= r.call.model.valueEnd) {
      r = { ...r, ...this.valueBacking(r.call.model, str) };
    }
    return r;
  }

  /**
   * Shapes that name a model and never send it, told from the string, the name it is given to and the object or call
   * around it: a page path, a display name, a tokenizer setting, a name prefix, a condition on a model field, a row of
   * a model table, a field of a response class. Undefined for anything else.
   */
  private knownShape(str: StrTok, br: Bracket | undefined, content: string): Special | undefined {
    const py = this.lang === "python";
    const t = this.text;
    if (sitePath(content)) return "link";
    if (!py && !this.json && this.markupLabelExpr(str)) return "label";
    if (this.normalized(str, content)) return "name-check";
    const ls = lineStartOf(t, str.start);
    const name = this.assignedName(str, ls);
    if (name && TOKENIZER_NAME.test(name)) return "tokenizer";
    if (!br) {
      if (name && PATTERN_NAME.test(name)) return "name-check";
      // class VideoResponse(BaseModel): model: str = "sora-2": what the server's answer says, not a request.
      if (py && name && /^[ \t]/.test(t.slice(ls)) && /Response(?:Body|Model|Schema|Object)?$/.test(this.classHeaderAt(ls)?.name ?? "")) return "response";
      return undefined;
    }
    if (br.ch === "(") return this.knownCallShape(str, br, content);
    if (br.ch === "[") {
      // { field: "model", value: ["gpt-4o", "gpt-4.1"] }: the values of a condition
      const p = br.parent;
      if (p && p.ch === "{" && !this.isBlock(p) && this.conditionValue(p, br)) return "name-check";
      if (p && p.ch === "(" && this.pricedGroup(br, p)) return "table";
      return undefined;
    }
    if (this.isBlock(br)) return undefined;
    const entries = this.entries(br, py ? "py-dict" : "js-object");
    const e = this.entryContaining(entries, str);
    if (!e?.key || str.start < e.valueStart) return undefined;
    if (TOKENIZER_NAME.test(e.key)) return "tokenizer";
    if (this.conditionValue(br, str)) return "name-check";
    if (besideDeployment(e, entries)) return "deployed";
    // { "decision": "decline", "model_used": "gpt-5.1" }: a record of what answered.
    if (USED_MODEL_KEY.test(e.key)) return "response";
    // return { status: "valid", message: "Key works", model: "gpt-4o" }: an answer to the caller.
    if (/^model$/.test(e.key) && entries.some((x) => /^(?:status|success|ok|valid)$/.test(x.key ?? "")) && entries.some((x) => /^(?:message|error|detail)$/.test(x.key ?? "")) && !hasRequestKey(entries)) return "response";
    // { kind: "chip", text: "gpt-5" }, { type: "code", text: "openai:gpt-5*" }: a piece of a page.
    if (/^(?:text|children)$/.test(e.key) && entries.some((x) => /^(?:kind|type|variant)$/.test(x.key ?? "") && /^["'`]/.test(this.valueText(x).trim()))) return "label";
    // { name: "gpt-5", input: 43.75, output: 350 }: a row of prices. A request's input is never a number.
    const num = (k: RegExp) => entries.some((x) => x.key !== undefined && k.test(x.key) && NUMBER.test(this.valueText(x).trim()));
    if (num(/^(?:input|prompt)(?:_?tokens?|Tokens?)?$/) && num(/^(?:output|completion)(?:_?tokens?|Tokens?)?$/)) return "table";
    if (ENTRY_ID_KEY.test(e.key) && !hasRequestKey(entries)) {
      // { id: "gpt-5", contextWindow: 400000 }, { name: "gpt-5", cost: { input: 1.25 } }: an entry of a model list.
      const described = (x: Entry) =>
        x.key !== undefined && (/^(?:context_?(?:window|length)|contextWindow|contextLength)$/.test(x.key) || (/^(?:costs?|pricing|prices?)$/.test(x.key) && /^[{[\d.]/.test(this.valueText(x).trim())));
      if (!/^(?:model_?name|modelName)$/.test(e.key) && entries.some(described)) return "catalog";
    }
    return undefined;
  }

  /** The variable, parameter or environment variable a string on its line is given to: NAME = "x", getenv("NAME", "x"). */
  private assignedName(str: StrTok, ls: number): string | undefined {
    const pre = this.text.slice(Math.max(ls, str.start - 300), str.start);
    const env = /(?:getenv|environ\s*\.\s*get|env)\s*\(\s*["']([A-Za-z_]\w*)["']\s*,\s*(?:default\s*=\s*)?$|\benv\s*\.\s*([A-Za-z_]\w*)\s*(?:\?\?|\|\|)\s*$/.exec(pre);
    if (env) return env[1] ?? env[2];
    // NAME = "x", name: str = "x", and a dataclass or pydantic field: name: str = field(default="x")
    return /([A-Za-z_$][\w$]*)\s*(?::[^=,(){}]*)?=\s*(?:(?:[A-Za-z_]\w*\.)*[Ff]ield\(\s*(?:default\s*=\s*)?)?$/.exec(pre)?.[1];
  }

  /** A string in a call: an argument of a tokenizer, a model's row given as arguments, or a record under the same ID. */
  private knownCallShape(str: StrTok, br: Bracket, content: string): Special | undefined {
    const py = this.lang === "python";
    const callee = this.callee(br.open).text;
    const entries = this.entries(br, py ? "py-call" : "js-call");
    const e = this.entryContaining(entries, str);
    if (!e) return undefined;
    if (e.kind === "kw" && TOKENIZER_NAME.test(e.key ?? "")) return "tokenizer";
    // ModelConfig(model="gpt-4o", azure_deployment_name="my-gpt"): Azure is sent the deployment name, not the model.
    if (e.key !== undefined && besideDeployment(e, entries)) return "deployed";
    // help="e.g. gpt-4o", placeholder="gpt-4o": shown to people.
    if (e.kind === "kw" && /^(?:help|description|placeholder|label|tooltip|caption|hint|examples?)$/.test(e.key ?? "")) return "label";
    // model=os.getenv("MODEL", "gpt-4o") next to azure_deployment_name: the default sits one call deeper.
    if (/(?:^|\.)(?:getenv|environ\.get|env)$/.test(callee) && br.parent?.ch === "(") {
      const outer = this.entries(br.parent, py ? "py-call" : "js-call");
      const holder = this.entryContaining(outer, str);
      if (holder && besideDeployment(holder, outer)) return "deployed";
    }
    if (!callee) return undefined;
    const last = callee.slice(callee.lastIndexOf(".") + 1);
    if (TOKENIZER_CLASS.test(callee)) return "tokenizer";
    if (TOKEN_COUNT_FN.test(last) && !TOKEN_COUNT_API.test(`${callee}(`) && !this.pyDefScope(br)) return "tokenizer";
    const def = this.pyDefScope(br);
    // class TiktokenTokenizer: def __init__(self, model_name="gpt-4o-mini")
    if (def) return TOKENIZER_CLASS.test(this.classHeaderAt(lineStartOf(this.text, this.callee(br.open).start))?.name ?? "") ? "tokenizer" : undefined;
    if (e.kind !== "pos" || e.start !== str.start || e.end !== str.end) return undefined;
    // "o4-mini": LLMModel(Provider.OPENAI, "o4-mini"): a record of the model its key names.
    if (/^[A-Z]/.test(last) && !/^(?:Async)?(?:Chat|OpenAI|AzureOpenAI|Anthropic|Google|Gemini|Mistral)/.test(last) && this.holderKey(br) === content) return "catalog";
    // chat("gemini-4-pro", "Gemini 4 Pro", 1_048_576, 65_536): an ID, its label and its limits.
    const label = entries[e.index + 1];
    const ls = label && this.isStringEntry(label) ? this.L.strByStart.get(label.start) : undefined;
    const family = /^[a-z]+/i.exec(content.slice(content.lastIndexOf("/") + 1))?.[0].toLowerCase();
    if (ls && family && /^[A-Z][\w.]*[ -]/.test(this.text.slice(ls.cs, ls.ce)) && this.text.slice(ls.cs, ls.ce).toLowerCase().includes(family)) {
      const big = entries.some((x) => {
        const v = this.text.slice(x.start, x.end).trim();
        return x.kind === "pos" && NUMBER.test(v) && Number(v.replace(/_/g, "")) >= 8000;
      });
      if (big) return "catalog";
    }
    return undefined;
  }

  /** The object is a condition on a model field, and `item` is (in) the value it compares with. */
  private conditionValue(ob: Bracket, item: { start?: number; open?: number }): boolean {
    const at = item.start ?? item.open!;
    const entries = this.entries(ob, this.lang === "python" ? "py-dict" : "js-object");
    const holder = entries.find((x) => x.kind === "key" && x.valueStart <= at && at < x.valueEnd);
    if (!holder?.key || !CONDITION_VALUE_KEY.test(holder.key)) return false;
    return entries.some((x) => x.key !== undefined && CONDITION_FIELD_KEY.test(x.key) && /^["'`][\w.-]*model[\w.-]*["'`]$/i.test(this.valueText(x).trim()));
  }

  /** A list of names given to a call with two numbers or more, all other arguments plain values: rates("google", [...], 0.25, 1.5). */
  private pricedGroup(list: Bracket, call: Bracket): boolean {
    const mode = this.lang === "python" ? "py-call" : "js-call";
    const names = this.entries(list, mode);
    const callee = this.callee(call.open).text;
    if (!callee || !names.length || !names.every((x) => this.isStringEntry(x))) return false;
    const args = this.entries(call, mode).filter((x) => x.start !== list.open);
    const plain = (x: Entry) => x.kind === "pos" && (this.text.charCodeAt(x.start) === 123 || NUMBER.test(this.text.slice(x.start, x.end)) || this.isStringEntry(x) || /^[A-Z][A-Z0-9_]*$/.test(this.text.slice(x.start, x.end)));
    return args.every(plain) && args.filter((x) => NUMBER.test(this.text.slice(x.start, x.end))).length >= 2;
  }

  /** id.startsWith("o3-mini") ? "o3-mini" : id, id === "o3:high" ? "o3" : id: tidies a name the code was given. */
  private normalized(str: StrTok, content: string): boolean {
    const pre = this.text.slice(Math.max(0, str.start - 300), str.start);
    const m = /(?:\.\s*(?:startsWith|includes|endsWith)\s*\(\s*|===?\s*)(["'`])([^"'`\n]+)\1\s*\)?\s*\?\s*$/.exec(pre);
    return !!m && (m[2] === content || (m[2]!.startsWith(content) && /[:@]/.test(m[2]![content.length]!)));
  }

  /** A string inside a JSX attribute's braces that shows text: placeholder={cond ? "a" : "gpt-4o"}. */
  private markupLabelExpr(str: StrTok): boolean {
    const t = this.text;
    for (let b = this.L.enclosing(str.start), depth = 0; b && depth < 4; b = b.parent ?? undefined, depth++) {
      if (b.ch !== "{") continue;
      const m = /\s([A-Za-z][\w:-]*)=$/.exec(t.slice(Math.max(0, b.open - 60), b.open));
      if (!m) return false;
      return MARKUP_LABEL_ATTR.test(m[1]!.toLowerCase()) && /<[A-Za-z][\w.]*(?=\s)[^;]*$/.test(t.slice(Math.max(0, b.open - 2000), b.open));
    }
    return false;
  }

  /**
   * What backs a model literal inside a call's model value. The value is split into operands (branches of a
   * conditional, both sides of or / ?? / ||); conditions are left out. Any operand that is not a literal means
   * the value can come from elsewhere (a fallback); an environment read in such an operand backs it with that
   * variable. Same answer for every literal in the value, so it is worked out once per value.
   */
  private valueBacking(e: Entry, str: StrTok): Backing {
    const split = this.cached(`backing\u0000${e.valueStart}`, () => this.operands(e.valueStart, e.valueEnd));
    if (!split) return backingOf(this.text.slice(Math.max(e.valueStart, str.start - 2000), str.start));
    const t = this.text;
    const out: Backing = {};
    const others = split.filter(([a, b]) => !isLiteralText(t.slice(a, b)));
    if (others.length) out.fallback = true;
    for (const [a, b] of others) {
      const env = envRead(t.slice(a, b));
      if (env) {
        out.env = env;
        break;
      }
    }
    return out;
  }

  /** Top-level operands of the value in [from, to), or null when its shape is not a simple choice of values. */
  private operands(from: number, to: number): Array<[number, number]> | null {
    const t = this.text;
    const L = this.L;
    let a = L.skipTrivia(from, to);
    let b = L.trimTriviaEnd(a, to);
    // Strip parentheses around the whole value (not a call's argument list).
    for (;;) {
      const br = L.brByOpen.get(a);
      if (!br || br.ch !== "(" || br.close !== b - 1 || this.callee(a).text) break;
      a = L.skipTrivia(a + 1, br.close);
      b = L.trimTriviaEnd(a, br.close);
    }
    if (a >= b) return null;
    const py = this.lang === "python";
    const parts: Array<{ s: number; e: number; cond: boolean }> = [];
    let segStart = a;
    /** the part being read is a condition (after `if`, before `?`) */
    let cond = false;
    /** first part of the current JS conditional chain: all of it is the condition when a `?` follows */
    let chain = 0;
    let bail = false;
    const close = (end: number, isCond: boolean, next: number) => {
      parts.push({ s: segStart, e: end, cond: isCond });
      segStart = next;
    };
    L.forEachTopLevel(a, b, (k, ch) => {
      if (py) {
        if (!isIdentChar(ch) || (k > a && isIdentChar(t.charCodeAt(k - 1)))) return false;
        const w = /^(if|else|or|and|lambda|for|await)(?![\w$])/.exec(t.slice(k, k + 7));
        if (!w) return false;
        switch (w[1]) {
          case "if":
            close(k, cond, k + 2);
            cond = true;
            return false;
          case "else":
            close(k, true, k + 4);
            cond = false;
            return false;
          case "or":
            close(k, cond, k + 2);
            return false;
          case "and":
            close(k, true, k + 3);
            return false;
          default:
            bail = true; // lambda, comprehension or await: not a plain choice of values
            return true;
        }
      }
      const n = t.charCodeAt(k + 1);
      if (ch === 63) {
        if (n === 46 || t.charCodeAt(k - 1) === 63) return false; // ?. and the second ? of ??
        if (n === 63) {
          close(k, false, k + 2);
          return false;
        }
        close(k, true, k + 1);
        for (let i = chain; i < parts.length; i++) parts[i]!.cond = true;
        chain = parts.length;
        return false;
      }
      if (ch === 58) {
        close(k, false, k + 1);
        chain = parts.length;
        return false;
      }
      if (ch === 124 && n === 124) {
        close(k, false, k + 2);
        return false;
      }
      if (ch === 38 && n === 38) {
        close(k, true, k + 2);
        return false;
      }
      if (ch === 61 && n === 62) {
        bail = true; // an arrow function
        return true;
      }
      return false;
    });
    if (bail) return null;
    parts.push({ s: segStart, e: b, cond });
    const out: Array<[number, number]> = [];
    for (const p of parts) {
      if (p.cond) continue;
      const s = L.skipTrivia(p.s, p.e);
      const e = L.trimTriviaEnd(s, p.e);
      if (s < e) out.push([s, e]);
    }
    return out.length ? out : null;
  }

  /**
   * Python: a model literal that is the default of an environment getter, os.getenv("X", "gpt-4o"), written as the
   * model value of a call or a request body. Returns that call's role, or null.
   */
  private envGetterDefault(str: StrTok, getter: Bracket, e: Entry, callee: string): Role | null {
    if (this.lang !== "python" || !ENV_ONLY_GETTER.test(callee)) return null;
    if (!((e.kind === "pos" && e.index === 1) || (e.kind === "kw" && e.key === "default" && str.start >= e.valueStart))) return null;
    const parent = getter.parent;
    if (!parent || parent.ch === "[") return null;
    const start = this.callee(getter.open).start;
    // the getter call stands in for the literal when the enclosing call is read
    const span: StrTok = { start, end: getter.close + 1, cs: start, ce: getter.close + 1, q: '"' };
    const r = this.roleInBracket(span, parent);
    return r && (r.t === "sdk" || r.t === "call") ? r : null;
  }

  private callSound(c: Call): boolean {
    const b = c.container.br;
    if (!this.L.sound(b)) return false;
    const p = b.ch === "{" ? b.parent : null;
    return !p || p.ch !== "(" || !p.broken;
  }

  /** OpenAI SDK call containers strictly inside [from, to]. */
  nestedSdkRanges(from: number, to: number): Array<[number, number]> {
    const sorted = this.cached("sdkByOpen", () => this.sdkCalls().map((c) => c.container.br).sort((a, b) => a.open - b.open));
    const out: Array<[number, number]> = [];
    // keep only the outermost ones, in text order
    let outerClose = -1;
    for (let i = lastAtOrBefore(sorted, from, (b) => b.open) + 1; i < sorted.length && sorted[i]!.open < to; i++) {
      const b = sorted[i]!;
      if (b.open <= from || b.close >= to || b.close < outerClose) continue;
      out.push([b.open, b.close]);
      outerClose = b.close;
    }
    return out;
  }

  /**
   * The bracket that holds a string as an expression, skipping JS block braces and grouping parentheses:
   * `description=("a " "b")` is read as the keyword around the parentheses. A one-item tuple (`("gpt-4o",)`) keeps
   * its parentheses.
   */
  private exprBracket(str: StrTok): Bracket | undefined {
    let br = this.enclosingExpr(str.start);
    for (let depth = 0; br && br.ch === "(" && depth < 4; depth++) {
      if (this.callee(br.open).text !== "") break;
      const es = this.entries(br, this.lang === "python" ? "py-call" : "js-call");
      if (es.length !== 1 || es[0]!.comma !== -1) break;
      const parent: Bracket | null = br.parent;
      if (!parent || (parent.ch === "{" && this.isBlock(parent))) return undefined;
      br = parent;
    }
    return br;
  }

  /**
   * The text of the string and the strings joined to it, with the offset of this string's content in it: Python
   * strings written next to each other ("a " "b"), and strings joined with + in either language. Other operands end
   * the run.
   */
  private stringRun(str: StrTok): { text: string; offset: number } {
    const L = this.L;
    const t = this.text;
    const py = this.lang === "python";
    const usable = (x: StrTok | undefined): x is StrTok => !!x && x.q !== "/";
    // Python joins strings written next to each other, across lines only inside brackets: outside them a line break
    // ends the statement.
    const inBrackets = py && !!L.enclosing(str.start);
    const joins = (a: number, b: number) => inBrackets || !t.slice(a, b).includes("\n");
    const parts: StrTok[] = [str];
    // backwards
    for (let cur = str, n = 0; n < 20; n++) {
      let pe = L.trimTriviaEnd(0, cur.start);
      if (t.charCodeAt(pe - 1) === 43 && t.charCodeAt(pe - 2) !== 43) pe = L.trimTriviaEnd(0, pe - 1);
      else if (!py) break;
      const prev = pe > 0 ? L.stringAt(pe - 1) : undefined;
      if (!usable(prev) || prev.end !== pe || prev === cur || (py && !joins(prev.end, cur.start))) break;
      parts.unshift(prev);
      cur = prev;
    }
    // forwards
    for (let cur = str, n = 0; n < 20; n++) {
      let ns = L.skipTrivia(cur.end, t.length);
      if (t.charCodeAt(ns) === 43 && t.charCodeAt(ns + 1) !== 43 && t.charCodeAt(ns + 1) !== 61) ns = L.skipTrivia(ns + 1, t.length);
      else if (!py) break;
      const next = L.strByStart.get(ns);
      if (!usable(next) || (py && !joins(cur.end, next.start))) break;
      parts.push(next);
      cur = next;
    }
    if (parts.length === 1) return { text: t.slice(str.cs, str.ce), offset: 0 };
    let text = "";
    let offset = 0;
    for (const x of parts) {
      if (x === str) offset = text.length;
      text += t.slice(x.cs, x.ce);
      if (text.length > 4000) break;
    }
    return { text, offset };
  }

  /**
   * True when the string (or the run it is part of) is a message for people: an argument of a raised or thrown error,
   * a warning, a log or an exit call, or the value of a description, help, detail or message key.
   */
  private messageString(str: StrTok): boolean {
    const br = this.exprBracket(str);
    if (!br) return false;
    const t = this.text;
    const py = this.lang === "python";
    if (br.ch === "(") {
      const c = this.callee(br.open);
      if (!c.text) return false;
      const e = this.entryContaining(this.entries(br, py ? "py-call" : "js-call"), str);
      if (!e) return false;
      if (e.kind === "kw") return str.start >= e.valueStart && MESSAGE_KEY.test(e.key ?? "");
      if (e.kind !== "pos") return false;
      const before = t.slice(lineStartOf(t, c.start), c.start);
      if (/\b(?:raise|throw)\s+(?:new\s+)?$/.test(before)) return true;
      return MESSAGE_CALLEE.test(c.text.replace(/\?\./g, "."));
    }
    if (br.ch === "{" && !this.isBlock(br)) {
      const e = this.entryContaining(this.entries(br, py ? "py-dict" : "js-object"), str);
      return !!e && e.kind === "key" && str.start >= e.valueStart && MESSAGE_KEY.test(e.key ?? "");
    }
    return false;
  }

  /**
   * A bracket inside the arguments of example(...), requestExample(...) or a similar helper, or inside a value assigned
   * to an example constant (GENERATION_EXAMPLE = { ... }, const requestSample = [...]).
   */
  private underExampleCall(br: Bracket): boolean {
    let b: Bracket | null = br;
    let top: Bracket = br;
    for (let depth = 0; b && depth < 12; depth++, b = b.parent) {
      if (b.ch === "{" && this.isBlock(b)) break;
      if (depth < 6 && b.ch === "(" && EXAMPLE_CALLEE.test(this.callee(b.open).text)) return true;
      top = b;
    }
    const t = this.text;
    const m = /^\s*(?:export\s+)?(?:(?:const|let|var)\s+)?([A-Za-z_$][\w$.]*)\s*(?::[^=]*)?=\s*$/.exec(t.slice(lineStartOf(t, top.open), top.open));
    return !!m && /(?:^|_)(?:EXAMPLES?|SAMPLES?)(?:_|$)|[a-z](?:Example|Sample)s?$/.test(m[1]!);
  }

  /** The offset `at` sits in the path of a URL written inside the text, on a host that is not a model API. */
  private inLink(content: string, at: number): boolean {
    const re = /[a-z][\w+.-]*:\/\/([^/\s"'`?#]+)[^\s"'`]*/gi;
    let m: RegExpExecArray | null;
    while ((m = re.exec(content))) {
      if (m.index > at) break;
      const pathStart = m.index + m[0].indexOf(m[1]!) + m[1]!.length;
      if (at >= pathStart && at < m.index + m[0].length) return !API_HOST.test(m[1]!);
    }
    return false;
  }

  /**
   * A list of names looped over to test substrings: any(s in model for s in ("o3", "gpt-5")),
   * any(model.startswith(p) for p in PREFIXES). The names are patterns to recognise models, not models a call uses.
   */
  private substringLoop(br: Bracket): boolean {
    const t = this.text;
    const L = this.L;
    const loopVar = (from: number): string | undefined => /\bfor\s+([A-Za-z_]\w*)\s+in\s*$/.exec(t.slice(Math.max(0, from - 80), from))?.[1];
    const checks = (v: string, comp: Bracket, forPos: number): boolean => {
      const elem = t.slice(comp.open + 1, forPos);
      const n = escapeRe(v);
      return new RegExp(`(?:^|[^\\w.])${n}\\s+(?:not\\s+)?in\\b|\\.\\s*(?:startswith|endswith|find|count|__contains__|search|match)\\s*\\(\\s*${n}\\s*[,)]`).test(elem);
    };
    // the literal itself: for s in ("o3", "gpt-5")
    const v = loopVar(br.open);
    const comp = br.parent;
    if (v && comp && (comp.ch === "(" || comp.ch === "[")) {
      const forPos = t.lastIndexOf("for", br.open);
      if (forPos > comp.open && checks(v, comp, forPos)) return true;
    }
    // a name that holds it: SUBSTRINGS = (...), then any(s in m for s in SUBSTRINGS)
    const owner = this.directOwner(this.statementBracket(br));
    if (!owner || this.statementBracket(br) !== br) return false;
    const n = escapeRe(owner);
    const re = new RegExp(`\\bfor\\s+([A-Za-z_]\\w*)\\s+in\\s+(?:self\\.)?${n}(?!\\w)`, "g");
    let m: RegExpExecArray | null;
    let any = false;
    while ((m = re.exec(t))) {
      if (L.inComment(m.index) || L.stringAt(m.index)) continue;
      const c = L.enclosing(m.index);
      if (!c || !(c.ch === "(" || c.ch === "[") || !checks(m[1]!, c, m.index)) return false;
      any = true;
    }
    return any;
  }

  /** `"gpt-4" in model`, `model in ("gpt-4o", "gpt-4o-mini")`, or `["gpt-4o", ...].includes(model)`: a check on a name, not a setting. */
  private nameCheckAfter(str: StrTok, br: Bracket | undefined): boolean {
    const t = this.text;
    if (br && (br.ch === "[" || br.ch === "(") && this.lang === "python" && this.cached(`substr\u0000${br.open}`, () => this.substringLoop(br))) return true;
    const after = t.slice(this.L.skipTrivia(str.end, t.length), Math.min(t.length, str.end + 40));
    if (/^(?:not\s+)?in\b/.test(after)) return true;
    if (br && (br.ch === "[" || br.ch === "(" || (br.ch === "{" && this.lang === "python"))) {
      const a2 = t.slice(this.L.skipTrivia(br.close + 1, t.length), br.close + 40);
      if (/^\.\s*(?:includes|indexOf|some|find|has)\s*\(/.test(a2)) return true;
      // membership in a literal: `x in ("a", "b")`, `x not in ["a"]`; not a loop over it (`for m in [...]`)
      const pe = this.L.trimTriviaEnd(0, br.open);
      const line = t.slice(Math.max(lineStartOf(t, br.open), pe - 200), pe);
      if (/(?:^|[^\w$.])(?:not\s+)?in$/.test(line) && !/\bfor\b/.test(line)) return true;
    }
    return false;
  }

  /**
   * A string that is text, not a value: a sentence (two words or more around the ID, no setting cue right before it),
   * a JSON string that holds a block of text (a newline, markdown, or more than 200 characters), or a long multi-line
   * string in code with no setting cue right before the ID.
   */
  private textString(str: StrTok, content: string, at: number): boolean {
    // Chinese and Japanese sentences have no spaces: non-ASCII text without spaces can still be a sentence.
    if (str.q === "/" || (!/\s/.test(content) && !/[^\x00-\x7f]/.test(content))) return false;
    if (isProseAround(content, at)) return true;
    const block = content.includes("\n") || content.includes("\\n");
    if (this.json && (block || /`|\*\*|^#{1,6}\s/.test(content))) return true;
    const long = this.json ? content.length > 200 : block && content.length > 200;
    return long && !SETTING_CUE.test(content.slice(Math.max(0, at - 160), at));
  }

  /**
   * A regex or pattern written as a string: a raw string with regex syntax (r"(^|/)gpt-4o$"), or a string of one word
   * with regex syntax around the ID ("^gpt-4o", "gpt-4o.*"). JSON text inside a string has quotes and braces, so it
   * never counts.
   */
  private patternString(str: StrTok, content: string): boolean {
    if (str.q === "/" || /^[a-z][\w+.-]*:\/\//i.test(content) || /["'{}]/.test(content)) return false;
    const meta = /[\^$|()[\]\\]|\.[*+?]/.test(content);
    if (!meta) return false;
    const prefix = this.text.slice(str.start, str.cs).replace(/["'`]/g, "");
    return /[rR]/.test(prefix) || !/\s/.test(content);
  }

  /** `x == "gpt-4o"`, `"gpt-4o" !== x`, `case "gpt-4o":`: a comparison, not a setting. */
  private compared(str: StrTok): boolean {
    const t = this.text;
    const L = this.L;
    const pe = L.trimTriviaEnd(0, str.start);
    if (/(?:==|!=)$/.test(t.slice(Math.max(0, pe - 3), pe))) return true;
    const ns = L.skipTrivia(str.end, t.length);
    const after = t.slice(ns, ns + 3);
    if (/^[=!]=/.test(after)) return true;
    // case labels: JS `case "a":`, Python match `case "a" | "b":`
    if (!/^[:|,]/.test(after)) return false;
    if (/(?:^|[^\w$.])case$/.test(t.slice(Math.max(0, pe - 6), pe))) return true;
    const ls = lineStartOf(t, str.start);
    return /^\s*case\b/.test(t.slice(ls, str.start));
  }

  /** MODELS_EXAMPLE = "...", USAGE_HINT = "...", const helpText = "...": sample text for people, not a setting. */
  private exampleConstant(str: StrTok): boolean {
    const t = this.text;
    const m = /^\s*(?:export\s+)?(?:(?:const|let|var)\s+)?([A-Za-z_$][\w$.]*)\s*(?::[^=]*)?=\s*$/.exec(t.slice(lineStartOf(t, str.start), str.start));
    return !!m && /(?:^|_)(?:EXAMPLES?|SAMPLES?|HINTS?|HELP|PLACEHOLDERS?|USAGE)(?:_|$)|[a-z](?:Example|Sample|Hint|Help|Placeholder|Usage)s?$/.test(m[1]!);
  }

  /**
   * A model ID quoted inside SQL text. A column default is a setting (or history, when a later statement in this file
   * sets the same column's default again); a value compared in WHERE, ON or WHEN is a check; anything else (a seed
   * row, an UPDATE) is a value. Null when the ID is not a quoted SQL literal.
   */
  private sqlRole(content: string, at: number, pos: number): Role | null {
    if (content[at - 1] !== "'") return null;
    const before = content.slice(Math.max(0, at - 400), at - 1);
    if (/\bDEFAULT\s*\(?\s*$/i.test(before)) {
      const defaults = this.cached("sqlDefaults", () => sqlDefaults(this.text));
      const own = sqlDefaultAt(defaults, pos);
      if (own && defaults.some((d) => d.key === own.key && d.at > own.at)) return { t: "special", why: "history" };
      return { t: "other" };
    }
    if (/(?:=|!=|<>|\bLIKE|\bIN\s*\([^)]*)\s*$/i.test(before)) {
      let last = "";
      const re = /\b(WHERE|AND|OR|ON|WHEN|HAVING|SET|VALUES|SELECT)\b/gi;
      let m: RegExpExecArray | null;
      while ((m = re.exec(before))) last = m[1]!.toUpperCase();
      if (/^(?:WHERE|AND|OR|ON|WHEN|HAVING)$/.test(last)) return { t: "special", why: "name-check" };
    }
    // INSERT ... VALUES with two rows or more: a seeded table of known models, not one setting.
    const ins = before.search(/\bINSERT\s+INTO\b(?![\s\S]*\bINSERT\s+INTO\b)/i);
    if (ins >= 0) {
      const stmt = content.slice(Math.max(0, at - 400) + ins);
      const end = stmt.indexOf(";");
      const body = end >= 0 ? stmt.slice(0, end) : stmt;
      const values = /\bVALUES\b([\s\S]*)$/i.exec(body);
      if (values && /\)\s*,\s*\(/.test(values[1]!)) return { t: "special", why: "catalog" };
    }
    return { t: "other" };
  }

  /**
   * Python: an UPPER_CASE string constant in a plain class that holds known names, like an Enum written without Enum
   * (class ModelFamily: GPT_4O = "gpt-4o"). The class body has two or more such constants and at least two thirds
   * of them spell their value (GPT_4O = "gpt-4o"). A constant this file passes as a model stays a setting.
   */
  private nameConstant(str: StrTok): boolean {
    if (this.lang !== "python") return false;
    const t = this.text;
    const ls = lineStartOf(t, str.start);
    const nm = /^([ \t]+)([A-Z][A-Z0-9_]*)\s*(?::[^=]*)?=\s*$/.exec(t.slice(ls, str.start));
    if (!nm) return false;
    const after = t.slice(str.end, lineEndOf(t, str.end));
    if (!/^\s*(?:#.*)?$/.test(after)) return false;
    const head = this.classHeaderAt(ls);
    if (!head) return false;
    const info = this.cached(`nameClass\u0000${head.pos}`, () => this.nameClassInfo(head.pos, head.indent));
    if (!info) return false;
    return !this.modelSettingIn(`${head.name}.${nm[2]}`, 0, t.length);
  }

  /** The `class Name...:` line that directly holds the line at ls, or undefined. */
  private classHeaderAt(ls: number): { pos: number; name: string; indent: number } | undefined {
    const t = this.text;
    const ind = /^[ \t]*/.exec(t.slice(ls))![0].length;
    let k = ls - 1;
    while (k > 0) {
      const s = t.lastIndexOf("\n", k - 1) + 1;
      const line = t.slice(s, k);
      k = s - 1;
      if (!/\S/.test(line) || /^\s*#/.test(line)) continue;
      const li = /^[ \t]*/.exec(line)![0].length;
      if (li >= ind) continue;
      const m = /^[ \t]*class\s+([A-Za-z_]\w*)\s*(?:\([^)]*\))?\s*:/.exec(line);
      return m ? { pos: s, name: m[1]!, indent: li } : undefined;
    }
    return undefined;
  }

  /** True when the class body at `pos` lists names: two or more UPPER_CASE string constants, two thirds spelling their value. */
  private nameClassInfo(pos: number, indent: number): boolean {
    const t = this.text;
    let total = 0;
    let spelled = 0;
    let k = t.indexOf("\n", pos);
    while (k >= 0 && k < t.length) {
      const nl = t.indexOf("\n", k + 1);
      const line = t.slice(k + 1, nl < 0 ? t.length : nl);
      k = nl;
      if (!/\S/.test(line)) {
        if (nl < 0) break;
        continue;
      }
      if (/^[ \t]*/.exec(line)![0].length <= indent) break;
      const m = /^[ \t]+([A-Z][A-Z0-9_]*)\s*(?::[^=]*)?=\s*[rRuU]?(["'])([^"'\n]*)\2\s*(?:#.*)?$/.exec(line);
      if (m) {
        total++;
        const a = m[1]!.replace(/_/g, "");
        const b = m[3]!.toUpperCase().replace(/[^A-Z0-9]/g, "");
        if (a === b || (a.length >= 3 && (b.startsWith(a) || a.startsWith(b)))) spelled++;
      }
      if (nl < 0) break;
    }
    return total >= 2 && spelled * 3 >= total * 2;
  }

  /**
   * True when every use of `name` in the file checks a name against it (`m in NAME`, `NAME == m`,
   * `NAME.includes(m)`), and there is at least one use.
   */
  private onlyChecked(name: string): boolean {
    const t = this.text;
    const uses = this.cached(`count\u0000${name}`, () => this.usesOf(name));
    if (!uses.length) return false;
    return uses.every(([k, end]) => {
      const before = t.slice(Math.max(0, k - 40), k).replace(/\s+$/, "");
      const after = t.slice(end, end + 40);
      return (
        /(?:^|[^\w$.])(?:not\s+)?in$/.test(before) ||
        /[=!]==?$/.test(before) ||
        /^\s*(?:[=!]==?|\.\s*(?:includes|indexOf|startsWith|endsWith|startswith|endswith|__contains__)\s*\()/.test(after)
      );
    });
  }

  /** A member of a Python Enum class or a TypeScript enum: a list of known names. */
  private enumMember(str: StrTok): boolean {
    const t = this.text;
    if (this.lang === "js") {
      const b = this.L.enclosing(str.start);
      if (!b || b.ch !== "{") return false;
      const pe = this.L.trimTriviaEnd(0, b.open);
      return /(?:^|[\s;}])(?:export\s+)?(?:declare\s+)?(?:const\s+)?enum\s+[A-Za-z_$][\w$]*\s*$/.test(t.slice(Math.max(0, pe - 200), pe));
    }
    const ls = lineStartOf(t, str.start);
    if (!/^[ \t]+[A-Za-z_]\w*\s*(?::[^=]*)?=\s*$/.test(t.slice(ls, str.start))) return false;
    const header = this.enclosingPyHeader(ls);
    return !!header && /^\s*class\s+\w+\s*\([^)]*\b(?:Enum|StrEnum|IntEnum|enum\.\w+)\b[^)]*\)\s*:/.test(header);
  }

  /** The nearest line above `ls` with less indentation that opens a block (def or class), or undefined. */
  private enclosingPyHeader(ls: number, want: RegExp = /^\s*(?:async\s+)?(?:def|class)\s/): string | undefined {
    const t = this.text;
    let ind = /^[ \t]*/.exec(t.slice(ls))![0].length;
    let k = ls - 1;
    while (k > 0 && ind > 0) {
      const s = t.lastIndexOf("\n", k - 1) + 1;
      const line = t.slice(s, k);
      k = s - 1;
      if (!/\S/.test(line) || /^\s*#/.test(line)) continue;
      const li = /^[ \t]*/.exec(line)![0].length;
      if (li >= ind) continue;
      if (want.test(line)) return line;
      ind = li;
    }
    return undefined;
  }

  /** `return "gpt-4o"` inside a function whose name says it picks a tokenizer or an encoding. */
  private tokenizerReturn(str: StrTok): boolean {
    const t = this.text;
    const ls = lineStartOf(t, str.start);
    if (!/^\s*return\b/.test(t.slice(ls, str.start))) return false;
    if (this.lang === "python") {
      const def = this.enclosingPyHeader(ls, /^\s*(?:async\s+)?def\s/);
      return !!def && /def\s+\w*(?:token|encod)\w*\s*\(/i.test(def);
    }
    for (let b = this.L.enclosing(str.start); b; b = b.parent ?? undefined) {
      if (b.ch !== "{") continue;
      const pe = this.L.trimTriviaEnd(0, b.open);
      const head = t.slice(Math.max(0, pe - 300), pe);
      const m = /(?:function\s*\*?\s*([A-Za-z_$][\w$]*)\s*\([^)]*\)|([A-Za-z_$][\w$]*)\s*(?:=|:)\s*(?:async\s*)?(?:function\s*)?\([^)]*\)\s*(?::\s*[^=]+)?=?>?|([A-Za-z_$][\w$]*)\s*\([^)]*\)\s*(?::\s*[^{]+)?)\s*$/.exec(head);
      if (m) return /token|encod/i.test(m[1] ?? m[2] ?? m[3] ?? "");
    }
    return false;
  }

  /**
   * JS and TS: every use of `name` looks for each item inside another string: NAME.some((t) => id.includes(t)),
   * NAME.find((p) => id.startsWith(p)). The items are patterns to recognise models.
   */
  private onlySubstrings(name: string): boolean {
    if (this.lang === "python") return false;
    const t = this.text;
    const uses = this.cached(`count\u0000${name}`, () => this.usesOf(name));
    return (
      uses.length > 0 &&
      uses.every(([, end]) => {
        const m = /^\s*\.\s*(?:some|every|find|findIndex|filter)\s*\(\s*\(?\s*([A-Za-z_$][\w$]*)\s*(?::\s*\w+\s*)?\)?\s*=>\s*([^\n;]*)/.exec(t.slice(end, end + 300));
        return !!m && new RegExp(`\\.\\s*(?:includes|startsWith|endsWith|indexOf|match)\\s*\\(\\s*${escapeRe(m[1]!)}\\s*[,)]`).test(m[2]!);
      })
    );
  }

  /** Python: the parameter list of `def name(...)`. Returns the function body range, or null. */
  private pyDefScope(br: Bracket): [number, number] | null {
    if (this.lang !== "python") return null;
    return this.cached(`def\u0000${br.open}`, () => this.pyDefScopeOf(br));
  }

  private pyDefScopeOf(br: Bracket): [number, number] | null {
    const t = this.text;
    const c = this.callee(br.open);
    const ls = lineStartOf(t, c.start);
    if (!/^\s*(?:async\s+)?def\s+$/.test(t.slice(ls, c.start))) return null;
    const ind = /^[ \t]*/.exec(t.slice(ls))![0].length;
    let k = t.indexOf("\n", br.close);
    while (k >= 0 && k < t.length) {
      const nl = t.indexOf("\n", k + 1);
      const line = t.slice(k + 1, nl < 0 ? t.length : nl);
      if (/\S/.test(line) && !/^\s*#/.test(line) && /^[ \t]*/.exec(line)![0].length <= ind) return [br.close, k + 1];
      if (nl < 0) break;
      k = nl;
    }
    return [br.close, t.length];
  }

  /** Callee and key of each bracket around br, innermost first (a few levels). */
  private ancestry(br: Bracket): Array<{ callee?: string; key?: string }> {
    const out: Array<{ callee?: string; key?: string }> = [];
    let child: Bracket = br;
    let p = br.parent;
    for (let depth = 0; p && depth < 6; depth++, child = p, p = p.parent) {
      if (p.ch === "(") {
        const entries = this.entries(p, this.lang === "python" ? "py-call" : "js-call");
        const e = this.entryAround(entries, child);
        out.push({ callee: this.callee(p.open).text, key: e?.key });
      } else if (p.ch === "{" && !this.isBlock(p)) {
        const entries = this.entries(p, this.lang === "python" ? "py-dict" : "js-object");
        const e = this.entryAround(entries, child);
        out.push({ key: e?.key });
      }
    }
    return out;
  }

  /**
   * The object is the payload of a telemetry call, directly or under a properties key: capture("x", { model }),
   * posthog.capture({ event, properties: { model } }).
   */
  private eventPayload(br: Bracket): boolean {
    for (const a of this.ancestry(br).slice(0, 3)) {
      if (a.callee !== undefined) return EVENT_CALLEE.test(a.callee);
      if (a.key === undefined || !/^(?:properties|props|attributes|metadata|data|payload|event)$/.test(a.key)) return false;
    }
    return false;
  }

  /** Grader, assertion, unsupported endpoint or data table around a dict/object that holds a model key. */
  private containerRole(br: Bracket, entries: Entry[]): Role | null {
    return this.cached(`container\u0000${br.open}`, () => this.containerRoleOf(br, entries));
  }

  private containerRoleOf(br: Bracket, entries: Entry[]): Role | null {
    const type = entries.find((x) => x.key === "type");
    if (type && /score_model|label_model/.test(this.valueText(type))) return { t: "special", why: "grader" };
    const anc = this.ancestry(br);
    for (const a of anc) {
      if (a.key && /^(?:testing_criteria|graders?)$/.test(a.key)) return { t: "special", why: "grader" };
      if (a.callee && ASSERT_CALLEE.test(a.callee)) return { t: "special", why: "assert" };
      if (a.callee) {
        const o = sdkOther(a.callee);
        if (o) return o;
      }
    }
    const obj = entries.find((x) => x.kind === "key" && x.key === "object");
    if (obj && RESPONSE_OBJECT.test(this.valueText(obj).trim().replace(/\s+(?:as\s+const|satisfies\s+[\w$.]+)$/, ""))) {
      return { t: "special", why: "response" };
    }
    if (entries.some((x) => x.key && DATA_KEY.test(x.key))) return { t: "special", why: "data" };
    if (anc[0]?.key && DATA_PARENT_KEY.test(anc[0].key)) return { t: "special", why: "data" };
    return null;
  }

  private roleInBracket(str: StrTok, br: Bracket): Role | null {
    const py = this.lang === "python";
    // LIMITS['gpt-4o'].maxOutput, PRICES["gpt-4o"] = 2: a lookup in a table keyed by model, unless it is the model value.
    if (br.ch === "[" && this.subscriptKey(str, br)) return { t: "special", why: "table" };
    // new Map([["gpt-4o", "2027-01-14"], ...]): a model ID as the key of a table of numbers, flags or dates.
    if (br.ch === "[" && !py && this.pairTableKey(str, br)) return { t: "special", why: "table" };
    // (("gpt-4.1-mini",), 0.4, 1.6) or ["gpt-4o", 2.5, 10]: the key of a row of numbers (a price table).
    if ((br.ch === "[" || this.isTuple(br)) && this.rowKey(str, br)) return { t: "special", why: "table" };
    // _context_windows(("gpt-4o", "gpt-4o-mini"), 128_000): a group of names given a number by a table helper.
    if ((br.ch === "[" || this.isTuple(br)) && this.numberedGroup(str, br)) return { t: "special", why: "table" };
    // [("gpt-4o", "GPT-4o"), ...]: an ID next to its label in a list of options.
    // A loop that sends each ID of a row to a call (for model_name, label in tests: test_model(llm, model_name)) uses it.
    const fedRow = () => (br.ch === "[" || this.isTuple(br)) && this.entries(br, py ? "py-call" : "js-call")[0]?.start === str.start && this.pairIterated(br);
    if ((br.ch === "[" || this.isTuple(br)) && this.idLabelPair(str, br) && !fedRow()) return { t: "special", why: "catalog" };
    // (("gpt-4o-2024-05-13",), ModelDeprecation(...)), ("gemini-3-pro-preview", frozenset(...)): the key of a row whose
    // value is a record, in a table of such rows.
    if ((br.ch === "[" || this.isTuple(br)) && this.lang === "python" && this.recordRowKey(str, br) && !fedRow() && !this.fedGroup(br)) {
      return { t: "special", why: "table" };
    }
    // examples=["openai/gpt-4o-mini"], "examples": [...]: sample values in documentation.
    if (br.ch === "[" && this.holderKey(br) !== undefined && EXAMPLE_KEY.test(this.holderKey(br)!)) {
      return { t: "special", why: "label" };
    }
    // "enum": ["gpt-4o"], "discriminator_values": ["gpt-4o"]: the values a schema accepts, not one a call uses.
    if (br.ch === "[" && this.entryIsString(str, br) && SCHEMA_LIST_KEY.test(this.holderKey(br) ?? "")) return { t: "special", why: "catalog" };
    // ["gpt-4o", "gpt-4o-mini", ...] with no call around it: a list of known names.
    if ((br.ch === "[" || this.isTuple(br) || (py && br.ch === "{")) && this.listOfNames(str, br) && !fedRow()) return { t: "special", why: "catalog" };
    if (br.ch === "(") {
      // Agent[None, str]("..."): a generic class called with its type arguments is still Agent.
      const callee = this.callee(br.open).text.replace(/\[[^[\]]*\]$/, "");
      const entries = this.entries(br, py ? "py-call" : "js-call");
      const e = this.entryContaining(entries, str);
      if (!e) return { t: "other" };
      // replacement="gpt-4o" in ModelDeprecation(...): another model named as metadata.
      if (e.kind === "kw" && str.start >= e.valueStart && REPLACEMENT_KEY.test(e.key ?? "")) return { t: "special", why: "catalog" };
      const container = { br, entries };
      if (e.kind === "kw" && str.start >= e.valueStart && !sdkKind(callee)) {
        const entryRole = this.catalogEntry(entries, e);
        if (entryRole) return entryRole;
      }
      if (e.kind === "pos" && (NAME_CHECK_CALLEE.test(callee) || (callee === "" && br.parent?.ch === "(" && NAME_CHECK_CALLEE.test(this.callee(br.parent.open).text)))) {
        return { t: "special", why: "name-check" };
      }
      if (TOKENIZER_CALLEE.test(callee) && ((e.kind === "pos" && e.index === 0) || (e.kind === "kw" && /model/i.test(e.key ?? "")))) {
        return { t: "special", why: "tokenizer" };
      }
      if (ASSERT_CALLEE.test(callee)) return { t: "special", why: "assert" };
      if (py) {
        const def = this.pyDefScope(br);
        if (def) {
          if (e.kind === "kw" && str.start >= e.valueStart && MODEL_NAME.test(e.key!)) return { t: "modelish", name: e.key, scope: def };
          // def chat(messages, model: str = "gemini-4-helium"): a typed parameter default
          const typed = /^\s*\*{0,2}([A-Za-z_]\w*)\s*:[^=]*=\s*$/.exec(this.text.slice(e.start, str.start));
          if (typed && MODEL_NAME.test(typed[1]!)) return { t: "modelish", name: typed[1], scope: def };
          return { t: "other" };
        }
        const viaGetter = this.envGetterDefault(str, br, e, callee);
        if (viaGetter) return viaGetter;
        if (e.kind === "kw" && str.start >= e.valueStart) {
          const k = e.key!;
          if (k === "model") {
            const sk = sdkKind(callee);
            if (sk) return { t: "sdk", call: { kind: sk, container, model: e, label: "OpenAI SDK" } };
          }
          if (/model/i.test(k)) {
            const o = sdkOther(callee);
            if (o) return o;
          }
          if (k === "metadata" || k === "tags") return { t: "special", why: "data" };
          if ((k === "model" || k === "model_name") && PY_FRAMEWORK_KW.test(callee)) {
            return { t: "call", call: { kind: this.pyFrameworkKind(callee, entries), container, model: e, label: callee } };
          }
          // Gemini(id="gemini-3.6-flash"), OpenAIChat(id="gpt-4o"): a model class takes the ID as id=.
          if ((k === "id" || k === "model_id") && PY_MODEL_CLASS.test(callee)) {
            return { t: "call", call: { kind: "unknown", container, model: e, label: callee } };
          }
          if (/model/i.test(k)) return { t: "call", call: { kind: "unknown", container, model: e, label: callee } };
          return { t: "other" };
        }
        if (e.kind === "pos" && e.index === 0 && PY_FRAMEWORK_POS.test(callee)) {
          return { t: "call", call: { kind: this.pyFrameworkKind(callee, entries), container, model: e, label: callee } };
        }
        if (e.kind === "pos" && ENV_GETTER.test(callee)) return null;
        return { t: "other" };
      }
      // JS/TS call parens
      if (e.kind === "pos" && e.index === 0) {
        const base = callee.replace(/\.(chat|responses|completion|languageModel)$/, "");
        if (this.vercelProviders.has(base)) return this.vercelRole(br, callee);
        if (JS_FRAMEWORK_POS.test(callee)) {
          return { t: "call", call: { kind: "framework-chat", container, model: e, label: callee } };
        }
      }
      return { t: "other" };
    }
    if (br.ch === "{") {
      const entries = this.entries(br, py ? "py-dict" : "js-object");
      const e = this.entryContaining(entries, str);
      // A model ID as an object key is never a setting by itself: a table of numbers, flags or dates
      // ({ "gpt-4o": { input: 2.5 } }, { "gpt-4o": true }), a catalog ({ "gpt-4o": { name: "GPT-4o" } }) or a map
      // to a provider or an alias ({ "gpt-4o": "openai" }).
      if (e && e.kind === "key" && e.keyStart === str.start && str.end <= e.valueStart) {
        // An empty entry ({ "models": { "gpt-4o": {} } }) only switches the model on in a config: it stays as it is.
        if (/^\{\s*\}$/.test(this.valueText(e).trim())) return { t: "other" };
        return { t: "special", why: this.tableValue(e) ? "table" : "catalog" };
      }
      if (!e || e.kind !== "key" || str.start < e.valueStart || !e.key) return { t: "other" };
      const k = e.key;
      const container = { br, entries };
      // t('Leave empty to use {{model}}', { model: 'gpt-4o' }): values that fill in a translated message.
      if (this.cached(`i18n\u0000${br.open}`, () => i18nValueAt(this.L, this.text, str.start))) return { t: "special", why: "label" };
      // { "const": "gpt-4o" } in a schema (an item of oneOf or anyOf, or next to a type or title): an accepted value.
      if (k === "const" && this.schemaNode(br, entries)) return { t: "special", why: "catalog" };
      // The value side of an alias map: { "gpt-4o-latest": "gpt-4o" }.
      if (this.modelName(k) && /[\d-]/.test(k) && e.valueStart === str.start && e.valueEnd === str.end) return { t: "special", why: "catalog" };
      if (REPLACEMENT_KEY.test(k)) return { t: "special", why: "catalog" };
      // A JSON Schema default ({ "type": "string", "default": "gpt-4o-mini" }) or anything inside one: an editor hint.
      if (this.json && this.cached(`schemaDefault\u0000${br.open}\u0000${e.index}`, () => this.schemaDefaultAt(br, entries, e))) return { t: "special", why: "catalog" };
      const entryRole = this.catalogEntry(entries, e);
      if (entryRole) return entryRole;
      if (!DEFAULT_MODEL_KEY.test(k) && this.cached(`record\u0000${br.open}`, () => this.inCatalogRecord(br, entries))) return { t: "special", why: "catalog" };
      if (/model/i.test(k)) {
        const special = this.containerRole(br, entries);
        if (special) return special;
        if (!hasRequestKey(entries) && this.cached(`event\u0000${br.open}`, () => this.eventPayload(br))) return { t: "special", why: "telemetry" };
      }
      if (!py) {
        const p = br.parent;
        if (p && p.ch === "(") {
          const pe = this.entries(p, "js-call");
          if (pe[0] && pe[0].start === br.open && pe[0].end === br.close + 1) {
            const callee = this.callee(p.open).text;
            if (k === "model") {
              const sk = sdkKind(callee);
              if (sk) return { t: "sdk", call: { kind: sk, container, model: e, label: "OpenAI SDK" } };
            }
            if ((k === "model" || k === "modelName") && JS_FRAMEWORK_OBJ.test(callee)) {
              const responses = entries.some((x) => x.key === "useResponsesApi" && /true/.test(this.valueText(x)));
              return {
                t: "call",
                call: { kind: responses ? "framework-responses" : "framework-chat", container, model: e, label: callee },
              };
            }
          }
        }
      }
      if (k === "model") {
        const keys = new Set(entries.map((x) => x.key));
        if (keys.has("messages")) return { t: "call", call: { kind: "raw-chat", container, model: e, label: "HTTP body" } };
        if (keys.has("input")) return { t: "call", call: { kind: "raw-responses", container, model: e, label: "HTTP body" } };
      }
      if (/model/i.test(k)) return { t: "call", call: { kind: "unknown", container, model: e, label: "config" } };
      return { t: "other" };
    }
    return { t: "other" };
  }

  /** A JSON schema node: it has a type, title, description or $ref key, or it is an item of oneOf, anyOf or allOf. */
  private schemaNode(br: Bracket, entries: Entry[]): boolean {
    if (entries.some((x) => x.key !== undefined && /^(?:type|title|description|\$ref)$/.test(x.key))) return true;
    const list = br.parent;
    return !!list && list.ch === "[" && /^(?:oneOf|anyOf|allOf)$/.test(this.holderKey(list) ?? "");
  }

  private pyFrameworkKind(callee: string, entries: Entry[]): CallKind {
    if (/Responses/.test(callee)) return "framework-responses";
    if (entries.some((x) => x.key === "use_responses_api" && /True/.test(this.valueText(x)))) return "framework-responses";
    return "framework-chat";
  }

  private vercelRole(br: Bracket, callee: string): Role {
    // openai.responses(...) calls the Responses API, and since AI SDK 5 so does openai(...) or openai.languageModel(...).
    // openai.chat(...), older SDKs and other providers get the stricter Chat Completions rules.
    const base = callee.replace(/\.(?:chat|responses|completion|languageModel)$/, "");
    const responses =
      /\.responses$/.test(callee) || (this.aiSdkResponses && base !== "azure" && (callee === base || /\.languageModel$/.test(callee)));
    const kind: CallKind = responses ? "framework-responses" : "framework-chat";
    const o = br.parent;
    if (o && o.ch === "{") {
      const oe = this.entries(o, "js-object");
      const me = oe.find((x) => x.kind === "key" && x.key === "model" && x.valueStart <= br.open && br.close < x.valueEnd);
      const p = o.parent;
      if (me && p && p.ch === "(") {
        const pe = this.entries(p, "js-call");
        if (pe[0] && pe[0].start === o.open && VERCEL_GEN.test(this.callee(p.open).text)) {
          return { t: "call", call: { kind, container: { br: o, entries: oe }, model: me, label: "Vercel AI SDK" } };
        }
      }
    }
    // openai('gpt-4o') outside a generateText call: an AI SDK model, whose effort is set in providerOptions.openai.
    return { t: "modelish", aiSdk: true };
  }

  /** The string is the key of a [key, value] pair given to new Map([...]) or Object.fromEntries([...]), and the value is a table cell. */
  private pairTableKey(str: StrTok, br: Bracket): boolean {
    const list = br.parent;
    const call = list?.parent;
    if (!list || list.ch !== "[" || !call || call.ch !== "(" || !PAIR_TABLE_CALLEE.test(this.callee(call.open).text)) return false;
    const args = this.entries(call, "js-call");
    if (!args[0] || args[0].start !== list.open || args[0].end !== list.close + 1) return false;
    const pair = this.entries(br, "js-call");
    if (pair.length !== 2 || pair[0]!.start !== str.start || pair[0]!.end !== str.end) return false;
    return pair[1]!.end - pair[1]!.start <= 40 && TABLE_SCALAR.test(this.text.slice(pair[1]!.start, pair[1]!.end));
  }

  valueText(e: Entry): string {
    return this.text.slice(e.valueStart, e.valueEnd);
  }

  /** A bracket held, at any of a few levels, by an `examples` (or samples, suggestions) key or keyword. */
  private underExamples(br: Bracket): boolean {
    let b: Bracket | null = br;
    for (let depth = 0; b && depth < 6; depth++, b = b.parent) {
      const cur: Bracket = b;
      if (cur.ch === "{" && this.isBlock(cur)) return false;
      const hit = this.cached(`examples\u0000${cur.open}`, () => {
        const k = this.holderKey(cur);
        return k !== undefined && EXAMPLE_KEY.test(k);
      });
      if (hit) return true;
    }
    return false;
  }

  /** The key or keyword that holds a bracket as its value in the call or object around it. */
  private holderKey(br: Bracket): string | undefined {
    const p = br.parent;
    if (!p || p.ch === "[" || (p.ch === "{" && this.isBlock(p))) return undefined;
    const py = this.lang === "python";
    const entries = this.entries(p, p.ch === "(" ? (py ? "py-call" : "js-call") : py ? "py-dict" : "js-object");
    return this.entryAround(entries, br)?.key;
  }

  /** A Python tuple: parentheses with no callee before them. */
  private isTuple(br: Bracket): boolean {
    if (this.lang !== "python" || br.ch !== "(") return false;
    const c = this.callee(br.open).text;
    return c === "" || /^(?:in|not|and|or|if|elif|while|return|yield|else|for|assert|await|is)$/.test(c);
  }

  /** True when the entry is exactly one string literal. */
  private isStringEntry(e: Entry): boolean {
    const s = this.L.strByStart.get(e.start);
    return e.kind === "pos" && !!s && s.end === e.end && s.q !== "/";
  }

  /**
   * The string is the key of a row of numbers: ("gpt-4o", 2.5, 10.0), or the only names of a row whose first item is
   * a tuple or list of names ((("gpt-4.1-mini",), 0.4, 1.6)). Two numbers or more after it.
   */
  private rowKey(str: StrTok, br: Bracket): boolean {
    const mode = this.lang === "python" ? "py-call" : "js-call";
    const entries = this.entries(br, mode);
    const first = entries[0];
    if (!first) return false;
    const isNumber = (x: Entry) => x.end - x.start <= 40 && /^[-+]?(?:\d[\d_]*(?:\.\d*)?|\.\d+)(?:[eE][-+]?\d+)?$/.test(this.text.slice(x.start, x.end));
    // two numbers or more, or one when the row sits in a list of two rows or more: [("gpt-4o", 128000), ...]
    const numbers = (rest: Entry[], row: Bracket) =>
      rest.length >= 1 && rest.every(isNumber) && (rest.length >= 2 || this.inTableOfRows(row, mode));
    if (first.start === str.start && first.end === str.end && numbers(entries.slice(1), br)) return true;
    // a tuple or list of names that is the first item of a row
    const parent = br.parent;
    if (!parent || !(parent.ch === "[" || this.isTuple(parent)) || !entries.every((x) => this.isStringEntry(x))) return false;
    const pe = this.entries(parent, mode);
    if (!pe[0] || pe[0].start !== br.open || pe[0].end !== br.close + 1) return false;
    return numbers(pe.slice(1), parent);
  }

  /**
   * A tuple or list of names given as the first argument of a call whose other arguments are all numbers:
   * _model_context_windows(("gpt-4o", "gpt-4o-mini"), 128_000). The helper maps each name to the number: a table.
   */
  private numberedGroup(str: StrTok, br: Bracket): boolean {
    const mode = this.lang === "python" ? "py-call" : "js-call";
    const own = this.entries(br, mode);
    if (!own.length || !own.every((x) => this.isStringEntry(x)) || !this.entryIsString(str, br)) return false;
    const call = br.parent;
    if (!call || call.ch !== "(" || this.isTuple(call) || !this.callee(call.open).text) return false;
    const args = this.entries(call, mode);
    if (args.length < 2 || args[0]!.start !== br.open || args[0]!.end !== br.close + 1) return false;
    return args.slice(1).every((x) => x.kind === "pos" && x.end - x.start <= 40 && /^[-+]?(?:\d[\d_]*(?:\.\d*)?|\.\d+)(?:[eE][-+]?\d+)?$/.test(this.text.slice(x.start, x.end)));
  }

  /**
   * Python: the string (or a tuple of names that holds it) is the first item of a row whose other items are records
   * (ModelDeprecation(...), frozenset(...), a dict), and the row sits in a list or tuple of rows.
   */
  private recordRowKey(str: StrTok, br: Bracket): boolean {
    const mode = "py-call";
    const own = this.entries(br, mode);
    let row: Bracket = br;
    let rowEntries = own;
    // a tuple of names that is the first item of the row: ((names...), Record(...))
    const parent = br.parent;
    const pe = parent && (parent.ch === "[" || this.isTuple(parent)) && own.length && own.every((x) => this.isStringEntry(x)) ? this.entries(parent, mode) : undefined;
    if (pe?.[0] && pe[0].start === br.open && pe[0].end === br.close + 1 && pe.length >= 2) {
      rowEntries = pe;
      row = parent!;
    } else if (!own[0] || own[0].start !== str.start || own[0].end !== str.end) return false;
    const rest = rowEntries.slice(1);
    if (!rest.length) return false;
    const isRecord = (x: Entry): boolean => {
      if (x.kind !== "pos") return false;
      // a constant that holds the record: ("gemini-4-argon", _NATIVE_MIME_TYPES), ((names...), _AZURE_OPENAI)
      if (/^_*[A-Z][A-Z0-9_]*$/.test(this.text.slice(x.start, x.end))) return true;
      const b = this.L.brByOpen.get(x.end - 1) ? undefined : this.L.brByClose.get(x.end - 1);
      if (!b) return false;
      if (b.ch === "{") return b.open === x.start;
      if (b.ch !== "(") return false;
      const c = this.callee(b.open);
      return c.start === x.start && RECORD_CALLEE.test(c.text);
    };
    if (!rest.every(isRecord)) return false;
    const table = row.parent;
    return !!table && (table.ch === "[" || this.isTuple(table) || table.ch === "{");
  }

  /** A tuple of names whose row is iterated and whose names go to a model setting (for names, cfg in CASES: ...). */
  private fedGroup(br: Bracket): boolean {
    const p = br.parent;
    return !!p && (p.ch === "[" || this.isTuple(p)) && this.pairIterated(p);
  }

  /** The row is one of two items or more of a list or tuple, each a bracket (a table of rows). */
  private inTableOfRows(row: Bracket, mode: EntryMode): boolean {
    const p = row.parent;
    if (!p || !(p.ch === "[" || this.isTuple(p))) return false;
    const items = this.entries(p, mode);
    return items.length >= 2 && items.every((x) => this.L.brByOpen.get(x.start)?.close === x.end - 1);
  }

  /**
   * ("gpt-4o", "GPT-4o") in a list of such pairs: an option list or a choices table (an ID next to its label), as in
   * Django choices or a provider's list of (id, name) pairs.
   */
  private idLabelPair(str: StrTok, br: Bracket): boolean {
    const mode = this.lang === "python" ? "py-call" : "js-call";
    const entries = this.entries(br, mode);
    if (entries.length !== 2 || entries[0]!.start !== str.start || entries[0]!.end !== str.end || !this.isStringEntry(entries[1]!)) return false;
    const s = this.L.strByStart.get(entries[1]!.start)!;
    const label = this.text.slice(s.cs, s.ce);
    const p = br.parent;
    return /\s|[A-Z]/.test(label) && !!p && (p.ch === "[" || this.isTuple(p));
  }

  /**
   * The string is an item of a list, tuple or set of names that no call takes: two names or more, or one under a name
   * that says it is a list (OPENAI_MODELS, SUPPORTED, RETIRED_ALIASES). A list of fallbacks, a list inside a request
   * body and a list passed to a call stay as they are.
   */
  private listOfNames(str: StrTok, br: Bracket): boolean {
    return this.cached(`names\u0000list\u0000${br.open}`, () => this.listOfNamesAt(br)) && this.entryIsString(str, br) && !this.indexedDefault(str, br);
  }

  /** The name a bracket is assigned to on its line: `MODELS = [`, `const models = new Set([`, `X: list[str] = (`. */
  private directOwner(br: Bracket): string | undefined {
    const t = this.text;
    const pre = t.slice(lineStartOf(t, br.open), br.open);
    return /(?:^|[^\w$.])((?:self\.|this\.)?[A-Za-z_$][\w$]*)\s*(?::[^=]*)?=\s*(?:new\s+Set\s*\(\s*|(?:set|frozenset|tuple|list)\s*\(\s*|Object\.freeze\s*\(\s*)?$/.exec(pre)?.[1];
  }

  /**
   * models[0], MODELS[-1], models.at(0): the code picks one item of the list by position, a default a call gets. True
   * when the string is that item.
   */
  private indexedDefault(str: StrTok, br: Bracket): boolean {
    const owner = this.directOwner(br);
    if (!owner) return false;
    const reads = this.cached(`indexReads\u0000${owner}`, () => {
      const out = new Set<number>();
      const n = escapeRe(owner.replace(/^(?:self|this)\./, ""));
      const re = new RegExp(`(?<![\\w$.])(?:(?:self|this)\\s*\\.\\s*)?${n}\\s*(?:\\[\\s*(-?\\d+)\\s*\\]|\\.\\s*at\\s*\\(\\s*(-?\\d+)\\s*\\))`, "g");
      let m: RegExpExecArray | null;
      while ((m = re.exec(this.text))) {
        if (this.L.inComment(m.index) || this.L.stringAt(m.index)) continue;
        if (/^\s*=(?!=)/.test(this.text.slice(m.index + m[0].length, m.index + m[0].length + 4))) continue;
        out.add(Number(m[1] ?? m[2]));
      }
      return out;
    });
    if (!reads.size) return false;
    const entries = this.entries(br, this.lang === "python" ? "py-call" : "js-call");
    const i = entries.findIndex((x) => x.start === str.start);
    return i >= 0 && (reads.has(i) || reads.has(i - entries.length));
  }

  /** `name` is used as a fallback value: d.get(k, NAME[k]), x or NAME, x ?? NAME, x || NAME[0]. */
  private usedAsFallback(name: string): boolean {
    return this.cached(`fallbackUse\u0000${name}`, () => {
      const n = escapeRe(name.replace(/^(?:self|this)\./, ""));
      const re = new RegExp(`(?:\\.\\s*get\\s*\\([^()\\n]*?,\\s*|(?<![\\w$])or\\s+|\\?\\?\\s*|\\|\\|\\s*)(?:(?:self|this)\\s*\\.\\s*)?${n}(?![\\w$])`, "g");
      let m: RegExpExecArray | null;
      while ((m = re.exec(this.text))) {
        if (!this.L.inComment(m.index) && !this.L.stringAt(m.index)) return true;
      }
      return false;
    });
  }

  /** The bracket of a whole statement: the outermost bracket around br that is not a block. */
  private statementBracket(br: Bracket): Bracket {
    let top = br;
    for (let p = br.parent, depth = 0; p && depth < 12; p = p.parent, depth++) {
      if (p.ch === "{" && this.isBlock(p)) break;
      top = p;
    }
    return top;
  }

  /**
   * The list that holds this (id, label) pair is iterated, and the loop variable at the ID's place goes to a model
   * setting or to a call named for a model (test_model, run_llm, chat, generate).
   */
  private pairIterated(pair: Bracket): boolean {
    const list = pair.parent;
    if (!list || !(list.ch === "[" || this.isTuple(list))) return false;
    const owner = this.directOwner(list);
    if (!owner) return false;
    return this.cached(`pairIter\u0000${owner}`, () => {
      const n = escapeRe(owner.replace(/^(?:self|this)\./, ""));
      const loops = [
        new RegExp(`\\bfor\\s+\\(?\\s*([A-Za-z_]\\w*)\\s*,[^\\n]*?\\bin\\s+(?:self\\.)?${n}(?!\\w)`, "g"),
        new RegExp(`\\bfor\\s*\\(\\s*(?:const|let|var)\\s+\\[\\s*([A-Za-z_$][\\w$]*)[^\\]]*\\]\\s+of\\s+(?:this\\.)?${n}(?![\\w$])`, "g"),
        new RegExp(`(?<![\\w$.])(?:this\\.|self\\.)?${n}\\s*\\.\\s*(?:map|forEach|flatMap)\\s*\\(\\s*(?:async\\s*)?\\(\\s*\\[\\s*([A-Za-z_$][\\w$]*)`, "g"),
      ];
      for (const re of loops) {
        let m: RegExpExecArray | null;
        while ((m = re.exec(this.text))) {
          if (this.L.inComment(m.index) || this.L.stringAt(m.index)) continue;
          const from = m.index + m[0].length;
          const to = Math.min(this.text.length, from + 3000);
          if (this.modelSettingIn(m[1]!, from, to) || this.callArgIn(m[1]!, from, to)) return true;
        }
      }
      return false;
    });
  }

  /** `v` is passed as an argument to a call named for a model (test_model(llm, v), generate(v)) in [from, to). */
  private callArgIn(v: string, from: number, to: number): boolean {
    for (const [k] of this.nameMatches(v, false, from, to)) {
      if (this.L.inComment(k) || this.L.stringAt(k)) continue;
      const b = this.L.enclosing(k);
      if (!b || b.ch !== "(") continue;
      const c = this.callee(b.open).text;
      if (!c) continue;
      const last = c.slice(c.lastIndexOf(".") + 1);
      if (CALLISH.test(last)) return true;
    }
    return false;
  }

  private entryIsString(str: StrTok, br: Bracket): boolean {
    const e = this.entryContaining(this.entries(br, this.lang === "python" ? "py-call" : "js-call"), str);
    return !!e && e.start === str.start && e.end === str.end;
  }

  private listOfNamesAt(br: Bracket): boolean {
    const py = this.lang === "python";
    const entries = this.entries(br, py ? "py-call" : "js-call");
    if (!entries.length || !entries.every((x) => this.isStringEntry(x))) return false;
    const t = this.text;
    const ns = this.L.skipTrivia(br.close + 1, t.length);
    const method = /^\.\s*(includes|indexOf|some|find|has|map|forEach|flatMap|filter|every|reduce)\b/.exec(t.slice(ns, ns + 20));
    // [...].map(id => [id, x]) inside Object.fromEntries or new Map builds a table keyed by the names, unless the
    // callback sends each name to a model.
    let tableBuilder = false;
    if (method && (method[1] === "map" || method[1] === "flatMap") && br.parent?.ch === "(") {
      const callee = this.callee(br.parent.open).text.replace(/^(?:\.\.\.|new\s+)/, "");
      const cbOpen = this.L.skipTrivia(ns + method[0].length, t.length);
      const cb = this.L.brByOpen.get(cbOpen);
      if (PAIR_TABLE_CALLEE.test(callee) && cb && cb.ch === "(") {
        const param = /^\(\s*(?:async\s*)?\(?\s*([A-Za-z_$][\w$]*)/.exec(t.slice(cb.open, cb.close));
        tableBuilder = !param || !this.modelSettingIn(param[1]!, cb.open, cb.close + 1);
      }
    }
    // `for m in ("gpt-4o", "gpt-4.1")` inside a comprehension or a loop: the loop sends each name.
    const own = t.slice(Math.max(lineStartOf(t, br.open), br.open - 200), br.open);
    if (/(?:^|[^\w$.])(?:in|of)\s*$/.test(own) && /\bfor\b/.test(own)) return this.dictCompKeys(br, own);
    // Walk out to the statement: a call around the list means the list is an argument.
    let owner: string | undefined;
    let capabilityMap = false;
    let child: Bracket = br;
    for (let p = br.parent, depth = 0; p && depth < 8; child = p, p = p.parent, depth++) {
      if (p.ch === "(") {
        const callee = this.callee(p.open).text;
        if (callee === "" || COLLECTION_CALLEE.test(callee) || (tableBuilder && depth === 0)) continue;
        // const [modelOptions, setModelOptions] = useState([...]): options held in React state, unless the name says the
        // page uses each one (selectedModels).
        if (depth === 0 && /^(?:React\.)?useState(?:<[^()]*>)?$/.test(callee)) {
          const st = /\[\s*([A-Za-z_$][\w$]*)\s*,[^\]=]*\]\s*=\s*(?:React\.)?useState\s*(?:<[^()]*>)?\s*$/.exec(t.slice(Math.max(0, p.open - 200), p.open));
          if (st && !/select|active|chosen|picked|enabled|compar|current|default/i.test(st[1]!)) {
            owner = st[1];
            continue;
          }
        }
        // z.enum([...]), Type.Union, yup.oneOf([...]): the values a schema accepts, not the one a call uses.
        if (depth === 0 && SCHEMA_ENUM_CALLEE.test(callee)) {
          return entries.some((x) => {
            const st = this.L.strByStart.get(x.start)!;
            return this.modelName(t.slice(st.cs, st.ce));
          });
        }
        return false;
      }
      if (p.ch === "{") {
        if (this.isBlock(p)) break;
        const pe = this.entries(p, py ? "py-dict" : "js-object");
        // A request key counts unless its value is a list of names itself: { "temperature": ["gpt-4o-mini"] } maps a
        // feature to the models that support it.
        if (pe.some((x) => x.key && REQUEST_KEY.test(x.key) && !this.stringListValue(x))) return false;
        const holder = this.entryAround(pe, child);
        if (holder?.key !== undefined && owner === undefined) {
          owner = holder.key;
          // JSON capability maps: { "attachment": [...], "temperature": [...] }, each key a feature, each list models.
          if (this.json && !MODEL_NAME.test(owner) && pe.filter((x) => this.stringListValue(x)).length >= 2) capabilityMap = true;
        }
      }
    }
    // A loop over the list, a membership check or a method call on it uses the names: not a list kept for reference.
    const pre = t.slice(lineStartOf(t, child.open), child.open);
    if (/(?:^|[^\w$.])(?:in|of)\s*\(?\s*$/.test(pre)) return false;
    if (method && !tableBuilder) return false;
    if (owner === undefined) {
      const m = /([A-Za-z_$][\w$]*)\s*(?::[^=]*)?=\s*(?:new\s+Set\s*\(\s*|(?:set|frozenset|tuple)\s*\(\s*)?$/.exec(pre);
      if (m) owner = m[1];
    }
    // A list of fallbacks or a default routing chain (fallback_models, DEFAULT_TIERS = {"cheap": [...]}) is what calls
    // get, and so is a list the code uses as a fallback value (tiers.get(t, DEFAULT_TIERS[t]), x or DEFAULT_MODELS).
    // A default catalog (defaultModels, the models offered when none are configured) stays a list of names.
    const stmtOwner = this.directOwner(this.statementBracket(br));
    const catalogWord = /supported|known|allowed|available|catalog|registry|aliases|retired|deprecated|legacy/i;
    const defaultish = (x: string | undefined) =>
      x !== undefined && !catalogWord.test(x) && (/fallback/i.test(x) || (/default/i.test(x) && /tier|chain|rout|priorit|order|prefer|cascade|sequence/i.test(x)));
    if (defaultish(owner) || defaultish(stmtOwner) || (stmtOwner !== undefined && this.usedAsFallback(stmtOwner))) return false;
    // A list a loop sends to the API: for (const id of MODELS) create({ model: id }), MODELS.map((m) => ...), for m in MODELS.
    if (owner !== undefined && this.iteratedIntoModel(owner)) return false;
    // A list fed to a parametrized test (@pytest.mark.parametrize("model", MODELS), it.each(MODELS)): each name is a
    // case the test runs, so whether it counts is up to the test.
    if (owner !== undefined && this.parametrizes(owner)) return false;
    // Names of models, not dates or other strings: ["gpt-4o", "2027-01-14"] is a row, not a list of names.
    const values = entries.map((x) => {
      const s = this.L.strByStart.get(x.start)!;
      return t.slice(s.cs, s.ce);
    });
    const names = values.filter((v) => this.modelName(v)).length;
    if (names >= 2 || (capabilityMap && names >= 1)) return true;
    // FREE_MODEL_EXCEPTIONS = [...], used only in FREE_MODEL_EXCEPTIONS.includes(id): an allow-list for a name check.
    if (names >= 1 && stmtOwner !== undefined && /^[A-Z][A-Z0-9_]*$/.test(stmtOwner) && (this.onlyChecked(stmtOwner) || this.onlySubstrings(stmtOwner))) return true;
    // Under a name that says it is a list (LEGACY_MODELS, SUPPORTED): every item one word, at least one a model.
    return owner !== undefined && CATALOG_NAME.test(owner) && values.every((v) => /^[\w.:/@-]+$/.test(v)) && (names >= 1 || values.length >= 2);
  }

  /**
   * Python: the names of `{ name: Record(...) for name in ("gpt-4o", "gpt-4.1") }`, where the value does not use the
   * loop variable: the names are only the keys of a table.
   */
  private dictCompKeys(br: Bracket, own: string): boolean {
    const comp = br.parent;
    const v = /\bfor\s+([A-Za-z_]\w*)\s+in\s*$/.exec(own)?.[1];
    if (this.lang !== "python" || !comp || comp.ch !== "{" || !v) return false;
    const forPos = this.text.lastIndexOf("for", br.open);
    if (forPos <= comp.open) return false;
    const m = new RegExp(`^\\s*${v}\\s*:([\\s\\S]*)$`).exec(this.text.slice(comp.open + 1, forPos));
    return !!m && !new RegExp(`(?<![\\w.])${v}(?!\\w)`).test(m[1]!);
  }

  /** The entry's value is a list of plain strings: ["gpt-4o-mini", "codestral-2508"]. */
  private stringListValue(e: Entry): boolean {
    const b = this.L.brByOpen.get(this.L.skipTrivia(e.valueStart, e.valueEnd));
    if (!b || b.ch !== "[" || b.close !== this.L.trimTriviaEnd(e.valueStart, e.valueEnd) - 1) return false;
    const es = this.entries(b, this.lang === "python" ? "py-call" : "js-call");
    return es.length > 0 && es.every((x) => this.isStringEntry(x));
  }

  /**
   * JSON Schema: the entry is a "default" of a schema node ({ "type": "string", "default": "gpt-4o-mini" }), or sits
   * inside the value of one ("default": [{ "model": "claude-3-7-sonnet-latest" }]). Only in a JSON file that is a
   * schema ($schema, or "properties" near the top).
   */
  private schemaDefaultAt(br: Bracket, entries: Entry[], e: Entry): boolean {
    if (!this.cached("isSchema", () => /"\$schema"\s*:|"properties"\s*:\s*\{/.test(this.text.slice(0, 4000)))) return false;
    if (e.key === "default" && (this.schemaNode(br, entries) || this.propertyNode(br))) return true;
    let child: Bracket = br;
    for (let b = br.parent, depth = 0; b && depth < 6; child = b, b = b.parent, depth++) {
      if (b.ch !== "{") continue;
      const es = this.entries(b, "js-object");
      const holder = this.entryAround(es, child);
      if (holder?.key === "default" && this.schemaNode(b, es)) return true;
    }
    return false;
  }

  /** JSON Schema: the object is the node of a named property ("properties": { "model": { ... } }). */
  private propertyNode(br: Bracket): boolean {
    const props = br.parent;
    const holder = props?.parent;
    if (!props || props.ch !== "{" || !holder || holder.ch !== "{") return false;
    return this.entryAround(this.entries(holder, "js-object"), props)?.key === "properties";
  }

  /** `name` is given to a parametrized test: @pytest.mark.parametrize("model", NAME), test.each(NAME), it.each(NAME). */
  private parametrizes(name: string): boolean {
    return this.cached(`params\u0000${name}`, () => {
      const n = escapeRe(name);
      const re = new RegExp(`\\bparametrize\\s*\\([^()]*?,\\s*(?:self\\.)?${n}\\s*[,)]|\\b(?:it|test|describe)\\s*\\.\\s*each\\s*\\(\\s*${n}\\s*\\)`, "g");
      let m: RegExpExecArray | null;
      while ((m = re.exec(this.text))) if (!this.L.inComment(m.index) && !this.L.stringAt(m.index)) return true;
      return false;
    });
  }

  /**
   * True when a loop over `name` (for...of, for...in, .map, .forEach, .flatMap, a comprehension) passes each item to a
   * model setting in this file: `model: id`, `model=m`, `model: openai(id)`, or the shorthand `{ model }`.
   */
  private iteratedIntoModel(name: string): boolean {
    return this.cached(`iterModel\u0000${name}`, () => {
      const n = escapeRe(name);
      const loops = [
        new RegExp(`\\bfor\\s*\\(\\s*(?:const|let|var)\\s+([A-Za-z_$][\\w$]*)\\s+of\\s+(?:this\\.)?${n}(?![\\w$])`, "g"),
        new RegExp(`\\bfor\\s+([A-Za-z_]\\w*)\\s+in\\s+(?:self\\.)?${n}(?!\\w)`, "g"),
        new RegExp(`(?<![\\w$.])(?:this\\.|self\\.)?${n}\\s*\\.\\s*(?:map|forEach|flatMap)\\s*\\(\\s*(?:async\\s*)?\\(?\\s*([A-Za-z_$][\\w$]*)`, "g"),
      ];
      for (const re of loops) {
        let m: RegExpExecArray | null;
        while ((m = re.exec(this.text))) {
          if (this.L.inComment(m.index) || this.L.stringAt(m.index)) continue;
          if (this.modelSettingIn(m[1]!, 0, this.text.length)) return true;
        }
      }
      return false;
    });
  }

  /** A model key or keyword in [from, to) whose value is `v` or a call on `v`: model: v, model=v, "model": provider(v), { model }. */
  private modelSettingIn(v: string, from: number, to: number): boolean {
    const n = escapeRe(v);
    const seg = this.text.slice(from, to);
    if (new RegExp(`["']?\\b(?:model|modelId|model_?name|modelName|engine|deployment)["']?\\s*[:=](?!=)\\s*(?:[\\w$.]+\\(\\s*)?${n}(?![\\w$])`).test(seg)) return true;
    return v === "model" && /[{,]\s*model\s*[,}]/.test(seg);
  }

  /**
   * The value of a catalog entry or an option: a label shown to people ({ label: "gpt-4o" }), the id of an option
   * that has a label ({ label: "GPT-4o", value: "gpt-4o" }), or any value of an entry with two metadata keys or more
   * and no request keys (CatalogModel(slug="gpt-4o", display_name=..., context_window=...)).
   */
  private catalogEntry(entries: Entry[], e: Entry): Role | null {
    const k = e.key;
    if (!k) return null;
    // defaultModelId, default_model: the model a provider uses when none is picked, even in a described provider.
    if (DEFAULT_MODEL_KEY.test(k)) return null;
    if (LABEL_KEY.test(k)) return { t: "special", why: "label" };
    const keys = entries.map((x) => x.key).filter((x): x is string => x !== undefined);
    if (hasRequestKey(entries)) return null;
    if (ENTRY_ID_KEY.test(k) && keys.some((x) => x !== k && LABEL_KEY.test(x) && x !== "description")) return { t: "special", why: "catalog" };
    // { id: "gpt-4o", name: "GPT-4o" }, CatalogModel(slug="gpt-4o", name=...): an id next to a display name
    if (/^(?:id|slug|model_?id|modelId|value|key)$/.test(k) && keys.includes("name")) return { t: "special", why: "catalog" };
    if (keys.filter((x) => x !== k && META_KEY.test(x)).length >= 2) return { t: "special", why: "catalog" };
    return null;
  }

  /**
   * The object (or an object it sits in, up to two levels up) describes a model in a catalog, and none of them is a
   * request: it has a pricing table, a display name next to the ID (modelName: "GPT-4o"), or a display name and other
   * metadata; or it is the value of an entry keyed by a model ID ({ "gpt-4o": { googleModelId: "gpt-4o" } }); or it is
   * an option ({ id: "tts-1" }) in a list of options or a list named as models (available_models = [{ "id": ... }]).
   */
  private inCatalogRecord(br: Bracket, entries: Entry[]): boolean {
    const mode: EntryMode = this.lang === "python" ? "py-dict" : "js-object";
    let b: Bracket | undefined = br;
    for (let depth = 0, objects = 0; b && objects < 3 && depth < 8; depth++, b = b.parent ?? undefined) {
      if (b.ch === "[") continue;
      if (b.ch === "(") {
        if (COLLECTION_CALLEE.test(this.callee(b.open).text)) continue;
        return false;
      }
      if (this.isBlock(b)) return false;
      const es = objects === 0 ? entries : this.entries(b, mode);
      objects++;
      if (hasRequestKey(es)) return false;
      if (this.describesModel(es)) return true;
      const p = b.parent;
      if (p && p.ch === "{" && !this.isBlock(p)) {
        const holder = this.entryAround(this.entries(p, mode), b);
        // Bedrock cross-region inference profiles put a region before the ID: us.anthropic..., eu.amazon..., global....
        const hk = holder?.kind === "key" && holder.keyStart !== undefined ? holder.key : undefined;
        if (hk && /[\d-]/.test(hk) && (this.modelName(hk) || this.modelName(hk.replace(/^(?:us|eu|apac|global|jp|au|ca|us-gov)\./, "")))) return true;
      }
      if (objects === 1 && p && p.ch === "[" && (this.optionList(es, p) || this.cached(`idRows\u0000${p.open}`, () => this.idRecordList(p)))) return true;
    }
    return false;
  }

  /** Keys of an object that describe a model for people or for billing. */
  private describesModel(es: Entry[]): boolean {
    let display = false;
    let meta = 0;
    for (const x of es) {
      const k = x.key;
      if (!k) continue;
      if (/^(?:pricing|prices?)$/i.test(k)) return true;
      const str = this.L.strByStart.get(x.valueStart);
      const v = str && str.end === x.valueEnd ? this.text.slice(str.cs, str.ce) : undefined;
      // modelName: "GPT-4o" is a display name; modelName: "gpt-4o" is LangChain's model setting.
      if (/^(?:model_?name|modelName)$/.test(k) && v !== undefined && /[A-Z\s]/.test(v)) return true;
      if (/^(?:display_?name|displayName|label|title)$/.test(k) && v !== undefined) display = true;
      else if (META_KEY.test(k)) meta++;
    }
    return display && meta >= 1;
  }

  /**
   * A list of three or more objects that each name a model in an id key and hold no request keys: a table of per-model
   * settings or capabilities ([{ id: "gemini-3.7-flash", default: "MEDIUM" }, ...]), not requests.
   */
  private idRecordList(list: Bracket): boolean {
    const py = this.lang === "python";
    const mode: EntryMode = py ? "py-dict" : "js-object";
    const items = this.entries(list, py ? "py-call" : "js-call");
    if (items.length < 3) return false;
    return items.every((it) => {
      const ob = this.L.brByOpen.get(it.start);
      if (!ob || ob.ch !== "{" || ob.close + 1 !== it.end) return false;
      const ie = this.entries(ob, mode);
      if (hasRequestKey(ie)) return false;
      const id = ie.find((x) => x.kind === "key" && x.key !== undefined && /^(?:id|model_?id|modelId|slug)$/.test(x.key));
      const str = id ? this.L.strByStart.get(id.valueStart) : undefined;
      return !!str && str.end === id!.valueEnd && this.modelName(this.text.slice(str.cs, str.ce));
    });
  }

  /** An object of only an id, name or label, in a list of two or more such options or in a list named as models. */
  private optionList(es: Entry[], list: Bracket): boolean {
    const OPTION_KEY = /^(?:id|name|value|label|title|display_?name|displayName|description)$/;
    if (!es.length || !es.every((x) => x.kind === "key" && x.key !== undefined && OPTION_KEY.test(x.key))) return false;
    const mode: EntryMode = this.lang === "python" ? "py-dict" : "js-object";
    const items = this.entries(list, this.lang === "python" ? "py-call" : "js-call");
    const allOptions =
      items.length >= 2 &&
      items.every((it) => {
        const ob = this.L.brByOpen.get(it.start);
        if (!ob || ob.ch !== "{" || ob.close + 1 !== it.end) return false;
        const ie = this.entries(ob, mode);
        return ie.length > 0 && ie.every((x) => x.kind === "key" && x.key !== undefined && OPTION_KEY.test(x.key));
      });
    if (allOptions) return true;
    const pre = this.text.slice(lineStartOf(this.text, list.open), list.open);
    const owner = /([A-Za-z_$][\w$]*)["']?\s*(?::[^=]*)?[=:]\s*$/.exec(pre)?.[1];
    return owner !== undefined && (CATALOG_NAME.test(owner) || /available|options|choices/i.test(owner));
  }

  /**
   * A comma-separated list of two or more model names in one string ("gpt-4o,gpt-4o-mini") or in Python strings joined
   * by being written next to each other ("gpt-4.1," "gpt-4o,").
   */
  private commaList(str: StrTok): boolean {
    const L = this.L;
    const t = this.text;
    const run: StrTok[] = [str];
    if (this.lang === "python") {
      for (let cur = str; ; ) {
        const pe = L.trimTriviaEnd(0, cur.start);
        const prev = pe > 0 ? L.stringAt(pe - 1) : undefined;
        if (!prev || prev.end !== pe || prev.q === "/" || prev === cur) break;
        run.unshift(prev);
        cur = prev;
      }
      for (let cur = str; ; ) {
        const next = L.strByStart.get(L.skipTrivia(cur.end, t.length));
        if (!next || next.q === "/") break;
        run.push(next);
        cur = next;
      }
    }
    const joined = run.map((x) => t.slice(x.cs, x.ce)).join("");
    if (joined.length > 4000 || !/^\s*[\w.:/@-]+(?:\s*,\s*[\w.:/@-]+)+\s*,?\s*$/.test(joined)) return false;
    return joined.split(",").filter((x) => this.modelName(x.trim())).length >= 2;
  }

  /** A number, a flag, an empty value, a date, or an object of only those (a price, limit or date row). */
  private tableValue(e: Entry): boolean {
    const scalar = TABLE_SCALAR;
    if (e.valueEnd - e.valueStart <= 40 && scalar.test(this.valueText(e).trim())) return true;
    const ob = this.objectValue(e);
    if (!ob) return false;
    const inner = this.entries(ob, this.lang === "python" ? "py-dict" : "js-object");
    return (
      inner.length > 0 &&
      inner.every((x) => x.kind === "key" && x.valueEnd - x.valueStart <= 40 && scalar.test(this.valueText(x).trim()))
    );
  }

  /** `NAME = "gpt-4o"` (or getenv default / `?? "gpt-4o"`) on one line. */
  private assignment(str: StrTok, br: Bracket | undefined): Role | null {
    const t = this.text;
    const L = this.L;
    if (str.ce - str.cs > 200 || /\s/.test(t.slice(str.cs, str.ce))) return null;
    let getter: Bracket | undefined;
    if (br) {
      if (br.ch !== "(" || this.enclosingExpr(br.open)) return null;
      if (!ENV_GETTER.test(this.callee(br.open).text)) return null;
      getter = br;
    }
    const ls = lineStartOf(t, str.start);
    const le = lineEndOf(t, str.end);
    if (getter && (getter.open < ls || getter.close > le)) return null;
    const prefix = t.slice(ls, str.start);
    let name: string | undefined;
    let rhs: string | undefined;
    let exported = false;
    let nameOffset = 0;
    if (this.lang === "python") {
      const m = /^(\s*)([A-Za-z_]\w*(?:\.[A-Za-z_]\w*)?)\s*(?::[^=]*)?=(?!=)\s*(.*)$/.exec(prefix);
      if (m) {
        name = m[2];
        rhs = m[3];
        nameOffset = m[1]!.length;
      }
    } else {
      const m1 = /^(\s*)(export\s+)?(?:declare\s+)?(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*(?::[^=]*)?=(?!=)\s*(.*)$/.exec(prefix);
      const m2 = m1
        ? null
        : /^(\s*(?:(?:public|private|protected|readonly|static|override|declare)\s+)*)((?:this\.)?[A-Za-z_$][\w$]*)\s*(?::[^=]*)?=(?!=)\s*(.*)$/.exec(
            prefix,
          );
      if (m1) {
        exported = !!m1[2];
        name = m1[3];
        rhs = m1[4];
        nameOffset = prefix.indexOf(m1[3]!, m1[1]!.length + (m1[2]?.length ?? 0));
      } else if (m2) {
        name = m2[2];
        rhs = m2[3];
        nameOffset = m2[1]!.length;
      }
    }
    if (!name || rhs === undefined) return null;
    if (["if", "elif", "while", "return", "assert", "case", "for", "yield", "await", "else"].includes(name)) return null;
    let after = t.slice(str.end, le);
    if (getter) {
      if (!/^[\w.]*\(\s*[^()]*,\s*$/.test(rhs)) return null;
      const close = L.skipTrivia(str.end, le + 1);
      if (close !== getter.close) return null;
      after = t.slice(getter.close + 1, le);
    } else if (rhs !== "" && !/(?:\bor|\?\?|\|\|)\s*$/.test(rhs)) {
      return null;
    }
    if (!/^\s*(?:as\s+const\s*)?;?\s*(?:(?:#|\/\/).*)?$/.test(after)) return null;
    const namePos = ls + nameOffset;
    const backing = backingOf(rhs);
    if (getter) backing.fallback = true;
    const calls = this.callsUsing(name);
    if (calls.length === 0) return { t: "modelish", name, ...backing };
    const total = this.countUses(name, namePos);
    return { t: "var", name, namePos, exported, calls, otherUses: Math.max(0, total - calls.length), ...backing };
  }

  private aliasesOf(name: string): string[] {
    const m = /^(self|this)\.(.+)$/.exec(name);
    if (m) return [`self.${m[2]}`, `this.${m[2]}`];
    return [name, `self.${name}`, `this.${name}`];
  }

  /** SDK calls inside [from, to) whose model value is exactly `name`. */
  callsUsingIn(name: string, scope: [number, number]): Call[] {
    return this.callsUsing(name).filter((c) => c.container.br.open > scope[0] && c.container.br.open < scope[1]);
  }

  /** SDK calls whose model value is exactly `name` (or self.name / this.name), in text order. */
  private callsUsing(name: string): Call[] {
    return this.cached(`uses\u0000${name}`, () => {
      const byValue = this.cached("callsByValue", () => {
        const map = new Map<string, Call[]>();
        for (const c of this.sdkCalls()) {
          if (!c.model || c.model.valueEnd - c.model.valueStart > 200) continue;
          const v = this.valueText(c.model).replace(/\s+/g, "");
          let list = map.get(v);
          if (!list) map.set(v, (list = []));
          list.push(c);
        }
        return map;
      });
      const out = new Set<Call>();
      for (const a of this.aliasesOf(name)) for (const c of byValue.get(a) ?? []) out.add(c);
      return [...out].sort((a, b) => a.container.br.open - b.container.br.open);
    });
  }

  /** Uses of a variable outside strings and comments, not counting writes, kwarg names or object keys. */
  private countUses(name: string, defPos: number): number {
    const uses = this.cached(`count\u0000${name}`, () => this.usesOf(name));
    const i = lastAtOrBefore(uses, defPos, (u) => u[0]);
    return uses.length - (i >= 0 && defPos < uses[i]![1] ? 1 : 0);
  }

  private usesOf(name: string): Array<[number, number]> {
    const t = this.text;
    const L = this.L;
    const dotted = /^(self|this)\.(.+)$/.exec(name);
    const base = dotted ? dotted[2]! : name;
    const out: Array<[number, number]> = [];
    for (const [k, end] of this.nameMatches(base, !!dotted)) {
      if (L.inComment(k) || L.stringAt(k)) continue;
      const next = /^\s*(.)(.)?/.exec(t.slice(end, end + 40));
      if (next && next[1] === "=" && next[2] !== "=") continue;
      if (this.lang === "js" && next && next[1] === ":") {
        let p = k - 1;
        while (p >= 0 && isSpace(t.charCodeAt(p))) p--;
        const pc = t[p];
        if (pc === "{" || pc === ",") continue;
      }
      out.push([k, end]);
    }
    return out;
  }

  /** Positions of every identifier in the file, by name, from one pass over the text. */
  private identIndex(): Map<string, number[]> {
    return this.cached("idents", () => {
      const map = new Map<string, number[]>();
      const re = /[\w$]+/g;
      let m: RegExpExecArray | null;
      while ((m = re.exec(this.text))) {
        const c = m[0].charCodeAt(0);
        if (c >= 48 && c <= 57) continue;
        let list = map.get(m[0]);
        if (!list) map.set(m[0], (list = []));
        list.push(m.index);
      }
      return map;
    });
  }

  /** Start of `self.` or `this.` right before pos (spaces allowed around the dot), or -1. */
  private selfBefore(pos: number): number {
    const t = this.text;
    let j = pos - 1;
    while (j >= 0 && /\s/.test(t[j]!)) j--;
    if (t.charCodeAt(j) !== 46) return -1;
    j--;
    while (j >= 0 && /\s/.test(t[j]!)) j--;
    const w = t.slice(j - 3, j + 1);
    if (j < 3 || (w !== "self" && w !== "this")) return -1;
    return j - 4 >= 0 && /[\w$.]/.test(t[j - 4]!) ? -1 : j - 3;
  }

  /**
   * Matches of the pattern (?<![\w$.])(?:(?:self|this)\s*\.\s*)?NAME(?![\w$]) whose start is in [from, to), with
   * the self/this part required when needSelf. Read from the identifier index, so each name costs its own uses,
   * not a pass over the file.
   */
  private nameMatches(base: string, needSelf: boolean, from = 0, to = this.text.length): Array<[number, number]> {
    const all = this.identIndex().get(base) ?? [];
    const out: Array<[number, number]> = [];
    for (let i = lastAtOrBefore(all, from - 1, (x) => x) + 1; i < all.length && all[i]! < to + 64; i++) {
      const p = all[i]!;
      const sp = this.selfBefore(p);
      let k: number;
      if (sp >= 0) k = sp;
      else if (needSelf || this.text.charCodeAt(p - 1) === 46) continue;
      else k = p;
      if (k >= from && k < to) out.push([k, p + base.length]);
    }
    return out;
  }

  /**
   * True when the string token is a whole operand of the value in [from, to): the value itself, a branch of a
   * ternary, or a fallback after `or` / `||` / `??`. False when it is joined to other text (+, %, .format,
   * an adjacent literal, an index) so changing it would build a different name.
   */
  isWholeOperand(str: StrTok, from: number, to: number): boolean {
    const t = this.text;
    const L = this.L;
    // Only the text right next to the literal matters, so long values are not copied for every literal.
    const pe = L.trimTriviaEnd(from, str.start);
    const prev = t.slice(Math.max(from, pe - 16), pe);
    const ns = L.skipTrivia(str.end, to);
    const next = t.slice(ns, Math.min(to, ns + 200));
    const prevOk = pe <= from || /(?:\belse|\bor|\?\?|\|\||[?:(=,])$/.test(prev);
    const nextOk =
      ns >= to || /^(?:if\b|else\b|or\b|\?\?|\|\||[:),]|as\s+const\b\s*$|as\s+[A-Za-z_$][\w$.]*(?:<[^>\n]*>)?(?:\[\])?\s*$|satisfies\b)/.test(next);
    return prevOk && nextOk;
  }

  /** Every use of a variable as an identifier, in code or inside f-string / template interpolations. */
  private nameUses(name: string, scope?: [number, number]): Array<{ pos: number; end: number; inStr: StrTok | undefined }> {
    return this.cached(`names\u0000${name}\u0000${scope?.join(",") ?? ""}`, () => this.nameUsesOf(name, scope));
  }

  private nameUsesOf(name: string, scope?: [number, number]): Array<{ pos: number; end: number; inStr: StrTok | undefined }> {
    const t = this.text;
    const L = this.L;
    const dotted = /^(self|this)\.(.+)$/.exec(name);
    const base = dotted ? dotted[2]! : name;
    const out: Array<{ pos: number; end: number; inStr: StrTok | undefined }> = [];
    for (const [k, end] of this.nameMatches(base, false, scope ? scope[0] : 0, scope ? scope[1] : t.length)) {
      if (L.inComment(k)) continue;
      const s = L.stringAt(k);
      if (s) {
        const prefix = t.slice(s.start, s.cs);
        const fstr = /[fFtT]/.test(prefix.replace(/["'`]/g, ""));
        const tmpl = s.q === "`";
        if (!fstr && !tmpl) continue;
        const before = t.slice(s.cs, k);
        const open = tmpl ? before.lastIndexOf("${") : before.lastIndexOf("{");
        if (open < 0 || before.lastIndexOf("}") > open) continue;
      }
      out.push({ pos: k, end, inStr: s });
    }
    return out;
  }

  /**
   * How a variable is used: joined into a longer name (+, %, .format, f-string or template), and whether
   * one of those joins builds a fine-tune ID ("ft:...").
   */
  composedUse(name: string, defPos: number, scope?: [number, number]): { any: boolean; ft: boolean } {
    const info = this.cached(`composed\u0000${name}\u0000${scope?.join(",") ?? ""}`, () => this.composedUses(name, scope));
    let any = info.joined;
    let ft = info.ft;
    const i = lastAtOrBefore(info.uses, defPos, (u) => u.pos);
    const own = i >= 0 && defPos < info.uses[i]!.end ? info.uses[i]! : undefined;
    if (own?.joined) any--;
    if (own?.ft) ft--;
    return { any: any > 0, ft: ft > 0 };
  }

  private composedUses(name: string, scope?: [number, number]): { uses: Array<{ pos: number; end: number; joined: boolean; ft: boolean }>; joined: number; ft: number } {
    const t = this.text;
    const L = this.L;
    const uses: Array<{ pos: number; end: number; joined: boolean; ft: boolean }> = [];
    let joinedCount = 0;
    let ftCount = 0;
    for (const u of this.nameUses(name, scope)) {
      let joined = false;
      let near = "";
      if (u.inStr) {
        joined = true;
        near = t.slice(u.inStr.cs, u.inStr.ce);
      } else {
        const prevSig = t.slice(L.trimTriviaEnd(0, u.pos) - 1, L.trimTriviaEnd(0, u.pos));
        const nextPos = L.skipTrivia(u.end, t.length);
        const next = t.slice(nextPos, nextPos + 8);
        const enclosing = L.enclosing(u.pos);
        const encCallee = enclosing && enclosing.ch === "(" ? this.callee(enclosing.open).text : "";
        if (prevSig === "+" || prevSig === "%" || /^[+%](?!=)/.test(next) || /^\.(?:format|join|replace)\b/.test(next) || /\.(?:format|join)$/.test(encCallee)) {
          joined = true;
          near = t.slice(lineStartOf(t, u.pos), lineEndOf(t, u.pos));
        }
      }
      const ft = joined && (/(?:^|["'`\s(=:+{])ft:/.test(near) || /["'`]ft:/.test(near));
      if (joined) joinedCount++;
      if (ft) ftCount++;
      uses.push({ pos: u.pos, end: u.end, joined, ft });
    }
    return { uses, joined: joinedCount, ft: ftCount };
  }

  /**
   * True when every use of `name` (in scope) is a tokenizer lookup, an argument of a token counting function, or an
   * assignment to it: default_tokenizer = "gpt-4o", then tiktoken.encoding_for_model(default_tokenizer). The value only
   * picks an encoding, which works offline.
   */
  tokenizerOnly(name: string, scope?: [number, number]): boolean {
    return this.cached(`tokOnly\u0000${name}\u0000${scope?.join(",") ?? ""}`, () => {
      if (scope && this.tokenCountDef(scope)) return true;
      let counted = this.tokenizerUseOf(name, scope);
      const lookups = this.cached("tokenizerUses", () => [] as Array<{ start: number; end: number; name: string }>);
      const t = this.text;
      for (const u of this.nameUsesOf(name, scope)) {
        if (u.inStr) return false;
        if (lookups.some((l) => l.start <= u.pos && u.end <= l.end)) continue;
        // an assignment to the name, or its own parameter declaration (model_id: str = "gpt-4o")
        if (/^\s*(?::[^=\n]*)?=(?!=)/.test(t.slice(u.end, u.end + 80))) continue;
        // an argument of a token counting function: count_tokens(messages, model_id=model_id)
        const b = this.L.enclosing(u.pos);
        const callee = b?.ch === "(" ? this.callee(b.open).text : "";
        if (callee && TOKEN_COUNT_FN.test(callee.slice(callee.lastIndexOf(".") + 1)) && !TOKEN_COUNT_API.test(`${callee}(`)) {
          counted = true;
          continue;
        }
        return false;
      }
      return counted;
    });
  }

  /**
   * Python: the function whose body is `scope` counts tokens or looks up a token limit, by its name, and its body calls
   * no provider (def count_text_tokens(text, model_id="gpt-4o"), def token_limit(self, model="gpt-4")).
   */
  private tokenCountDef(scope: [number, number]): boolean {
    const br = this.L.brByClose.get(scope[0]);
    if (!br || this.lang !== "python") return false;
    const name = this.callee(br.open).text;
    if (!TOKEN_COUNT_FN.test(name)) return false;
    const body = this.text.slice(scope[0], scope[1]);
    return !TOKEN_COUNT_API.test(body) && !callsProvider(body);
  }

  /** True when the variable is passed to a tokenizer lookup (tiktoken.encoding_for_model and similar). */
  tokenizerUse(name: string, scope?: [number, number]): boolean {
    return this.cached(`tokenizer\u0000${name}\u0000${scope?.join(",") ?? ""}`, () => this.tokenizerUseOf(name, scope));
  }

  private tokenizerUseOf(name: string, scope?: [number, number]): boolean {
    const dotted = /^(self|this)\.(.+)$/.exec(name);
    const base = dotted ? dotted[2]! : name;
    // Every tokenizer lookup in the file and the name it is given, found once.
    const uses = this.cached("tokenizerUses", () => {
      const re = new RegExp(`${TOKENIZER_USE}\\s*\\(\\s*(?:model(?:_name)?\\s*=\\s*)?(?:(?:self|this)\\s*\\.\\s*)?([A-Za-z_$][\\w$]*)\\s*[,)]`, "g");
      const out: Array<{ start: number; end: number; name: string }> = [];
      let m: RegExpExecArray | null;
      while ((m = re.exec(this.text))) {
        if (!this.L.inComment(m.index) && !this.L.stringAt(m.index)) out.push({ start: m.index, end: m.index + m[0].length, name: m[1]! });
      }
      return out;
    });
    return uses.some((u) => u.name === base && (!scope || (u.start >= scope[0] && u.end <= scope[1])));
  }

  /** The bracket of the call's argument list: the parens for Python, the parens around the object for JS. */
  callParens(call: Call): Bracket | undefined {
    const b = call.container.br;
    if (b.ch === "(") return b;
    const p = b.parent;
    return p && p.ch === "(" ? p : undefined;
  }

  /**
   * Which client an SDK call uses, from `client = OpenAI(...)` / `const client = new AzureOpenAI(...)` in this file.
   * host is set when the client has a literal base URL.
   */
  clientOf(call: Call): { kind: "azure" | "openai" | "unknown"; host?: string } {
    const paren = this.callParens(call);
    if (!paren) return { kind: "unknown" };
    const callee = this.callee(paren.open).text;
    const m = /^(.*?)\.(?:beta\.)?(?:chat\.completions|responses|ChatCompletion)\b/.exec(callee);
    if (!m || !m[1]) return { kind: "unknown" };
    const recv = m[1];
    if (/[()[\]]/.test(recv)) return { kind: "unknown" };
    const name = recv.replace(/^(?:self|this)\./, "");
    if (!/^[A-Za-z_$][\w$]*$/.test(name)) return { kind: "unknown" };
    return this.cached(`client\u0000${name}`, () => this.clientNamed(name));
  }

  /** The client a receiver name holds, from its assignments in this file. */
  private clientNamed(name: string): { kind: "azure" | "openai" | "unknown"; host?: string } {
    const re = new RegExp(
      `(?<![\\w$.])(?:(?:self|this)\\s*\\.\\s*)?${escapeRe(name)}\\s*(?::\\s*[\\w.<>| \\[\\]]+)?=(?!=)\\s*(?:await\\s+)?(?:new\\s+)?([\\w$.]+)\\s*\\(`,
      "g",
    );
    const kinds = new Set<string>();
    let host: string | undefined;
    let mm: RegExpExecArray | null;
    while ((mm = re.exec(this.text))) {
      if (this.L.inComment(mm.index) || this.L.stringAt(mm.index)) continue;
      const ctor = mm[1]!;
      const open = mm.index + mm[0].length - 1;
      const br = this.L.brByOpen.get(open);
      const args = br ? this.text.slice(br.open, br.close + 1) : "";
      const url = /(?:base_url|baseURL|azure_endpoint|azureEndpoint|endpoint)\s*[=:]\s*["'`]([a-z][\w+.-]*:\/\/[^/"'`\s]+)/i.exec(args);
      const h = url ? url[1]!.replace(/^[a-z][\w+.-]*:\/\//i, "").toLowerCase() : undefined;
      if (/(?:^|\.)(?:Async)?AzureOpenAI$/.test(ctor) || (h && /(?:openai\.azure\.com|cognitiveservices\.azure\.com|services\.ai\.azure\.com)$/.test(h))) {
        kinds.add("azure");
      } else if (/(?:^|\.)(?:Async)?OpenAI$/.test(ctor)) {
        kinds.add("openai");
        if (h && !/(?:^|\.)api\.openai\.com$/.test(h)) host = h;
      } else kinds.add("unknown");
    }
    if (kinds.size !== 1) return { kind: "unknown" };
    const k = [...kinds][0] as "azure" | "openai" | "unknown";
    return host && k === "openai" ? { kind: k, host } : { kind: k };
  }

  /** Every OpenAI SDK chat/responses call in the file. */
  sdkCalls(): Call[] {
    if (this.sdkCache) return this.sdkCache;
    const out: Call[] = [];
    const t = this.text;
    const L = this.L;
    SDK_SEARCH.lastIndex = 0;
    let m: RegExpExecArray | null;
    while ((m = SDK_SEARCH.exec(t))) {
      if (L.inComment(m.index) || L.stringAt(m.index)) continue;
      const br = L.brByOpen.get(m.index + m[0].length - 1);
      if (!br) continue;
      const kind = sdkKind(this.callee(br.open).text);
      if (!kind) continue;
      if (this.lang === "python") {
        const entries = this.entries(br, "py-call");
        out.push({
          kind,
          container: { br, entries },
          model: entries.find((e) => e.kind === "kw" && e.key === "model"),
          label: "OpenAI SDK",
        });
      } else {
        const pe = this.entries(br, "js-call");
        const ob = pe[0] ? this.objectValue(pe[0]) : undefined;
        if (!ob) continue;
        const entries = this.entries(ob, "js-object");
        out.push({
          kind,
          container: { br: ob, entries },
          model: entries.find((e) => (e.kind === "key" || e.kind === "shorthand") && e.key === "model"),
          label: "OpenAI SDK",
        });
      }
    }
    this.sdkCache = out;
    return out;
  }

  /**
   * A string that is the only key of a subscript (LIMITS['gpt-4o'], PRICES["gpt-4o"] = 2, cfg?.["gpt-4o"]): a lookup in
   * a table keyed by model. False when the lookup's result is the model value (model: ALIASES['gpt-4o']).
   */
  private subscriptKey(str: StrTok, br: Bracket): boolean {
    const t = this.text;
    const entries = this.entries(br, this.lang === "python" ? "py-call" : "js-call");
    if (entries.length !== 1 || entries[0]!.start !== str.start || entries[0]!.end !== str.end) return false;
    let pe = this.L.trimTriviaEnd(0, br.open);
    if (this.lang === "js" && t.charCodeAt(pe - 1) === 46 && t.charCodeAt(pe - 2) === 63) pe -= 2;
    const c = t.charCodeAt(pe - 1);
    if (!(isIdentChar(c) || c === 41 || c === 93)) return false;
    if (isIdentChar(c)) {
      let s0 = pe - 1;
      while (s0 > 0 && isIdentChar(t.charCodeAt(s0 - 1))) s0--;
      if (/^\d/.test(t.slice(s0, pe))) return false;
      if (
        /^(?:return|yield|await|in|of|case|typeof|instanceof|else|do|delete|void|throw|new|not|and|or|if|elif|is|lambda|for|while|assert|print|exec|from|import|as|with|default|extends|keyof|satisfies)$/.test(
          t.slice(s0, pe),
        )
      ) {
        return false;
      }
    }
    const exprStart = this.callee(br.open).start;
    const p = br.parent;
    if (p && (p.ch === "(" || (p.ch === "{" && !this.isBlock(p)))) {
      const py = this.lang === "python";
      const pe2 = this.entries(p, p.ch === "(" ? (py ? "py-call" : "js-call") : py ? "py-dict" : "js-object");
      const e = this.entryAround(pe2, br);
      if (e?.key && MODEL_NAME.test(e.key) && exprStart >= e.valueStart) return false;
    }
    return !/(?:model|engine|deployment)\w*["']?\s*(?::[^=]*)?[=:]\s*$/i.test(t.slice(lineStartOf(t, exprStart), exprStart));
  }

  /**
   * True when a risky key at `pos` is a parameter of the request whose container is `br`: a top-level key or keyword,
   * or one inside extra_body, model_kwargs, providerOptions.openai and similar wrappers. Keys inside tools, messages,
   * schemas or function bodies are not request parameters.
   */
  requestLevel(pos: number, br: Bracket): boolean {
    // AI SDK prepareStep returns per-step call settings: a temperature there is a parameter of the call.
    if (br.ch === "{") {
      const e = this.entryContaining(this.entries(br, this.lang === "python" ? "py-dict" : "js-object"), { start: pos, end: pos + 1, cs: pos, ce: pos, q: '"' });
      if (e?.key && /^(?:prepareStep|prepare_step)$/.test(e.key) && pos >= e.valueStart) return true;
    }
    let b = this.L.enclosing(pos);
    for (let depth = 0; b && depth < 6; depth++) {
      if (b === br) return true;
      if (b.ch === "{" && this.isBlock(b)) return false;
      const p: Bracket | null = b.parent;
      if (!p) return false;
      // An options object passed straight to the call: initChatModel("gpt-4o", { temperature: 0 }).
      if (p === br && br.ch === "(" && b.ch === "{") return true;
      const key = this.holderKey(b);
      if (key === undefined || !PARAM_WRAPPER_KEY.test(key)) return false;
      b = p;
    }
    return false;
  }

  /**
   * True when the string is an item of a list, tuple or set of two or more API paths ("/chat/completions",
   * "/audio/translations") that no call takes, other than a collection builder: a table of known routes.
   */
  routeList(pos: number): boolean {
    const str = this.L.stringAt(pos);
    if (!str || str.q === "/") return false;
    const br = this.L.enclosing(str.start);
    // @router.post("/v1/audio/translations"), app.post("/v1/audio/translations", handler): a route this app serves.
    if (br && br.ch === "(") {
      const c = this.callee(br.open);
      if (!/\.(?:get|post|put|patch|delete|all|route|api_route)$/.test(c.text) || this.entries(br, this.lang === "python" ? "py-call" : "js-call")[0]?.start !== str.start) return false;
      return this.text.charCodeAt(c.start - 1) === 64 || (this.lang === "js" && /^(?:app|router|server|fastify|hono|express)\.\w+$/.test(c.text) && this.entries(br, "js-call").length >= 2);
    }
    if (!br || !(br.ch === "[" || this.isTuple(br) || (this.lang === "python" && br.ch === "{"))) return false;
    return this.cached(`routes\u0000${br.open}`, () => {
      const entries = this.entries(br, this.lang === "python" ? "py-call" : "js-call");
      if (entries.length < 2 || !entries.every((x) => this.isStringEntry(x))) return false;
      const paths = entries.every((x) => /^\/[\w./{}:-]*$/.test(this.text.slice(this.L.strByStart.get(x.start)!.cs, this.L.strByStart.get(x.start)!.ce)));
      if (!paths) return false;
      for (let p = br.parent, depth = 0; p && depth < 6; p = p.parent, depth++) {
        if (p.ch === "(") {
          const callee = this.callee(p.open).text;
          if (callee === "" || COLLECTION_CALLEE.test(callee)) continue;
          return false;
        }
        if (p.ch === "{" && this.isBlock(p)) break;
      }
      return true;
    });
  }

  /** The string is display text: the value of a placeholder, label or help key, or of such a markup attribute. */
  labelValue(str: StrTok): boolean {
    if (this.lang === "js" && !this.json && (markupRole(this.L, this.text, str.start) === "label" || this.markupLabelExpr(str))) return true;
    const br = this.L.enclosing(str.start);
    if (!br || br.ch === "[" || (br.ch === "{" && this.isBlock(br))) return false;
    const py = this.lang === "python";
    const e = this.entryContaining(this.entries(br, br.ch === "(" ? (py ? "py-call" : "js-call") : py ? "py-dict" : "js-object"), str);
    return !!e && (e.kind === "key" || e.kind === "kw") && str.start >= e.valueStart && LABEL_KEY.test(e.key ?? "");
  }

  /** The innermost call around pos passes mock_response (litellm): it answers itself and never reaches a provider. */
  mockedCallAt(pos: number): boolean {
    for (let b = this.L.enclosing(pos), depth = 0; b && depth < 8; b = b.parent ?? undefined, depth++) {
      if (b.ch !== "(") continue;
      if (!this.callee(b.open).text) continue;
      const py = this.lang === "python";
      return this.cached(`mocked\u0000${b.open}`, () => {
        let es = this.entries(b!, py ? "py-call" : "js-call");
        if (!py && es[0]) {
          const ob = this.objectValue(es[0]);
          if (ob) es = this.entries(ob, "js-object");
        }
        return es.some((x) => (x.kind === "kw" || x.kind === "key") && /^(?:mock_response|mockResponse)$/.test(x.key ?? ""));
      });
    }
    return false;
  }

  /** Risky parameter names written inside [from, to), outside comments. */
  risksIn(from: number, to: number): Risk[] {
    const all = this.fileRisks();
    const out: Risk[] = [];
    for (let i = lastAtOrBefore(all, from - 1, (r) => r.pos) + 1; i < all.length && all[i]!.pos < to; i++) {
      if (all[i]!.pos >= from) out.push(all[i]!);
    }
    return out;
  }

  /** Every risky parameter name in the file, in text order (scanned once). */
  fileRisks(): Risk[] {
    if (!this.fileRiskCache) {
      const t = this.text;
      const out: Risk[] = [];
      RISK_RE.lastIndex = 0;
      let m: RegExpExecArray | null;
      while ((m = RISK_RE.exec(t))) {
        if (this.L.inComment(m.index)) continue;
        const param = m[1]!;
        const pos = t.charCodeAt(m.index) === 34 || t.charCodeAt(m.index) === 39 ? m.index + 1 : m.index;
        out.push({ rule: RISKY_PARAMS[param]!, param, pos });
      }
      this.fileRiskCache = out;
    }
    return this.fileRiskCache;
  }

  /** bind_tools, agents or structured output somewhere in the file (tools may be added after the model is made). */
  hasToolBinding(): boolean {
    if (this.toolBindingCache === undefined) {
      TOOL_BINDING_RE.lastIndex = 0;
      let found = false;
      let m: RegExpExecArray | null;
      while ((m = TOOL_BINDING_RE.exec(this.text))) {
        if (!this.L.inComment(m.index) && !this.L.stringAt(m.index)) {
          found = true;
          break;
        }
      }
      this.toolBindingCache = found;
    }
    return this.toolBindingCache;
  }
}
