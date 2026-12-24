// Action inputs. Parsing is pure so it can be tested without a runner.

export interface ActionInputs {
  /** Folder to scan, relative to the workspace. */
  path: string;
  /** Fail the step when a line breaks within this many days. Undefined: never fail. */
  failWithin?: number;
  /** Only report break dates within this many days. Undefined: report every date. */
  within?: number;
  includeDocs: boolean;
  /** Where to write a SARIF file. Undefined: no SARIF. */
  sarif?: string;
  summary: boolean;
  /** Paths to skip, relative to `path`. Same patterns as the CLI's --ignore. */
  ignore: string[];
  /** Add one line about Breakdate's email alerts at the end of the job summary. */
  tips: boolean;
}

const DAYS = /^(\d{1,5})\s*(d|day|days|w|week|weeks)?$/;

/** "30d" -> 30, "4w" -> 28, "30" -> 30, "" -> undefined. Throws on anything else. */
export function parseDays(raw: string, name: string): number | undefined {
  const s = raw.trim().toLowerCase();
  if (s === "") return undefined;
  const m = DAYS.exec(s);
  if (!m) throw new Error(`Input "${name}" must look like 30d, 4w or 30. Got "${raw.trim()}".`);
  const n = Number(m[1]);
  return m[2]?.startsWith("w") ? n * 7 : n;
}

/** true/false, yes/no, on/off, 1/0 (any case). Empty gives the default. Throws on anything else. */
export function parseBool(raw: string, name: string, fallback: boolean): boolean {
  const s = raw.trim().toLowerCase();
  if (s === "") return fallback;
  if (s === "true" || s === "yes" || s === "on" || s === "1") return true;
  if (s === "false" || s === "no" || s === "off" || s === "0") return false;
  throw new Error(`Input "${name}" must be true or false. Got "${raw.trim()}".`);
}

/**
 * Ignore patterns: one per line or separated by commas. Blank lines and lines starting with # are skipped.
 * Negation ("!pattern") is refused, because nothing could be un-ignored.
 */
export function parseIgnore(raw: string): string[] {
  const out: string[] = [];
  for (const line of raw.split(/\r?\n/)) {
    const t = line.trim();
    if (t === "" || t.startsWith("#")) continue;
    for (const part of t.split(",")) {
      const p = part.trim();
      if (p === "") continue;
      if (p.startsWith("!")) throw new Error(`Input "ignore" does not support patterns that start with "!". Got "${p}".`);
      if (!out.includes(p)) out.push(p);
    }
  }
  return out;
}

/** Read every input through `get` (core.getInput on a runner). */
export function readInputs(get: (name: string) => string): ActionInputs {
  const inputs: ActionInputs = {
    path: get("path").trim() || ".",
    includeDocs: parseBool(get("include-docs"), "include-docs", false),
    summary: parseBool(get("summary"), "summary", true),
    ignore: parseIgnore(get("ignore")),
    tips: parseBool(get("tips"), "tips", true),
  };
  const failWithin = parseDays(get("fail-within"), "fail-within");
  if (failWithin !== undefined) inputs.failWithin = failWithin;
  const within = parseDays(get("within"), "within");
  if (within !== undefined) inputs.within = within;
  const sarif = get("sarif").trim();
  if (sarif) inputs.sarif = sarif;
  return inputs;
}

const ISO = /^\d{4}-\d{2}-\d{2}$/;

/**
 * Today's date in UTC from the runner clock. BREAKDATE_TODAY (YYYY-MM-DD) overrides it, so tests
 * and dry runs get the same answer every day.
 */
export function todayUtc(env: Record<string, string | undefined>, now: Date = new Date()): string {
  const forced = env.BREAKDATE_TODAY?.trim();
  if (forced) {
    if (!ISO.test(forced)) throw new Error(`BREAKDATE_TODAY must be a date like 2026-12-22. Got "${forced}".`);
    return forced;
  }
  return now.toISOString().slice(0, 10);
}

export const DEFAULT_SITE_URL = "https://breakdate.dev";

/**
 * The public site from BREAKDATE_SITE_URL, or the default. Only http(s) URLs without a user name are used,
 * with no query, fragment or trailing slash. A bad value gives the default and a note for the log.
 */
export function siteUrl(env: Record<string, string | undefined>): { url: string; note?: string } {
  const raw = env.BREAKDATE_SITE_URL?.trim();
  if (!raw) return { url: DEFAULT_SITE_URL };
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    return { url: DEFAULT_SITE_URL, note: `BREAKDATE_SITE_URL is not a full URL, so ${DEFAULT_SITE_URL} is used.` };
  }
  if ((u.protocol !== "https:" && u.protocol !== "http:") || u.username || u.password) {
    return { url: DEFAULT_SITE_URL, note: `BREAKDATE_SITE_URL must be an http or https URL without a user name, so ${DEFAULT_SITE_URL} is used.` };
  }
  u.search = "";
  u.hash = "";
  return { url: u.toString().replace(/\/+$/, "") };
}

/** False when BREAKDATE_NO_TIPS is set to anything other than "", "0" or "false" (same rule as the CLI). */
export function tipsAllowedByEnv(env: Record<string, string | undefined>): boolean {
  const v = env.BREAKDATE_NO_TIPS;
  return v === undefined || v === "" || v === "0" || v.toLowerCase() === "false";
}
