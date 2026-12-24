// Column defaults set by SQL DDL (CREATE TABLE, ALTER TABLE), found in .sql files and in SQL written inside code
// strings. Used to tell the live default of a column from older migrations that a later one overrides.

/** One statement that sets or removes the default of a column. */
export interface SqlDefault {
  /** "table.column", lower case, without schema or quotes; "table.*" when the whole table is dropped */
  key: string;
  /** offsets of the quoted literal's content (after the opening quote), or -1 when the default is removed */
  start: number;
  end: number;
  /** offset of the statement part, for text order */
  at: number;
}

const NAME = String.raw`(?:[\x60"\[]?[\w$]+[\x60"\]]?\s*\.\s*)*[\x60"\[]?[\w$]+[\x60"\]]?`;
const CREATE_RE = new RegExp(
  String.raw`\bCREATE\s+(?:OR\s+REPLACE\s+)?(?:(?:GLOBAL|LOCAL)\s+)?(?:(?:TEMP|TEMPORARY|UNLOGGED)\s+)?TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?(${NAME})\s*\(`,
  "gi",
);
const ALTER_RE = new RegExp(String.raw`\bALTER\s+TABLE\s+(?:IF\s+EXISTS\s+)?(?:ONLY\s+)?(${NAME})\s+`, "gi");
const DROP_TABLE_RE = new RegExp(String.raw`\bDROP\s+TABLE\s+(?:IF\s+EXISTS\s+)?(${NAME})`, "gi");
const DEFAULT_LIT = /\bDEFAULT\s*\(?\s*'((?:[^'\n]|'')*)'/i;
const COL = String.raw`([\x60"\[]?[\w$]+[\x60"\]]?)`;
const SET_DEFAULT = new RegExp(String.raw`^\s*ALTER\s+(?:COLUMN\s+)?${COL}\s+SET\s+DEFAULT\s*\(?\s*'((?:[^'\n]|'')*)'`, "i");
const DROP_DEFAULT = new RegExp(String.raw`^\s*ALTER\s+(?:COLUMN\s+)?${COL}\s+DROP\s+DEFAULT\b`, "i");
const ADD_COLUMN = new RegExp(String.raw`^\s*ADD\s+(?:COLUMN\s+)?(?:IF\s+NOT\s+EXISTS\s+)?${COL}\s`, "i");
const MODIFY_COLUMN = new RegExp(String.raw`^\s*(?:MODIFY|CHANGE)\s+(?:COLUMN\s+)?${COL}\s`, "i");
const DROP_COLUMN = new RegExp(String.raw`^\s*DROP\s+(?:COLUMN\s+)?(?:IF\s+EXISTS\s+)?${COL}`, "i");
const NOT_COLUMN = /^\s*(?:CONSTRAINT|PRIMARY|UNIQUE|FOREIGN|CHECK|INDEX|KEY|EXCLUDE|LIKE)\b/i;

/** Last part of a possibly dotted, quoted name, lower case: public."Settings" -> settings. */
function bare(name: string): string {
  const parts = name.split(".");
  return parts[parts.length - 1]!.trim().replace(/^[\x60"[]|[\x60"\]]$/g, "").toLowerCase();
}

/** Index of the parenthesis that closes the one at `open`, skipping quoted text, or -1. Looks at most `limit` chars. */
function closeParen(text: string, open: number, limit = 20000): number {
  let depth = 0;
  const end = Math.min(text.length, open + limit);
  for (let i = open; i < end; i++) {
    const c = text[i]!;
    if (c === "'") {
      const j = text.indexOf("'", i + 1);
      if (j < 0) return -1;
      i = j;
    } else if (c === "(") depth++;
    else if (c === ")" && --depth === 0) return i;
  }
  return -1;
}

/** Top-level comma-separated parts of text[from, to), skipping parentheses and quoted text. */
function topParts(text: string, from: number, to: number): Array<[number, number]> {
  const out: Array<[number, number]> = [];
  let depth = 0;
  let s = from;
  for (let i = from; i < to; i++) {
    const c = text[i]!;
    if (c === "'") {
      const j = text.indexOf("'", i + 1);
      if (j < 0 || j >= to) break;
      i = j;
    } else if (c === "(") depth++;
    else if (c === ")") depth--;
    else if (c === "," && depth === 0) {
      out.push([s, i]);
      s = i + 1;
    }
  }
  out.push([s, to]);
  return out;
}

/**
 * Every column default that SQL in `text` sets or removes, in text order. Reads CREATE TABLE column definitions,
 * ALTER TABLE ... ALTER COLUMN ... SET/DROP DEFAULT, ADD COLUMN ... DEFAULT, MySQL MODIFY/CHANGE COLUMN, DROP COLUMN
 * and DROP TABLE. Only quoted literal defaults are kept (a model ID is a string).
 */
export function sqlDefaults(text: string): SqlDefault[] {
  if (!/\b(?:TABLE)\b/i.test(text)) return [];
  const out: SqlDefault[] = [];
  let m: RegExpExecArray | null;
  CREATE_RE.lastIndex = 0;
  while ((m = CREATE_RE.exec(text))) {
    const table = bare(m[1]!);
    const open = m.index + m[0].length - 1;
    const close = closeParen(text, open);
    if (close < 0) continue;
    for (const [a, b] of topParts(text, open + 1, close)) {
      const seg = text.slice(a, b);
      if (NOT_COLUMN.test(seg)) continue;
      const col = /^\s*([\x60"[]?[\w$]+[\x60"\]]?)/.exec(seg);
      const d = DEFAULT_LIT.exec(seg);
      if (!col || !d) continue;
      const start = a + d.index + d[0].length - 1 - d[1]!.length;
      out.push({ key: `${table}.${bare(col[1]!)}`, start, end: start + d[1]!.length, at: start });
    }
  }
  ALTER_RE.lastIndex = 0;
  while ((m = ALTER_RE.exec(text))) {
    const table = bare(m[1]!);
    const from = m.index + m[0].length;
    // The statement ends at a semicolon or where the string holding it ends.
    let to = from;
    const cap = Math.min(text.length, from + 4000);
    for (; to < cap; to++) {
      const c = text[to]!;
      if (c === "'") {
        const j = text.indexOf("'", to + 1);
        if (j < 0 || j >= cap) break;
        to = j;
      } else if (c === ";" || c === '"' || c === "`") break;
    }
    for (const [a, b] of topParts(text, from, to)) {
      const seg = text.slice(a, b);
      let x: RegExpExecArray | null;
      if ((x = SET_DEFAULT.exec(seg))) {
        const start = a + x[0].length - 1 - x[2]!.length;
        out.push({ key: `${table}.${bare(x[1]!)}`, start, end: start + x[2]!.length, at: start });
      } else if ((x = DROP_DEFAULT.exec(seg))) {
        out.push({ key: `${table}.${bare(x[1]!)}`, start: -1, end: -1, at: a });
      } else if ((x = ADD_COLUMN.exec(seg) ?? MODIFY_COLUMN.exec(seg))) {
        const d = DEFAULT_LIT.exec(seg);
        const key = `${table}.${bare(x[1]!)}`;
        if (d) {
          const start = a + d.index + d[0].length - 1 - d[1]!.length;
          out.push({ key, start, end: start + d[1]!.length, at: start });
        } else if (/^\s*(?:MODIFY|CHANGE)\b/i.test(seg)) out.push({ key, start: -1, end: -1, at: a });
      } else if ((x = DROP_COLUMN.exec(seg)) && !/^\s*DROP\s+(?:CONSTRAINT|INDEX|KEY|PRIMARY|FOREIGN|DEFAULT)\b/i.test(seg)) {
        out.push({ key: `${table}.${bare(x[1]!)}`, start: -1, end: -1, at: a });
      }
    }
  }
  DROP_TABLE_RE.lastIndex = 0;
  while ((m = DROP_TABLE_RE.exec(text))) out.push({ key: `${bare(m[1]!)}.*`, start: -1, end: -1, at: m.index });
  // Text order, so a later statement in the same file wins.
  return out.sort((a, b) => a.at - b.at);
}

/** The default whose literal holds `pos`, or undefined. */
export function sqlDefaultAt(defaults: readonly SqlDefault[], pos: number): SqlDefault | undefined {
  return defaults.find((d) => d.start >= 0 && pos >= d.start && pos < d.end);
}

/**
 * Apply a list of defaults in order to the map of the last one per column. A removed default deletes the entry; a
 * dropped table deletes every column of it.
 */
export function applyDefaults<T>(last: Map<string, T>, defaults: readonly SqlDefault[], tag: (d: SqlDefault) => T): void {
  for (const d of defaults) {
    if (d.key.endsWith(".*")) {
      const prefix = d.key.slice(0, -1);
      for (const k of [...last.keys()]) if (k.startsWith(prefix)) last.delete(k);
    } else if (d.start < 0) last.delete(d.key);
    else last.set(d.key, tag(d));
  }
}
