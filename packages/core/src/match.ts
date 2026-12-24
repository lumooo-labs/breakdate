// Exact model ID matching with token boundaries, via a trie. Fast enough for large repos:
// only the first character of each token run is tried against the trie.
import type { BreakEvent } from "./contract.js";
import { matchesIgnore } from "./paths.js";

interface TrieNode {
  next: Map<number, TrieNode> | null;
  /** canonical dataset model ID that ends here */
  id: string | null;
}

/** [A-Za-z0-9._-] */
const TOK = new Uint8Array(128);
for (let c = 48; c <= 57; c++) TOK[c] = 1;
for (let c = 65; c <= 90; c++) TOK[c] = 1;
for (let c = 97; c <= 122; c++) TOK[c] = 1;
TOK[46] = 1; // .
TOK[95] = 1; // _
TOK[45] = 1; // -

export function isTokenChar(c: number): boolean {
  return c < 128 && TOK[c] === 1;
}

export interface ModelMatch {
  start: number;
  end: number;
  /** canonical model ID from the dataset */
  model: string;
  /** set when the match is the base of a fine-tune ID "ft:<base>:..." */
  fineTune?: { start: number; end: number; id: string };
}

export interface EndpointMatch {
  start: number;
  end: number;
  endpoint: string;
  event: BreakEvent;
  /** an SDK chain like audio.translations.create or client.beta.threads, not a path or a host */
  chain: boolean;
  /** set for a detect rule with no pattern: the file itself is what the event affects */
  presence?: boolean;
  /** set when the detect rule says what it finds is a change to check, not a break */
  severity?: "changes";
}

/**
 * Optional detect rules on an event, for services and platform changes that a model ID or an endpoint path does not
 * show: `{ files: ".github/workflows/*.yml", pattern: "runs-on:\\s*ubuntu-22\\.04" }`, or `{ files: "railway.json" }`
 * when the file being there is the sign. `files` uses the same globs as ignore patterns; `pattern` is a JavaScript
 * regular expression, tested per file, case-sensitive, with ^ and $ at line ends. Read defensively: a rule that is
 * not well formed is skipped.
 */
export interface DetectRule {
  files?: string;
  pattern?: string;
  /** with `files` and no `pattern`: a regular expression the file's text must match for the file to be the sign */
  contains?: string;
  /** what the finding names, e.g. "the ubuntu-22.04 runner"; defaults to the matched text or the file name */
  label?: string;
  /** "changes" when what the rule finds may keep working (the event hits only some users of it) */
  severity?: "changes";
}

interface CompiledDetect {
  event: BreakEvent;
  files?: string;
  re?: RegExp;
  /** content the file must have for a rule on its name alone */
  contains?: RegExp;
  label?: string;
  severity?: "changes";
}

function detectRules(e: BreakEvent): DetectRule[] {
  const raw = (e as BreakEvent & { detect?: unknown }).detect;
  if (!Array.isArray(raw)) return [];
  return raw.filter(
    (r): r is DetectRule =>
      !!r &&
      typeof r === "object" &&
      (r.files === undefined || typeof r.files === "string") &&
      (r.pattern === undefined || typeof r.pattern === "string") &&
      (r.contains === undefined || typeof r.contains === "string") &&
      (r.label === undefined || typeof r.label === "string") &&
      (r.severity === undefined || r.severity === "changes") &&
      (r.files !== undefined || r.pattern !== undefined),
  );
}

/** True when a run of dots at j ends a sentence ("uses gpt-4o.") rather than continuing an ID ("gpt-4o.v2"). */
function dotsEnd(text: string, j: number): boolean {
  if (text.charCodeAt(j) !== 46) return false;
  let k = j;
  while (k < text.length && text.charCodeAt(k) === 46) k++;
  return k >= text.length || !isTokenChar(text.charCodeAt(k));
}

/**
 * True when the match follows a dot in code ("beta.threads" in client.beta.threads): a member of an SDK client, which a
 * string can only name, not call. False for part of a host in a URL ("https://eu.api.example.com").
 */
function afterDot(text: string, start: number): boolean {
  if (text.charCodeAt(start - 1) !== 46) return false;
  let k = start - 1;
  while (k > 0 && isTokenChar(text.charCodeAt(k - 1))) k--;
  return text.charCodeAt(k - 1) !== 47;
}

const REGION_PREFIXES = ["us.", "eu.", "apac.", "global.", "jp.", "au.", "ca.", "us-gov."];

function regionPrefixEnd(text: string, i: number): number {
  const c = text.charCodeAt(i);
  // u e a g j c
  if (c !== 117 && c !== 101 && c !== 97 && c !== 103 && c !== 106 && c !== 99) return -1;
  for (const p of REGION_PREFIXES) if (text.startsWith(p, i)) return i + p.length;
  return -1;
}

/** IDs made of common words that name other things too (a "model-router" component, a route). */
const GENERIC_WORD_IDS: ReadonlySet<string> = new Set(["model-router"]);

/** Single words (ada, tts, whisper), very short IDs (o1) and word IDs (model-router) need a clear model setting around them. */
export function isGenericId(id: string): boolean {
  return /^[A-Za-z]+$/.test(id) || id.length <= 3 || GENERIC_WORD_IDS.has(id);
}

export class ModelIndex {
  private readonly root: TrieNode = { next: new Map(), id: null };
  private readonly first = new Uint8Array(65536);
  readonly byModel = new Map<string, BreakEvent[]>();
  /** endpoint paths ("/v1/audio/translations") and hosts with an optional path ("api.val.town", "circleci.com/graphql-unstable") */
  readonly endpointEvents: Array<{ event: BreakEvent; endpoint: string; chain: RegExp | null; host: boolean }> = [];
  readonly detects: CompiledDetect[] = [];
  readonly size: number;

  constructor(events: BreakEvent[]) {
    for (const e of events) {
      for (const raw of e.models ?? []) {
        const m = raw.trim();
        if (!m) continue;
        let list = this.byModel.get(m);
        if (!list) this.byModel.set(m, (list = []));
        if (!list.includes(e)) list.push(e);
      }
      // Every kind: an endpoint retirement, a service that shuts down, a price change on one API.
      for (const raw of e.endpoints ?? []) {
        const ep = raw.trim().replace(/^[a-z][\w+.-]*:\/\//i, "");
        if (ep.startsWith("/")) {
          if (ep.length < 3) continue;
          const segs = ep.replace(/^\/v\d+\//, "/").split("/").filter(Boolean);
          const chain =
            segs.length >= 2 && segs.every((s) => /^[a-z_][a-z0-9_]*$/i.test(s))
              ? new RegExp(`(?<![A-Za-z0-9_$])${segs.join("\\s*\\.\\s*")}\\s*\\.\\s*[A-Za-z_]`, "gi")
              : null;
          this.endpointEvents.push({ event: e, endpoint: ep, chain, host: false });
        } else if (/^[a-z0-9-]+(?:\.[a-z0-9-]+)+(?::\d+)?(?:\/\S*)?$/i.test(ep)) {
          // A host, with or without a path: matched only as a whole host name.
          this.endpointEvents.push({ event: e, endpoint: ep.toLowerCase(), chain: null, host: true });
        }
      }
      for (const r of detectRules(e)) {
        let re: RegExp | undefined;
        let contains: RegExp | undefined;
        if (r.pattern !== undefined) {
          try {
            re = new RegExp(r.pattern, "gm");
          } catch {
            continue;
          }
          if (re.test("")) continue; // a pattern that matches nothing would flag every file
        }
        if (r.contains !== undefined) {
          try {
            contains = new RegExp(r.contains, "m");
          } catch {
            continue;
          }
        }
        this.detects.push({ event: e, files: r.files, re, contains, label: r.label, severity: r.severity });
      }
    }
    for (const m of this.byModel.keys()) {
      this.insert(m, m);
      const lower = m.toLowerCase();
      if (lower !== m && !this.byModel.has(lower)) this.insert(lower, m);
    }
    this.size = this.byModel.size;
  }

  private insert(text: string, id: string): void {
    let node = this.root;
    for (let i = 0; i < text.length; i++) {
      const c = text.charCodeAt(i);
      if (i === 0) this.first[c] = 1;
      if (!node.next) node.next = new Map();
      let nx = node.next.get(c);
      if (!nx) node.next.set(c, (nx = { next: null, id: null }));
      node = nx;
    }
    node.id = id;
  }

  /**
   * Every model ID in text. A match needs a boundary before (start, or a char outside [A-Za-z0-9._-])
   * and after (end, or a char outside that set, which includes "@" for Vertex-style IDs).
   * The longest ID wins at each position.
   */
  findModels(text: string): ModelMatch[] {
    const out: ModelMatch[] = [];
    if (this.size === 0) return out;
    const n = text.length;
    const first = this.first;
    let i = 0;
    while (i < n) {
      const c = text.charCodeAt(i);
      // Token chars are only tried at the start of a run (previous char is a boundary by construction).
      if (first[c] === 1 && (isTokenChar(c) || i === 0 || !isTokenChar(text.charCodeAt(i - 1)))) {
        const hit = this.walk(text, i);
        if (hit) {
          const m: ModelMatch = { start: i, end: hit.end, model: hit.id };
          // fine-tune: "ft:" right before, with a boundary before "ft"
          if (
            i >= 3 &&
            text.charCodeAt(i - 1) === 58 &&
            text.charCodeAt(i - 2) === 116 &&
            text.charCodeAt(i - 3) === 102 &&
            (i === 3 || !isTokenChar(text.charCodeAt(i - 4)))
          ) {
            let e = hit.end;
            while (e < n) {
              const d = text.charCodeAt(e);
              if (isTokenChar(d) || d === 58) e++;
              else break;
            }
            m.fineTune = { start: i - 3, end: e, id: text.slice(i - 3, e) };
          }
          out.push(m);
          i = m.fineTune ? m.fineTune.end : hit.end;
          continue;
        }
      }
      if (isTokenChar(c)) {
        // Bedrock cross-region inference profiles put a region before the ID: "us.anthropic.claude-...".
        const k = regionPrefixEnd(text, i);
        if (k > 0) {
          const hit = this.walk(text, k);
          if (hit && hit.id.includes(".")) {
            out.push({ start: k, end: hit.end, model: hit.id });
            i = hit.end;
            continue;
          }
        }
        // A run that starts with hyphens: shell defaults like "${MODEL:-gpt-4o}" or "${MODEL-gpt-4o}".
        // A run right after a backslash escape: "Model:\ngpt-4o" (the escape letter joins the run).
        let k2 = -1;
        if (c === 45) {
          let h = i;
          while (h < n && text.charCodeAt(h) === 45) h++;
          if (h < n && first[text.charCodeAt(h)] === 1) k2 = h;
        } else if (i >= 2 && text.charCodeAt(i - 1) === 123 && text.charCodeAt(i - 2) === 36) {
          // "${VAR-gpt-4o}": the variable name and the default share one run
          let h = i;
          while (h < n && /[A-Za-z0-9_]/.test(text[h]!)) h++;
          if (text.charCodeAt(h) === 45) {
            while (h < n && text.charCodeAt(h) === 45) h++;
            if (h < n && first[text.charCodeAt(h)] === 1) k2 = h;
          }
        } else if ((c === 110 || c === 116 || c === 114) && i > 0 && text.charCodeAt(i - 1) === 92 && first[text.charCodeAt(i + 1)] === 1) {
          k2 = i + 1;
        }
        if (k2 > 0) {
          const hit = this.walk(text, k2);
          if (hit) {
            out.push({ start: k2, end: hit.end, model: hit.id });
            i = hit.end;
            continue;
          }
        }
        // skip the rest of this token run
        i++;
        while (i < n && isTokenChar(text.charCodeAt(i))) i++;
      } else {
        i++;
      }
    }
    return out;
  }

  /** Longest ID starting at i that ends on a boundary. */
  private walk(text: string, i: number): { end: number; id: string } | null {
    const n = text.length;
    let node: TrieNode | undefined = this.root.next!.get(text.charCodeAt(i));
    let j = i + 1;
    let bestEnd = -1;
    let bestId: string | null = null;
    while (node) {
      if (node.id !== null && (j >= n || !isTokenChar(text.charCodeAt(j)) || dotsEnd(text, j))) {
        bestEnd = j;
        bestId = node.id;
      }
      if (j >= n || !node.next) break;
      node = node.next.get(text.charCodeAt(j));
      j++;
    }
    return bestId === null ? null : { end: bestEnd, id: bestId };
  }

  /**
   * Literal endpoint paths ("/v1/audio/translations", also with a trailing "/"), paths joined to a base URL
   * ("{BASE}/audio/translations", BASE + "/audio/translations", urljoin(BASE, "audio/translations")),
   * and SDK chains in any case ("audio.translations.create", "Audio.Translations.New").
   */
  findEndpoints(text: string): EndpointMatch[] {
    const out: EndpointMatch[] = [];
    const endsPath = (from: number) => {
      if (from >= text.length) return true;
      const after = text.charCodeAt(from);
      if (after === 47) return from + 1 >= text.length || !(isTokenChar(text.charCodeAt(from + 1)) || text.charCodeAt(from + 1) === 47);
      return !isTokenChar(after);
    };
    for (const { event, endpoint, chain, host } of this.endpointEvents) {
      let from = 0;
      if (host) {
        // "api.val.town" in "https://api.val.town/v1", not in "docs.api.val.town" or "api.val.town.example"
        for (;;) {
          const k = text.indexOf(endpoint, from);
          if (k < 0) break;
          from = k + endpoint.length;
          const before = k > 0 ? text.charCodeAt(k - 1) : 32;
          if (isTokenChar(before) && before !== 95) continue;
          if (endpoint.includes("/") ? !endsPath(from) : from < text.length && (isTokenChar(text.charCodeAt(from)) && text.charCodeAt(from) !== 95)) continue;
          out.push({ start: k, end: from, endpoint, event, chain: false });
        }
        continue;
      }
      for (;;) {
        const k = text.indexOf(endpoint, from);
        if (k < 0) break;
        from = k + endpoint.length;
        if (!endsPath(from)) continue;
        out.push({ start: k, end: from, endpoint, event, chain: false });
      }
      // Paths joined to a base URL, written without the version segment.
      const rel = endpoint.replace(/^\/v\d+\//, "");
      if (rel !== endpoint && rel.includes("/")) {
        from = 0;
        for (;;) {
          const k = text.indexOf(rel, from);
          if (k < 0) break;
          from = k + rel.length;
          if (!endsPath(from)) continue;
          const p1 = text.charCodeAt(k - 1);
          const p2 = text.charCodeAt(k - 2);
          const quote = (c: number) => c === 34 || c === 39 || c === 96;
          const joined = (p1 === 47 && (p2 === 125 || quote(p2))) || quote(p1);
          if (!joined) continue;
          const start = p1 === 47 ? k - 1 : k;
          out.push({ start, end: from, endpoint, event, chain: false });
        }
      }
      if (chain) {
        chain.lastIndex = 0;
        let m: RegExpExecArray | null;
        while ((m = chain.exec(text))) {
          const end = m.index + m[0].length - 1;
          let e2 = end;
          while (e2 > m.index && /[\s.]/.test(text[e2 - 1]!)) e2--;
          out.push({ start: m.index, end: e2, endpoint, event, chain: true });
        }
      }
    }
    return out.sort((a, b) => a.start - b.start);
  }

  /** Detect rules that match this file: pattern matches, or the file itself for rules without a pattern. */
  findDetects(path: string, text: string): EndpointMatch[] {
    const out: EndpointMatch[] = [];
    for (const d of this.detects) {
      if (d.files !== undefined && !matchesIgnore(path, d.files)) continue;
      if (d.contains && !d.contains.test(text)) continue;
      if (!d.re) {
        const name = path.slice(path.lastIndexOf("/") + 1);
        const hit: EndpointMatch = { start: 0, end: 0, endpoint: d.label ?? name, event: d.event, chain: false, presence: true };
        if (d.severity) hit.severity = d.severity;
        out.push(hit);
        continue;
      }
      d.re.lastIndex = 0;
      let m: RegExpExecArray | null;
      while ((m = d.re.exec(text))) {
        if (m[0].length === 0) {
          d.re.lastIndex++;
          continue;
        }
        const hit: EndpointMatch = { start: m.index, end: m.index + m[0].length, endpoint: d.label ?? m[0].trim(), event: d.event, chain: afterDot(text, m.index) };
        if (d.severity) hit.severity = d.severity;
        out.push(hit);
      }
    }
    return out.sort((a, b) => a.start - b.start);
  }
}

const cache = new WeakMap<BreakEvent[], ModelIndex>();

export function indexFor(events: BreakEvent[]): ModelIndex {
  let idx = cache.get(events);
  if (!idx) {
    idx = new ModelIndex(events);
    cache.set(events, idx);
  }
  return idx;
}
