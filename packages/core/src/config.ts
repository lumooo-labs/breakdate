// Line-based rules for YAML, TOML, INI and .env files, plus a fallback for other languages.
import { SETTING_CUE, isProseAround, lineEndOf, lineStartOf } from "./code.js";

export interface ConfigCtx {
  comment: boolean;
  /** the value sits under a key that names a model (model, chat_model, OPENAI_MODEL, models: [...]) */
  modelish: boolean;
  /** key name hints at an Azure deployment */
  azureKey: boolean;
  /** risky parameter names visible in the same section */
  risky: string[];
  /** reasoning effort "none" is set in the same section */
  effortNone: boolean;
  /** where the risky names were found, for messages: a YAML/TOML/INI section or the whole file */
  where?: "section" | "file";
  /** the value is joined with other text (${SUFFIX}, %s): changing the ID could build a name that does not exist */
  composed?: boolean;
  /** the ID is a key (`gpt-4o:` in YAML, `"gpt-4o" = ...` in TOML): a table or catalog key, never a setting */
  isKey?: boolean;
  /** the key's value on its line is a number, a flag or a date */
  tableKey?: boolean;
  /** the line is in a record that describes a model (`- name: gpt-4o`) or holds results (pass_rate, test_cases) */
  record?: "catalog" | "datafile";
  /** the key names OpenAI and not Azure (OPENAI_MODEL) */
  openaiKey?: boolean;
  /** what the block around the value says about the provider: an Azure section, another provider, or both */
  block?: "azure" | "openai" | "unclear";
  /**
   * YAML: the value is text for people, not a setting. "prose" under a message key (description, summary,
   * error_message) or for a sentence in a block scalar; "label" under a label key (title, keywords, tags).
   */
  text?: "prose" | "label";
}

/** YAML keys whose value is a message or a description for people. */
const YAML_PROSE_KEY =
  /^(?:description|desc|summary|help|help_?text|helpText|details?|message|msg|errors?|error_?message|errorMessage|warning|hint|reason|notes?|comments?|docs|changelog|long_?description|short_?description)$/i;
/** Keys that hold a sentence or a plain value (text: gpt-4o next to vision: gpt-4.1): text only when it reads as a sentence. */
const YAML_MAYBE_PROSE_KEY = /^(?:text|usage|content|body|info)$/i;
/** YAML keys whose value is a label or a keyword list. */
const YAML_LABEL_KEY = /^(?:title|label|display_?name|displayName|caption|keywords|tags)$/i;

function yamlTextKey(key: string | undefined): "prose" | "label" | undefined {
  if (!key) return undefined;
  return YAML_PROSE_KEY.test(key) ? "prose" : YAML_LABEL_KEY.test(key) ? "label" : undefined;
}

const MODEL_KEY = /model/i;
/**
 * "deployment" and "azure" name an Azure deployment. "engine" is also the old OpenAI word for a model (engine: gpt-4),
 * so it counts only in a file that mentions Azure.
 */
const azureKeyIn = (key: string, text: string): boolean => /deployment|azure/i.test(key) || (/engine/i.test(key) && /azure/i.test(text));
/** Keys of a benchmark or eval result record. */
const RESULT_KEY =
  /^\s*(?:-\s+)?["']?(?:pass_rate\w*|test_cases|total_tests|percent_cases_well_formed|seconds_per_case|num_malformed_responses|exhausted_context_windows|syntax_errors|indentation_errors|lazy_comments|accuracy|win_rate|elo|total_cost)["']?\s*:/m;
/** A key's value on its line that is a table cell: a number, a flag, an empty value or a date. */
const SCALAR_VALUE = /^\s*(?:[-+]?\d[\d_.]*(?:[eE][-+]?\d+)?|true|false|True|False|null|~|["']?\d{4}-\d{2}(?:-\d{2})?["']?)\s*(?:#.*)?$/;
/** Text in a block that puts it on Azure. */
const AZURE_TEXT =
  /\bAZURE_[A-Z0-9_]+|\bazure[A-Za-z_]*["']?\s*:|azure_deployment|deployment_?name|deploymentName|openai\.azure\.com|cognitiveservices\.azure\.com|services\.ai\.azure\.com|(?:provider|type|api_type)["']?\s*[:=]\s*["']?azure/i;
/** Text in a block that names another provider: a provider key, a non-Azure base URL, or a record named after one. */
const OTHER_TEXT =
  /(?:provider|type|api_type)["']?\s*[:=]\s*["']?(?:openai|anthropic|google|gemini|vertex|bedrock|mistral|groq|ollama|deepseek|xai|together|openrouter|cohere)\b|(?:base_?url|baseURL|api_?base|endpoint)["']?\s*[:=]\s*["']?https?:\/\/(?![^\s"']*azure)[^\s"']+|(?:^|\n)\s*-?\s*name\s*:\s*["']?(?:openai|anthropic|google|gemini|vertex|bedrock|mistral|groq|ollama|deepseek|openrouter)\b/i;

function blockOf(text: string): "azure" | "openai" | "unclear" | undefined {
  const a = AZURE_TEXT.test(text);
  const o = OTHER_TEXT.test(text);
  return a && o ? "unclear" : a ? "azure" : o ? "openai" : undefined;
}

/** Position of a comment start on this line before `pos`, outside quotes. -1 if none. */
function commentStart(text: string, ls: number, le: number, markers: string, needSpace: boolean): number {
  let q = 0;
  for (let k = ls; k < le; k++) {
    const c = text.charCodeAt(k);
    if (q) {
      if (c === 92 && q === 34) {
        k++;
        continue;
      }
      if (c === q) q = 0;
      continue;
    }
    if (c === 34 || c === 39) {
      q = c;
      continue;
    }
    if (markers.includes(text[k]!)) {
      if (!needSpace || k === ls || /\s/.test(text[k - 1]!)) return k;
    }
  }
  return -1;
}

function indentOf(line: string): number {
  const m = /^[ \t]*/.exec(line);
  return m ? m[0].length : 0;
}

interface Line {
  start: number;
  end: number;
  text: string;
}

/**
 * Per-text facts shared by every match in one file, so a file with many matches is read once, not once per match:
 * the lines, each YAML line's parent (the nearest line above with less indentation), and results already worked
 * out for sections and list parents.
 */
interface Doc {
  text: string;
  lines: Line[];
  parent?: Int32Array;
  /** section text facts by "kind:from:to" */
  sections: Map<string, { risky: string[]; effortNone: boolean; result: boolean; block: "azure" | "openai" | "unclear" | undefined }>;
  /** YAML section bounds by indent, for each line inside the section */
  yamlSections: Map<number, Map<number, [number, number]>>;
  /** YAML list parent by item indent, for each line already walked */
  yamlListParents: Map<number, Map<number, { key?: string; secIndent: number }>>;
  /** TOML and INI: lines that are [section] headers */
  headers?: number[];
  /** TOML and INI: key of the multi-line array a line sits in, for each line already walked */
  arrayKeys: Map<number, string | null>;
  env?: { risky: string[]; effortNone: boolean };
  /** YAML: what each parent line and its direct children say about the provider, by parent line */
  yamlBlocks: Map<number, "azure" | "openai" | "unclear" | undefined>;
  /** results of yamlBlock by line */
  yamlBlockAt: Map<number, "azure" | "openai" | "unclear" | undefined>;
}

let docCache: Doc | null = null;

function docFor(text: string): Doc {
  if (docCache && docCache.text === text) return docCache;
  docCache = {
    text,
    lines: splitLines(text),
    sections: new Map(),
    yamlSections: new Map(),
    yamlListParents: new Map(),
    arrayKeys: new Map(),
    yamlBlocks: new Map(),
    yamlBlockAt: new Map(),
  };
  return docCache;
}

function linesAround(text: string, pos: number): { lines: Line[]; at: number; doc: Doc } {
  const doc = docFor(text);
  const lines = doc.lines;
  let lo = 0;
  let hi = lines.length - 1;
  let at = 0;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (lines[mid]!.start <= pos) {
      at = mid;
      lo = mid + 1;
    } else hi = mid - 1;
  }
  return { lines, at, doc };
}

interface SectionFacts {
  risky: string[];
  effortNone: boolean;
  result: boolean;
  block: "azure" | "openai" | "unclear" | undefined;
}

function sectionFacts(doc: Doc, tag: string, from: number, to: number, riskRe: RegExp, noneRe: RegExp): SectionFacts {
  const key = `${tag}:${from}:${to}`;
  let hit = doc.sections.get(key) as SectionFacts | undefined;
  if (!hit) {
    const sec = doc.lines
      .slice(from, to)
      .map((l) => l.text)
      .join("\n");
    hit = { risky: collect(riskRe, sec), effortNone: noneRe.test(sec), result: RESULT_KEY.test(sec), block: blockOf(sec) };
    doc.sections.set(key, hit);
  }
  return hit;
}

const isYamlBlank = (l: Line) => /^\s*(#.*)?$/.test(l.text);

/** For each line, the nearest line above that is not blank and has less indentation (-1 if none). */
function yamlParents(doc: Doc): Int32Array {
  if (doc.parent) return doc.parent;
  const lines = doc.lines;
  const parent = new Int32Array(lines.length);
  const stack: Array<[indent: number, line: number]> = [];
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i]!;
    const ind = indentOf(l.text);
    let k = stack.length - 1;
    while (k >= 0 && stack[k]![0] >= ind) k--;
    parent[i] = k >= 0 ? stack[k]![1] : -1;
    if (!isYamlBlank(l)) {
      while (stack.length && stack[stack.length - 1]![0] >= ind) stack.pop();
      stack.push([ind, i]);
    }
  }
  doc.parent = parent;
  return parent;
}

function splitLines(text: string): Line[] {
  const lines: Line[] = [];
  let s = 0;
  while (s <= text.length) {
    let e = text.indexOf("\n", s);
    if (e < 0) e = text.length;
    const ee = e > s && text.charCodeAt(e - 1) === 13 ? e - 1 : e;
    lines.push({ start: s, end: ee, text: text.slice(s, ee) });
    if (e >= text.length) break;
    s = e + 1;
  }
  return lines;
}

const YAML_RISK = /^\s*(?:-\s+)?["']?(temperature|top_p|topP|top_logprobs|logprobs|tools|functions|tool_choice|function_call|prompt_cache_retention)["']?\s*:/gm;
const YAML_NONE = /(?:reasoning_effort|reasoningEffort|effort)["']?\s*:\s*["']?none\b/;
const EQ_RISK = /^\s*["']?(temperature|top_p|topP|top_logprobs|logprobs|tools|functions|tool_choice|function_call|prompt_cache_retention)["']?\s*[=:]/gm;
const EQ_NONE = /(?:reasoning_effort|reasoningEffort|effort)["']?\s*[=:]\s*["']?none\b/;
const ENV_RISK = /^\s*(?:export\s+)?(\w*(?:TEMPERATURE|TOP_P|TOP_LOGPROBS|LOGPROBS|TOOL_CHOICE|PROMPT_CACHE_RETENTION)\w*)\s*=/gim;
const ENV_NONE = /^\s*(?:export\s+)?\w*(?:REASONING_EFFORT|EFFORT)\w*\s*=\s*["']?none\b/im;

function collect(re: RegExp, s: string): string[] {
  const out: string[] = [];
  re.lastIndex = 0;
  let m: RegExpExecArray | null;
  while ((m = re.exec(s))) out.push(m[1]!);
  return out;
}

export function yamlCtx(text: string, pos: number): ConfigCtx {
  const { lines, at, doc } = linesAround(text, pos);
  const line = lines[at]!;
  const res: ConfigCtx = { comment: false, modelish: false, azureKey: false, risky: [], effortNone: false };
  const cs = commentStart(text, line.start, line.end, "#", true);
  if (cs >= 0 && cs <= pos) {
    res.comment = true;
    return res;
  }
  const isBlank = isYamlBlank;
  const scalar = blockScalarParent(doc, at);
  if (scalar >= 0) {
    // A block scalar is text: under a message or label key all of it, elsewhere a line that reads as a sentence. A
    // script in a block (run: |) keeps its flags: "--model gpt-4o" is a setting.
    const pk = /^\s*(?:-\s+)?(["']?)([^"'#:\s][^"'#:]*?)\1\s*:/.exec(lines[scalar]!.text);
    // A cue right before the ID ('{"model":"gpt-4o","messages":[...]}' in a curl command) keeps it a setting too.
    const cue = SETTING_CUE.test(line.text.slice(0, pos - line.start));
    res.text = yamlTextKey(pk?.[2]) ?? (!cue && isProseAround(line.text, pos - line.start) ? "prose" : undefined);
    return res;
  }
  // A quoted value that runs over several lines (error_message: '429 ... {''model'': ''gpt-4o''}'): under a message or
  // label key the lines after the first are the same text, whatever they look like.
  const quoted = openQuotedKey(doc, at);
  if (quoted) {
    res.text = yamlTextKey(quoted);
    if (res.text) return res;
  }
  const keyRe = /^(\s*)(-\s+)?(["']?)([^"'#:\s][^"'#:]*?)\3\s*:(?=\s|$)/;
  const m = keyRe.exec(line.text);
  let secIndent: number;
  let key: string | undefined;
  if (m) {
    const ks = line.start + m[1]!.length + (m[2]?.length ?? 0) + m[3]!.length;
    if (pos >= ks && pos < ks + m[4]!.length) {
      // the ID is the key itself: `gpt-4o:` opens a table row or a catalog entry
      res.isKey = true;
      res.tableKey = SCALAR_VALUE.test(line.text.slice(m[0].length));
      return res;
    }
  }
  if (m && pos - line.start > m[0].length - 1) {
    key = m[4];
    secIndent = m[1]!.length + (m[2]?.length ?? 0);
    if (m[2] && /^(?:name|id|slug)$/.test(key!)) res.record = "catalog";
  } else {
    // list item "- gpt-4o": find the parent key above
    const dash = /^(\s*)-\s/.exec(line.text);
    const myIndent = dash ? dash[1]!.length : indentOf(line.text);
    let memo = doc.yamlListParents.get(myIndent);
    if (!memo) doc.yamlListParents.set(myIndent, (memo = new Map()));
    // Lines passed on the way up share the answer: remember it for each, so a long list is walked once.
    const walked: number[] = [];
    let found: { key?: string; secIndent: number } | undefined;
    for (let k = at - 1; k >= 0; k--) {
      const hit = memo.get(k);
      if (hit) {
        found = hit;
        break;
      }
      walked.push(k);
      const l = lines[k]!;
      if (isBlank(l)) continue;
      const ind = indentOf(l.text);
      if (/^\s*-\s/.test(l.text) && ind === myIndent) continue;
      const pm = keyRe.exec(l.text);
      if (pm && ind <= myIndent) {
        found = { key: pm[4], secIndent: ind };
        break;
      }
      if (ind < myIndent) break;
    }
    found ??= { secIndent: myIndent };
    for (const k of walked) memo.set(k, found);
    key = found.key;
    secIndent = found.secIndent;
  }
  if (key) {
    res.text = yamlTextKey(key) ?? (YAML_MAYBE_PROSE_KEY.test(key) && isProseAround(line.text, pos - line.start) ? "prose" : undefined);
    res.modelish = MODEL_KEY.test(key);
    res.azureKey = azureKeyIn(key, text);
    res.openaiKey = /openai/i.test(key) && !/azure/i.test(key);
  }
  res.block = yamlBlock(doc, at);
  // section: lines around with indentation >= secIndent
  let from = 0;
  let to = lines.length;
  if (secIndent > 0) {
    // Every line inside a section has the same section, so bounds found once serve the others.
    const inside = indentOf(line.text) >= secIndent;
    let byLine = doc.yamlSections.get(secIndent);
    if (!byLine) doc.yamlSections.set(secIndent, (byLine = new Map()));
    const hit = inside ? byLine.get(at) : undefined;
    if (hit) [from, to] = hit;
    else {
      for (let k = at - 1; k >= 0; k--) {
        const l = lines[k]!;
        if (isBlank(l)) continue;
        if (indentOf(l.text) < secIndent) {
          from = k + 1;
          break;
        }
      }
      for (let k = at + 1; k < lines.length; k++) {
        const l = lines[k]!;
        if (isBlank(l)) continue;
        if (indentOf(l.text) < secIndent) {
          to = k;
          break;
        }
      }
      if (inside) for (let k = from; k < to; k++) byLine.set(k, [from, to]);
    }
  }
  const facts = sectionFacts(doc, "yaml", from, to, YAML_RISK, YAML_NONE);
  res.risky = facts.risky;
  res.effortNone = facts.effortNone;
  res.where = "section";
  if (facts.result) res.record = "datafile";
  return res;
}

/**
 * The cheap record checks of yamlCtx, for bulk files: the ID is the key itself (`gpt-4o:` opens a table row or a
 * catalog entry), or the value of a list item's name, id or slug (`- name: gpt-4o` describes a model). Only the line
 * is read, so a file with thousands of entries stays fast.
 */
export function yamlRecordAt(text: string, pos: number): "catalog" | "table" | "prose" | "label" | undefined {
  const { lines, at } = linesAround(text, pos);
  const line = lines[at]!;
  const m = /^(\s*)(-\s+)?(["']?)([^"'#:\s][^"'#:]*?)\3\s*:(?=\s|$)/.exec(line.text);
  if (!m) return undefined;
  const ks = line.start + m[1]!.length + (m[2]?.length ?? 0) + m[3]!.length;
  if (pos >= ks && pos < ks + m[4]!.length) return SCALAR_VALUE.test(line.text.slice(m[0].length)) ? "table" : "catalog";
  if (pos - line.start > m[0].length - 1 && m[2] && /^(?:name|id|slug)$/.test(m[4]!)) return "catalog";
  // the value of a message or label key on its own line (description: ..., error_message: ...)
  if (pos - line.start > m[0].length - 1) return yamlTextKey(m[4]);
  return undefined;
}

/** Keys of an OpenAPI or Swagger document whose values are documentation: examples, code samples and descriptions. */
const DOC_KEY = /^(?:examples?|x-code-?samples|x-codeSamples|description|summary|externalDocs)$/i;

/**
 * True when the YAML value at `pos` sits under a documentation key of an OpenAPI document: on the key's own line
 * (`example: gpt-4o`), or anywhere below it (a list of examples, a code sample written as a block scalar).
 */
export function yamlDocKeyAt(text: string, pos: number): boolean {
  const { lines, at, doc } = linesAround(text, pos);
  const keyRe = /^(\s*)(?:-\s+)?(["']?)([^"'#:\s][^"'#:]*?)\2\s*:(?=\s|$)/;
  const own = keyRe.exec(lines[at]!.text);
  if (own && pos - lines[at]!.start >= own[0].length && DOC_KEY.test(own[3]!)) return true;
  const parent = yamlParents(doc);
  for (let p = parent[at]!, depth = 0; p >= 0 && depth < 40; p = parent[p]!, depth++) {
    const k = keyRe.exec(lines[p]!.text);
    if (k && DOC_KEY.test(k[3]!)) return true;
  }
  return false;
}

/**
 * The YAML record around the line at `pos`: the nearest parent line that opens a list item or a mapping, and its
 * children. Used to read keys next to a model (vertex_project: ..., vertex_location: ...).
 */
export function yamlRecordText(text: string, pos: number): string {
  const { at, doc } = linesAround(text, pos);
  const parent = yamlParents(doc);
  const lines = doc.lines;
  let p = parent[at]!;
  if (p < 0) return lines[at]!.text;
  // a model under litellm_params: read the record of the list item above too (- model_name: ...)
  if (!/^\s*-\s/.test(lines[p]!.text) && parent[p]! >= 0 && /^\s*-\s/.test(lines[parent[p]!]!.text)) p = parent[p]!;
  const ind = indentOf(lines[p]!.text);
  const parts = [lines[p]!.text];
  for (let k = p + 1; k < lines.length && parts.length < 60; k++) {
    const l = lines[k]!;
    if (isYamlBlank(l)) continue;
    if (indentOf(l.text) <= ind) break;
    parts.push(l.text);
  }
  return parts.join("\n");
}

/** What the YAML around the line at `pos` says about the provider (the cheap part of yamlCtx, for bulk files). */
export function yamlBlockAt(text: string, pos: number): "azure" | "openai" | "unclear" | undefined {
  const { at, doc } = linesAround(text, pos);
  return yamlBlock(doc, at);
}

/**
 * What the YAML around a line says about the provider. Walks up the parent lines; for each one, reads that line and
 * its direct children (the record it opens). The innermost record with a sign wins: an Azure key or host, or a
 * provider, base URL or record name for another provider.
 */
function yamlBlock(doc: Doc, at: number): "azure" | "openai" | "unclear" | undefined {
  if (doc.yamlBlockAt.has(at)) return doc.yamlBlockAt.get(at);
  const parent = yamlParents(doc);
  const lines = doc.lines;
  let found: "azure" | "openai" | "unclear" | undefined;
  for (let p = parent[at]!, depth = 0; p >= 0 && depth < 12; p = parent[p]!, depth++) {
    let v: "azure" | "openai" | "unclear" | undefined;
    if (doc.yamlBlocks.has(p)) v = doc.yamlBlocks.get(p);
    else {
      const ind = indentOf(lines[p]!.text);
      const parts = [lines[p]!.text];
      for (let k = p + 1; k < lines.length; k++) {
        const l = lines[k]!;
        if (isYamlBlank(l)) continue;
        if (indentOf(l.text) <= ind) break;
        if (parent[k] === p) parts.push(l.text);
      }
      v = blockOf(parts.join("\n"));
      doc.yamlBlocks.set(p, v);
    }
    if (v) {
      found = v;
      break;
    }
  }
  doc.yamlBlockAt.set(at, found);
  return found;
}

/**
 * The key whose quoted value starts on a line above and is still open on it (key: 'first line ...), when the line at
 * `at` is one of its continuation lines. A line indented under such a key can only be part of the value.
 */
function openQuotedKey(doc: Doc, at: number): string | undefined {
  const k = yamlParents(doc)[at]!;
  if (k < 0) return undefined;
  const m = /^\s*(?:-\s+)?(["']?)([^"'#:\s][^"'#:]*?)\1\s*:\s+(["'])(.*)$/.exec(doc.lines[k]!.text);
  if (!m) return undefined;
  const rest = m[3] === "'" ? m[4]!.replace(/''/g, "") : m[4]!.replace(/\\./g, "");
  return rest.includes(m[3]!) ? undefined : m[2];
}

/** The line that opens the YAML block scalar ("key: |" or "key: >") the line sits in, or -1. */
function blockScalarParent(doc: Doc, at: number): number {
  const parent = yamlParents(doc);
  const lines = doc.lines;
  for (let k = parent[at]!; k >= 0; k = parent[k]!) {
    const l = lines[k]!;
    if (/(?:^|[:\s-])[|>][-+0-9]*\s*(?:#.*)?$/.test(l.text) && /:\s*[|>]|^\s*-\s*[|>]/.test(l.text)) return k;
    if (indentOf(l.text) === 0) break;
  }
  return -1;
}

/** A TOML or INI table header: a dotted key path of bare or quoted parts in [ ] or [[ ]], with an optional comment. */
const TABLE_HEADER =
  /^\s*\[\[?\s*(?:[\w-]+|"[^"\n]*"|'[^'\n]*')(?:\s*\.\s*(?:[\w-]+|"[^"\n]*"|'[^'\n]*'))*\s*\]\]?\s*(?:[#;].*)?$/;

/** True when the line before `at` (skipping blanks and comments) leaves a multi-line array open: `x = [` or `"a",`. */
function inArrayAfter(lines: Line[], at: number): boolean {
  for (let k = at - 1; k >= 0 && k >= at - 50; k--) {
    const l = lines[k]!.text.replace(/\s+#.*$/, "").trimEnd();
    if (!l || /^\s*[#;]/.test(l)) continue;
    return /[,[]$/.test(l);
  }
  return false;
}

/** TOML and INI: `key = value` (INI also `key: value`), sections start with [name]. */
export function iniCtx(text: string, pos: number, ini: boolean): ConfigCtx {
  const { lines, at, doc } = linesAround(text, pos);
  const line = lines[at]!;
  const res: ConfigCtx = { comment: false, modelish: false, azureKey: false, risky: [], effortNone: false };
  const cs = commentStart(text, line.start, line.end, ini ? "#;" : "#", ini);
  if (cs >= 0 && cs <= pos) {
    res.comment = true;
    return res;
  }
  // A table header ([overrides."gpt-4.1"], [[models]], an INI [gpt-4o] section): its name is a key, never a setting.
  if (TABLE_HEADER.test(line.text) && !inArrayAfter(lines, at)) {
    res.isKey = true;
    res.tableKey = false;
    return res;
  }
  const m = (ini ? /^\s*["']?([\w.\-]+)["']?\s*[=:]/ : /^\s*["']?([\w.\-]+)["']?\s*=/).exec(line.text);
  if (m && pos - line.start < m[0].length && pos >= line.start + m[0].indexOf(m[1]!)) {
    res.isKey = true;
    res.tableKey = SCALAR_VALUE.test(line.text.slice(m[0].length));
    return res;
  }
  if (m && pos - line.start >= m[0].length) {
    res.modelish = MODEL_KEY.test(m[1]!);
    res.azureKey = azureKeyIn(m[1]!, text);
    res.openaiKey = /openai/i.test(m[1]!) && !/azure/i.test(m[1]!);
  } else {
    // inside a multi-line array: find the key that opened it (lines walked share the answer)
    const walked: number[] = [];
    let found: string | null = null;
    for (let k = at - 1; k >= 0; k--) {
      const hit = doc.arrayKeys.get(k);
      if (hit !== undefined) {
        found = hit;
        break;
      }
      walked.push(k);
      const l = lines[k]!.text;
      if (/^\s*\[/.test(l)) break;
      const km = /^\s*["']?([\w.\-]+)["']?\s*=\s*\[/.exec(l);
      if (km) {
        found = km[1]!;
        break;
      }
    }
    for (const k of walked) doc.arrayKeys.set(k, found);
    if (found !== null) res.modelish = MODEL_KEY.test(found);
  }
  const headers = (doc.headers ??= lines.flatMap((l, i) => (/^\s*\[[^\]]*\]\s*(#.*)?$/.test(l.text) ? [i] : [])));
  // the section: after the last header at or above this line, up to the next header below it
  let lo = 0;
  let hi = headers.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (headers[mid]! <= at) lo = mid + 1;
    else hi = mid;
  }
  const from = lo > 0 ? headers[lo - 1]! + 1 : 0;
  const to = lo < headers.length ? headers[lo]! : lines.length;
  const facts = sectionFacts(doc, "eq", from, to, EQ_RISK, EQ_NONE);
  res.risky = facts.risky;
  res.effortNone = facts.effortNone;
  res.where = "section";
  res.block = facts.block;
  return res;
}

export function envCtx(text: string, pos: number): ConfigCtx {
  const ls = lineStartOf(text, pos);
  const le = lineEndOf(text, pos);
  const line = text.slice(ls, le);
  const res: ConfigCtx = { comment: false, modelish: false, azureKey: false, risky: [], effortNone: false };
  if (/^\s*#/.test(line)) {
    res.comment = true;
    return res;
  }
  const m = /^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_.]*)\s*=/.exec(line);
  if (m && pos - ls >= m[0].length) {
    const value = line.slice(m[0].length);
    const quoted = /^\s*["']/.test(value);
    const hash = quoted ? -1 : value.search(/\s#/);
    if (hash >= 0 && pos - ls >= m[0].length + hash) {
      res.comment = true;
      return res;
    }
    res.modelish = /MODEL|LLM/i.test(m[1]!);
    res.azureKey = /DEPLOYMENT|ENGINE|AZURE/i.test(m[1]!);
    res.openaiKey = /OPENAI/i.test(m[1]!) && !/AZURE/i.test(m[1]!);
  }
  const doc = docFor(text);
  doc.env ??= { risky: collect(ENV_RISK, text), effortNone: ENV_NONE.test(text) };
  res.risky = doc.env.risky;
  res.effortNone = doc.env.effortNone;
  res.where = "file";
  return res;
}

const GENERIC_RISK =
  /temperature|\btop_?p\b|\btopP\b|logprobs|tool_?choice|function_?call|prompt_?cache_?retention|\btools\b\s*[:=(]|\bfunctions\b\s*[:=(]/i;

/** Other languages (Go, Ruby, Java, C#, PHP, shell...): only a model-ish key right before the string counts. */
export function genericModelish(text: string, strStart: number): boolean {
  const ls = Math.max(lineStartOf(text, strStart), strStart - 200);
  const prefix = text.slice(ls, strStart);
  return /model\w*["']?\s*(?:=>|:=|:|=|\()\s*$/i.test(prefix);
}

let riskyCache: { text: string; risky: string[] } | null = null;

export function genericRisky(text: string): string[] {
  if (riskyCache && riskyCache.text === text) return riskyCache.risky;
  const m = GENERIC_RISK.exec(text);
  riskyCache = { text, risky: m ? [m[0].replace(/\s*[:=(]$/, "")] : [] };
  return riskyCache.risky;
}

/** Only the comment check of yamlCtx, iniCtx and envCtx: is pos inside a comment on its line? */
export function configComment(kind: "yaml" | "toml" | "ini" | "env", text: string, pos: number): boolean {
  const ls = lineStartOf(text, pos);
  const le = lineEndOf(text, pos);
  if (kind === "env") {
    const line = text.slice(ls, le);
    if (/^\s*#/.test(line)) return true;
    const m = /^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_.]*)\s*=/.exec(line);
    if (!m || pos - ls < m[0].length) return false;
    const value = line.slice(m[0].length);
    if (/^\s*["']/.test(value)) return false;
    const hash = value.search(/\s#/);
    return hash >= 0 && pos - ls >= m[0].length + hash;
  }
  const cs = commentStart(text, ls, le, kind === "ini" ? "#;" : "#", kind !== "toml");
  return cs >= 0 && cs <= pos;
}
