// A small lexer that finds strings, comments and brackets. It is not a parser: it only needs to be right
// enough to tell code from strings and comments and to match brackets for call-site location.

export type LexMode = "python" | "js" | "clike" | "hash" | "sql" | "markup";

/** Extra comment and string rules for some languages that share a mode. */
export interface LexFlags {
  /** HTML comments <!-- --> (html, vue, svelte, astro) */
  htmlComments?: boolean;
  /** "#" line comments as well as "//" (php) */
  hashToo?: boolean;
  /** Rust lifetimes: 'a is not a string */
  rustLifetimes?: boolean;
  /** Ruby =begin ... =end block comments */
  rubyBlocks?: boolean;
  /** Lua: "--" line comments and --[[ ... ]] block comments, and no slash comments */
  luaComments?: boolean;
}

export interface LexSpec {
  mode: LexMode;
  flags?: LexFlags;
}

export interface StrTok {
  start: number;
  end: number;
  /** content start and end (between the quotes) */
  cs: number;
  ce: number;
  /** quote text: ", ', """, ''', `, or / for JS regex literals */
  q: string;
}

export interface Bracket {
  open: number;
  /** index of the closing bracket, or text.length if never closed */
  close: number;
  ch: "(" | "[" | "{";
  parent: Bracket | null;
  /** never closed, or closed by the wrong kind of bracket */
  broken?: boolean;
}

const OPEN_FOR: Record<number, number> = { 41: 40, 93: 91, 125: 123 };
const REGEX_PREV = new Set("(,=:[!&|?{};+-*%>~^".split("").map((c) => c.charCodeAt(0)));
const REGEX_KEYWORDS = new Set([
  "return", "typeof", "instanceof", "in", "of", "new", "delete", "void", "throw", "case", "do", "else", "yield", "await",
]);

export function isIdentChar(c: number): boolean {
  return (c >= 48 && c <= 57) || (c >= 65 && c <= 90) || (c >= 97 && c <= 122) || c === 95 || c === 36 || c > 127;
}

function isSpace(c: number): boolean {
  return c === 32 || c === 9 || c === 10 || c === 13 || c === 12 || c === 11;
}

export class Lexed {
  readonly strings: StrTok[] = [];
  readonly comments: Array<[number, number]> = [];
  readonly brackets: Bracket[] = [];
  readonly strByStart = new Map<number, StrTok>();
  readonly comByStart = new Map<number, number>();
  readonly comByEnd = new Map<number, number>();
  readonly brByOpen = new Map<number, Bracket>();
  readonly brByClose = new Map<number, Bracket>();
  /** opening offsets of broken brackets, sorted */
  readonly brokenOpens: number[] = [];

  constructor(
    readonly text: string,
    readonly mode: LexMode,
  ) {}

  addString(t: StrTok): void {
    this.strings.push(t);
    this.strByStart.set(t.start, t);
  }

  addComment(s: number, e: number): void {
    this.comments.push([s, e]);
    this.comByStart.set(s, e);
    this.comByEnd.set(e, s);
  }

  /** The string token that contains pos (quotes included), if any. */
  stringAt(pos: number): StrTok | undefined {
    const a = this.strings;
    let lo = 0;
    let hi = a.length - 1;
    let best = -1;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      if (a[mid]!.start <= pos) {
        best = mid;
        lo = mid + 1;
      } else hi = mid - 1;
    }
    if (best < 0) return undefined;
    const t = a[best]!;
    return pos < t.end ? t : undefined;
  }

  inComment(pos: number): boolean {
    const a = this.comments;
    let lo = 0;
    let hi = a.length - 1;
    let best = -1;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      if (a[mid]![0] <= pos) {
        best = mid;
        lo = mid + 1;
      } else hi = mid - 1;
    }
    return best >= 0 && pos < a[best]![1];
  }

  /** Innermost bracket pair that strictly contains pos. */
  enclosing(pos: number): Bracket | undefined {
    const a = this.brackets;
    let lo = 0;
    let hi = a.length - 1;
    let best = -1;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      if (a[mid]!.open < pos) {
        best = mid;
        lo = mid + 1;
      } else hi = mid - 1;
    }
    let b: Bracket | null = best >= 0 ? a[best]! : null;
    while (b && !(b.open < pos && pos < b.close)) b = b.parent;
    return b ?? undefined;
  }

  /** True when the bracket is closed properly and every bracket inside it is too. */
  sound(b: Bracket): boolean {
    if (b.broken) return false;
    const a = this.brokenOpens;
    let lo = 0;
    let hi = a.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (a[mid]! <= b.open) lo = mid + 1;
      else hi = mid;
    }
    return !(lo < a.length && a[lo]! < b.close);
  }

  /** First position at or after pos that is not whitespace or a comment (bounded by end). */
  skipTrivia(pos: number, end: number): number {
    const t = this.text;
    while (pos < end) {
      const c = t.charCodeAt(pos);
      if (isSpace(c)) {
        pos++;
        continue;
      }
      const ce = this.comByStart.get(pos);
      if (ce !== undefined) {
        pos = ce;
        continue;
      }
      break;
    }
    return pos;
  }

  /** Last position (exclusive) before pos that is not whitespace or a comment (bounded by start). */
  trimTriviaEnd(start: number, pos: number): number {
    const t = this.text;
    while (pos > start) {
      const c = t.charCodeAt(pos - 1);
      if (isSpace(c)) {
        pos--;
        continue;
      }
      const cs = this.comByEnd.get(pos);
      if (cs !== undefined && cs >= start) {
        pos = cs;
        continue;
      }
      break;
    }
    return pos;
  }

  /**
   * Visit positions in [from, to) that are at bracket depth 0 relative to `from`,
   * skipping strings, comments and nested brackets. Return true from cb to stop.
   */
  forEachTopLevel(from: number, to: number, cb: (pos: number, ch: number) => boolean | void): void {
    const t = this.text;
    let k = from;
    while (k < to) {
      const s = this.strByStart.get(k);
      if (s) {
        k = s.end;
        continue;
      }
      const ce = this.comByStart.get(k);
      if (ce !== undefined) {
        k = ce;
        continue;
      }
      const b = this.brByOpen.get(k);
      if (b) {
        if (cb(k, t.charCodeAt(k)) === true) return;
        k = b.close + 1;
        continue;
      }
      if (cb(k, t.charCodeAt(k)) === true) return;
      k++;
    }
  }
}

function lineEnd(text: string, i: number): number {
  const e = text.indexOf("\n", i);
  if (e < 0) return text.length;
  return e > i && text.charCodeAt(e - 1) === 13 ? e - 1 : e;
}

function scanQuoted(text: string, i: number, q: number): number {
  const n = text.length;
  let k = i + 1;
  while (k < n) {
    const c = text.charCodeAt(k);
    if (c === 92) {
      k += 2;
      continue;
    }
    if (c === q) return k + 1;
    if (c === 10) return k;
    k++;
  }
  return n;
}

function scanTriple(text: string, i: number, q: string): number {
  const n = text.length;
  const close = q + q + q;
  let k = i + 3;
  while (k < n) {
    const c = text.charCodeAt(k);
    if (c === 92) {
      k += 2;
      continue;
    }
    if (text.startsWith(close, k)) return k + 3;
    k++;
  }
  return n;
}

function isFPrefix(c: number): boolean {
  // f F t T
  return c === 102 || c === 70 || c === 116 || c === 84;
}

/** Python f-string or t-string starting at the quote j. Expressions in {...} may hold any quotes (PEP 701). */
function scanFString(text: string, j: number, qs: string, triple: boolean): number {
  const n = text.length;
  const close = triple ? qs + qs + qs : qs;
  let k = j + close.length;
  while (k < n) {
    const c = text.charCodeAt(k);
    if (c === 92) {
      k += 2;
      continue;
    }
    if (!triple && c === 10) return k;
    if (text.startsWith(close, k)) return k + close.length;
    if (c === 123) {
      if (text.charCodeAt(k + 1) === 123) {
        k += 2;
        continue;
      }
      k = scanFExpr(text, k + 1, triple);
      continue;
    }
    k++;
  }
  return n;
}

/** Inside an f-string expression, just after "{". Returns the index after the matching "}". */
function scanFExpr(text: string, k: number, triple: boolean): number {
  const n = text.length;
  let depth = 0;
  while (k < n) {
    const c = text.charCodeAt(k);
    if (!triple && c === 10) return k;
    if (c === 34 || c === 39) {
      const qs = text[k]!;
      const tri = text.startsWith(qs + qs + qs, k);
      const f = k > 0 && isFPrefix(text.charCodeAt(k - 1)) && !(k > 1 && isIdentChar(text.charCodeAt(k - 2)) && !isPyPrefix(text.charCodeAt(k - 2)));
      k = f ? scanFString(text, k, qs, tri) : tri ? scanTriple(text, k, qs) : scanQuoted(text, k, c);
      continue;
    }
    if (c === 40 || c === 91 || c === 123) depth++;
    else if (c === 41 || c === 93) depth--;
    else if (c === 125) {
      if (depth <= 0) return k + 1;
      depth--;
    }
    k++;
  }
  return n;
}

function scanJsExpr(text: string, k: number): number {
  // k is just after "${"; returns index after the matching "}"
  const n = text.length;
  let depth = 0;
  while (k < n) {
    const c = text.charCodeAt(k);
    if (c === 39 || c === 34) {
      k = scanQuoted(text, k, c);
      continue;
    }
    if (c === 96) {
      k = scanTemplate(text, k);
      continue;
    }
    if (c === 47 && text.charCodeAt(k + 1) === 47) {
      k = lineEnd(text, k);
      continue;
    }
    if (c === 47 && text.charCodeAt(k + 1) === 42) {
      const e = text.indexOf("*/", k + 2);
      k = e < 0 ? n : e + 2;
      continue;
    }
    if (c === 123) depth++;
    else if (c === 125) {
      if (depth === 0) return k + 1;
      depth--;
    }
    k++;
  }
  return n;
}

function scanTemplate(text: string, i: number): number {
  const n = text.length;
  let k = i + 1;
  while (k < n) {
    const c = text.charCodeAt(k);
    if (c === 92) {
      k += 2;
      continue;
    }
    if (c === 96) return k + 1;
    if (c === 36 && text.charCodeAt(k + 1) === 123) {
      k = scanJsExpr(text, k + 2);
      continue;
    }
    k++;
  }
  return n;
}

function scanRegex(text: string, i: number): number {
  const n = text.length;
  let k = i + 1;
  let inClass = false;
  if (k < n && (text.charCodeAt(k) === 47 || text.charCodeAt(k) === 42)) return -1;
  while (k < n) {
    const c = text.charCodeAt(k);
    if (c === 10 || c === 13) return -1;
    if (c === 92) {
      k += 2;
      continue;
    }
    if (inClass) {
      if (c === 93) inClass = false;
    } else if (c === 91) inClass = true;
    else if (c === 47) {
      k++;
      while (k < n && isIdentChar(text.charCodeAt(k))) k++;
      return k;
    }
    k++;
  }
  return -1;
}

function regexAllowed(text: string, lastSig: number): boolean {
  if (lastSig < 0) return true;
  const c = text.charCodeAt(lastSig);
  if (REGEX_PREV.has(c) || c === 125) return true;
  if (isIdentChar(c)) {
    let s = lastSig;
    while (s > 0 && isIdentChar(text.charCodeAt(s - 1))) s--;
    return REGEX_KEYWORDS.has(text.slice(s, lastSig + 1));
  }
  return false;
}

function isPyPrefix(c: number): boolean {
  // r R b B u U f F t T
  return c === 114 || c === 82 || c === 98 || c === 66 || c === 117 || c === 85 || c === 102 || c === 70 || c === 116 || c === 84;
}

export function lex(text: string, mode: LexMode, flags: LexFlags = {}): Lexed {
  const L = new Lexed(text, mode);
  const n = text.length;
  const stack: Bracket[] = [];
  const hashComments = mode === "python" || mode === "hash";
  const slashComments = (mode === "js" || mode === "clike" || mode === "sql") && !flags.luaComments;
  let lastSig = -1;
  let i = 0;
  while (i < n) {
    const c = text.charCodeAt(i);
    if (isSpace(c)) {
      i++;
      continue;
    }
    if ((mode === "markup" || flags.htmlComments) && c === 60 && text.startsWith("<!--", i)) {
      const f = text.indexOf("-->", i + 4);
      const e = f < 0 ? n : f + 3;
      L.addComment(i, e);
      i = e;
      continue;
    }
    if (flags.rubyBlocks && c === 61 && (i === 0 || text.charCodeAt(i - 1) === 10) && text.startsWith("=begin", i)) {
      const f = text.indexOf("\n=end", i);
      const e = f < 0 ? n : lineEnd(text, f + 1);
      L.addComment(i, e);
      i = e;
      continue;
    }
    if (flags.luaComments && c === 45 && text.charCodeAt(i + 1) === 45) {
      // --[[ ... ]], --[==[ ... ]==]: a block comment; anything else after -- runs to the end of the line
      const lb = /^\[(=*)\[/.exec(text.slice(i + 2, i + 40));
      let e: number;
      if (lb) {
        const f = text.indexOf(`]${lb[1]}]`, i + 2 + lb[0].length);
        e = f < 0 ? n : f + lb[1]!.length + 2;
      } else e = lineEnd(text, i);
      L.addComment(i, e);
      i = e;
      continue;
    }
    if (mode === "sql" && c === 45 && text.charCodeAt(i + 1) === 45) {
      const e = lineEnd(text, i);
      L.addComment(i, e);
      i = e;
      continue;
    }
    if (flags.hashToo && c === 35 && text.charCodeAt(i + 1) !== 91) {
      const e = lineEnd(text, i);
      L.addComment(i, e);
      i = e;
      continue;
    }
    if (flags.rustLifetimes && c === 39) {
      const d = text.charCodeAt(i + 1);
      if (((d >= 65 && d <= 90) || (d >= 97 && d <= 122) || d === 95) && text.charCodeAt(i + 2) !== 39) {
        // 'a or 'static: a lifetime, not a char literal
        lastSig = i;
        i++;
        continue;
      }
    }
    if (mode === "markup" && c !== 34 && c !== 39) {
      i++;
      continue;
    }
    if (hashComments && c === 35 && (mode === "python" || i === 0 || isSpace(text.charCodeAt(i - 1)))) {
      const e = lineEnd(text, i);
      L.addComment(i, e);
      i = e;
      continue;
    }
    if (slashComments && c === 47) {
      const d = text.charCodeAt(i + 1);
      if (d === 47) {
        const e = lineEnd(text, i);
        L.addComment(i, e);
        i = e;
        continue;
      }
      if (d === 42) {
        const f = text.indexOf("*/", i + 2);
        const e = f < 0 ? n : f + 2;
        L.addComment(i, e);
        i = e;
        continue;
      }
      if (mode === "js" && regexAllowed(text, lastSig)) {
        const e = scanRegex(text, i);
        if (e > 0) {
          let ce = e - 1;
          while (ce > i && text.charCodeAt(ce) !== 47) ce--;
          L.addString({ start: i, end: e, cs: i + 1, ce, q: "/" });
          lastSig = e - 1;
          i = e;
          continue;
        }
      }
    }
    // Python string prefixes: r"", f"", rb'', etc.
    if (mode === "python" && isPyPrefix(c) && (i === 0 || !isIdentChar(text.charCodeAt(i - 1)))) {
      let j = i + 1;
      if (j < n && isPyPrefix(text.charCodeAt(j))) j++;
      const q = text.charCodeAt(j);
      if (q === 34 || q === 39) {
        const qs = text[j]!;
        const triple = text.startsWith(qs + qs + qs, j);
        let fstr = false;
        for (let k = i; k < j; k++) if (isFPrefix(text.charCodeAt(k))) fstr = true;
        const e = fstr ? scanFString(text, j, qs, triple) : triple ? scanTriple(text, j, qs) : scanQuoted(text, j, q);
        const ql = triple ? 3 : 1;
        const closed = triple ? text.startsWith(qs + qs + qs, e - 3) && e - 3 >= j + 3 : text.charCodeAt(e - 1) === q && e - 1 > j;
        L.addString({ start: i, end: e, cs: j + ql, ce: closed ? e - ql : e, q: triple ? qs + qs + qs : qs });
        lastSig = e - 1;
        i = e;
        continue;
      }
    }
    if (c === 34 || c === 39) {
      const qs = text[i]!;
      if (mode === "python" && text.startsWith(qs + qs + qs, i)) {
        const e = scanTriple(text, i, qs);
        const closed = e - 3 >= i + 3 && text.startsWith(qs + qs + qs, e - 3);
        L.addString({ start: i, end: e, cs: i + 3, ce: closed ? e - 3 : e, q: qs + qs + qs });
        lastSig = e - 1;
        i = e;
        continue;
      }
      const e = scanQuoted(text, i, c);
      const closed = e - 1 > i && text.charCodeAt(e - 1) === c;
      L.addString({ start: i, end: e, cs: i + 1, ce: closed ? e - 1 : e, q: qs });
      lastSig = e - 1;
      i = e;
      continue;
    }
    if (c === 96 && (mode === "js" || mode === "clike")) {
      const e = mode === "js" ? scanTemplate(text, i) : scanQuoted(text, i, 96);
      const closed = e - 1 > i && text.charCodeAt(e - 1) === 96;
      L.addString({ start: i, end: e, cs: i + 1, ce: closed ? e - 1 : e, q: "`" });
      lastSig = e - 1;
      i = e;
      continue;
    }
    if (c === 40 || c === 91 || c === 123) {
      const b: Bracket = {
        open: i,
        close: -1,
        ch: (c === 40 ? "(" : c === 91 ? "[" : "{") as Bracket["ch"],
        parent: stack.length ? stack[stack.length - 1]! : null,
      };
      L.brackets.push(b);
      L.brByOpen.set(i, b);
      stack.push(b);
    } else if (c === 41 || c === 93 || c === 125) {
      const want = OPEN_FOR[c]!;
      let k = stack.length - 1;
      while (k >= 0 && stack[k]!.ch.charCodeAt(0) !== want) k--;
      if (k >= 0) {
        while (stack.length > k + 1) {
          const lost = stack.pop()!;
          lost.close = i;
          lost.broken = true;
          L.brokenOpens.push(lost.open);
        }
        const b = stack.pop()!;
        b.close = i;
        L.brByClose.set(i, b);
      }
    }
    lastSig = i;
    i++;
  }
  for (const b of stack) {
    b.close = n;
    b.broken = true;
    L.brokenOpens.push(b.open);
  }
  L.brokenOpens.sort((a, b) => a - b);
  return L;
}

/** Lexer mode and flags for a file path, or null when the file is not code we lex. */
export function lexSpecFor(path: string): LexSpec | null {
  const slash = path.lastIndexOf("/");
  let base = path.slice(slash + 1);
  // Template copies ("app.rb.example") are read as the file they are a copy of.
  const inner = base.replace(/\.(?:example|sample|template|tmpl|tpl|dist)$/i, "");
  if (inner !== base && inner.lastIndexOf(".") > 0) base = inner;
  const dot = base.lastIndexOf(".");
  const ext = dot <= 0 ? "" : base.slice(dot + 1).toLowerCase();
  if (/^(?:Dockerfile|Containerfile)(?:\..*)?$/.test(base) || ext === "dockerfile" || base === ".envrc" || base === "Makefile") return { mode: "hash" };
  switch (ext) {
    case "properties":
    case "conf":
    case "dockerfile":
    case "mk":
      return { mode: "hash" };
    case "rb":
      return { mode: "hash", flags: { rubyBlocks: true } };
    case "sql":
      return { mode: "sql" };
    case "html":
    case "htm":
    // SVG is XML: comments are <!-- -->, text nodes are labels drawn in the image.
    case "svg":
      return { mode: "markup" };
    case "vue":
    case "svelte":
    case "astro":
      return { mode: "clike", flags: { htmlComments: true } };
    case "php":
      return { mode: "clike", flags: { hashToo: true } };
    case "rs":
      return { mode: "clike", flags: { rustLifetimes: true } };
    case "bicep":
    // Protocol Buffers and Prisma schemas: // and /* */ comments, quoted strings
    case "proto":
    case "prisma":
      return { mode: "clike" };
    case "graphql":
    case "gql":
      return { mode: "hash" };
    case "lua":
      return { mode: "clike", flags: { luaComments: true } };
  }
  const mode = lexModeFor(ext);
  return mode ? { mode } : null;
}

/** Lexer mode for a file extension, or null when the file is not code we lex. */
export function lexModeFor(ext: string): LexMode | null {
  switch (ext) {
    case "py":
    case "pyi":
      return "python";
    case "js":
    case "jsx":
    case "mjs":
    case "cjs":
    case "ts":
    case "tsx":
    case "mts":
    case "cts":
    case "json":
    case "jsonc":
    case "json5":
    case "jsonl":
      return "js";
    case "go":
    case "java":
    case "kt":
    case "kts":
    case "scala":
    case "swift":
    case "cs":
    case "c":
    case "h":
    case "cpp":
    case "hpp":
    case "cc":
    case "rs":
    case "dart":
    case "groovy":
    case "php":
    case "vue":
    case "svelte":
    case "astro":
      return "clike";
    case "rb":
    case "sh":
    case "bash":
    case "zsh":
    case "pl":
    case "r":
    case "ex":
    case "exs":
    case "ps1":
    case "tf":
    case "hcl":
    case "nix":
      return "hash";
    default:
      return null;
  }
}
