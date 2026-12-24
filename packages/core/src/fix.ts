import { events as defaultEvents } from "@breakdate/data";
import { LineIndex, Project, analyzeFile, findingKey, type Intent } from "./analyze.js";
import type { FixOptions, FixPlan, ManualStep, ScanResult, TextEdit, VirtualFile } from "./contract.js";
import { isoToDayNumber } from "./dates.js";
import { editsOverlap } from "./edits.js";
import { indexFor } from "./match.js";
import { basename, normalizePath } from "./paths.js";
import type { Need } from "./plan.js";
import { LUNA_DOCS_URL, NODE_SDK_CHANGELOG, PY_SDK_CHANGELOG, SDK_MIN, STEP } from "./rules.js";

const FIX_RULES = new Set(["model-id", "fine-tune-id", "endpoint"]);

let lineCache: { content: string; li: LineIndex } | null = null;

/** 1-based line of an offset. Line starts are worked out once per file content. */
function lineAt(content: string, offset: number): number {
  if (!lineCache || lineCache.content !== content) lineCache = { content, li: new LineIndex(content) };
  return lineCache.li.line(offset);
}

/** Accepted edits per file, sorted by start, for fast duplicate and clash checks. */
class EditSet {
  private readonly byFile = new Map<string, { list: TextEdit[]; maxLen: number }>();
  private readonly keys = new Set<string>();

  private static key(e: TextEdit): string {
    return `${e.file}\u0000${e.start}\u0000${e.end}\u0000${e.newText}`;
  }

  has(e: TextEdit): boolean {
    return this.keys.has(EditSet.key(e));
  }

  /** True when e clashes with an accepted edit. Only edits that start near e can reach it. */
  clashes(e: TextEdit): boolean {
    const f = this.byFile.get(e.file);
    if (!f) return false;
    const list = f.list;
    // every edit that starts at or before e ends; earlier ones are too short to reach e
    for (let k = this.upper(list, e.end) - 1; k >= 0; k--) {
      const x = list[k]!;
      if (x.start + f.maxLen < e.start) break;
      if (editsOverlap(x, e)) return true;
    }
    return false;
  }

  add(e: TextEdit): void {
    const k = EditSet.key(e);
    if (this.keys.has(k)) return;
    this.keys.add(k);
    let f = this.byFile.get(e.file);
    if (!f) this.byFile.set(e.file, (f = { list: [], maxLen: 0 }));
    f.maxLen = Math.max(f.maxLen, e.end - e.start);
    const list = f.list;
    if (!list.length || list[list.length - 1]!.start <= e.start) list.push(e);
    else list.splice(this.upper(list, e.start), 0, e);
  }

  /** first index whose start is greater than pos */
  private upper(list: TextEdit[], pos: number): number {
    let lo = 0;
    let hi = list.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (list[mid]!.start <= pos) lo = mid + 1;
      else hi = mid;
    }
    return lo;
  }
}

/**
 * Safe edits and manual steps for the findings in `result`.
 * Only events with the "openai-to-gpt-6-luna" rule set get edits. Everything else is a manual step.
 * Pass every project file, including dependency manifests (requirements.txt, pyproject.toml, package.json and
 * lockfiles): planFixes looks across files for imports of changed constants and for the openai SDK version.
 */
export function planFixes(files: VirtualFile[], result: ScanResult, options: FixOptions): FixPlan {
  if (!options || typeof options.today !== "string") throw new Error("planFixes: options.today (YYYY-MM-DD) is required");
  isoToDayNumber(options.today);
  const idx = indexFor(options.events ?? defaultEvents);
  const wanted = new Set<string>();
  const filesWithFindings = new Set<string>();
  for (const f of result.findings) {
    if (!FIX_RULES.has(f.ruleId)) continue;
    wanted.add(findingKey(f));
    filesWithFindings.add(f.file);
  }
  const project = new Project(files);
  const intents: Intent[] = [];
  for (const file of files) {
    if (!filesWithFindings.has(file.path)) continue;
    const fa = analyzeFile(file, normalizePath(file.path), idx, {
      today: options.today,
      override: options.replacementOverride,
      swapModelOnly: options.swapModelOnly,
      project,
    });
    if (!fa) continue;
    for (const it of fa.intents) if (wanted.has(it.key)) intents.push(it);
  }
  const byPath = new Map(files.map((f) => [f.path, f]));
  // Accept intents in order; drop any whose edits clash with edits already accepted.
  const edits: TextEdit[] = [];
  const accepted = new EditSet();
  const manual: ManualStep[] = [];
  const needs = new Map<Need, Set<string>>();
  for (const it of intents) {
    const fresh = it.edits.filter((e) => !accepted.has(e));
    const clashing = fresh.find((e) => accepted.clashes(e) || fresh.some((y) => y !== e && editsOverlap(y, e)));
    if (clashing) {
      const content = byPath.get(it.file)?.content ?? "";
      manual.push({
        file: it.file,
        line: lineAt(content, clashing.start),
        message: "Not changed: two fixes touch the same code here. Make this change by hand.",
        docsUrl: LUNA_DOCS_URL,
        ruleId: STEP.blocked,
      });
      continue;
    }
    for (const e of fresh) {
      if (accepted.has(e)) continue;
      accepted.add(e);
      edits.push(e);
    }
    manual.push(...it.manual);
    if (fresh.length || it.edits.length) {
      for (const n of it.needs ?? []) {
        let set = needs.get(n);
        if (!set) needs.set(n, (set = new Set()));
        set.add(it.file);
      }
    }
  }
  manual.push(...sdkVersionSteps(files, needs, edits));
  const seen = new Set<string>();
  const uniqueManual = manual.filter((m) => {
    const k = `${m.file}\u0000${m.line}\u0000${m.ruleId}\u0000${m.message}`;
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
  edits.sort((a, b) => (a.file === b.file ? a.start - b.start || a.end - b.end : a.file < b.file ? -1 : 1));
  uniqueManual.sort((a, b) => (a.file === b.file ? a.line - b.line : a.file < b.file ? -1 : 1));
  return { edits, manual: uniqueManual };
}

// ---------------------------------------------------------------- openai SDK version

function cmpVer(a: string, b: string): number {
  const x = a.split(".").map((n) => parseInt(n, 10) || 0);
  const y = b.split(".").map((n) => parseInt(n, 10) || 0);
  for (let i = 0; i < Math.max(x.length, y.length); i++) {
    const d = (x[i] ?? 0) - (y[i] ?? 0);
    if (d) return d < 0 ? -1 : 1;
  }
  return 0;
}

interface Pin {
  exact?: string;
  lower?: string;
  upper?: string;
  where: string;
  line: number;
  /** the workspace folder the pin is for, when a lockfile lists one version per workspace; else the folder of `where` */
  dir?: string;
}

function bump(v: string, part: 0 | 1): string {
  const p = v.split(".").map((n) => parseInt(n, 10) || 0);
  return part === 0 ? `${(p[0] ?? 0) + 1}.0.0` : `${p[0] ?? 0}.${(p[1] ?? 0) + 1}.0`;
}

/** Parse version specifiers like "==1.55.0", ">=1.40,<2", "^4.52.0", "~1.2.3", "~=1.40", "4.52.0". */
function parseSpec(spec: string): Omit<Pin, "where" | "line"> | null {
  const out: Omit<Pin, "where" | "line"> = {};
  for (const part of spec.split(",")) {
    const m = /^\s*(===|==|>=|<=|~=|!=|\^|~|<|>|=)?\s*v?(\d+(?:\.\d+)*)/.exec(part);
    if (!m) continue;
    const op = m[1] ?? "==";
    const v = m[2]!;
    if (op === "==" || op === "===" || op === "=") out.exact = v;
    else if (op === ">=" || op === ">") out.lower = v;
    else if (op === "<" || op === "<=") out.upper = op === "<=" ? bump(v, 1) : v;
    else if (op === "^") {
      out.lower = v;
      out.upper = v.startsWith("0.") ? bump(v, 1) : bump(v, 0);
    } else if (op === "~") {
      out.lower = v;
      out.upper = bump(v, 1);
    } else if (op === "~=") {
      out.lower = v;
      out.upper = v.split(".").length <= 2 ? bump(v, 0) : bump(v, 1);
    }
  }
  return out.exact || out.lower || out.upper ? out : null;
}

/** Folder of a path, "" for the root. */
function dirOf(path: string): string {
  const p = normalizePath(path);
  const i = p.lastIndexOf("/");
  return i < 0 ? "" : p.slice(0, i);
}

/**
 * The pin that governs `file`: the one in the nearest folder at or above the file (a lockfile before a manifest in the
 * same folder). A pin in a sibling workspace never governs it. Null when no folder above the file pins openai.
 */
function governingPin(pins: { lock: Pin[]; range: Pin[] }, file: string): Pin | null {
  const dir = dirOf(file);
  let best: Pin | null = null;
  let bestDepth = -1;
  let bestLock = false;
  for (const [list, isLock] of [
    [pins.lock, true],
    [pins.range, false],
  ] as const) {
    for (const p of list) {
      const d = p.dir ?? dirOf(p.where);
      if (d !== "" && dir !== d && !dir.startsWith(`${d}/`)) continue;
      const depth = d === "" ? 0 : d.split("/").length;
      if (depth > bestDepth || (depth === bestDepth && isLock && !bestLock)) {
        best = p;
        bestDepth = depth;
        bestLock = isLock;
      }
    }
  }
  return best;
}

/** A workspace folder from a lockfile, relative to the project root. "." is the lockfile's own folder. */
function joinDir(base: string, dir: string): string {
  const d = dir.replace(/^\.\/?/, "").replace(/\/+$/, "");
  return base && d ? `${base}/${d}` : base || d;
}

/** The openai version each workspace of a pnpm lockfile resolves to, from its importers section, with its offset. */
function pnpmImporters(c: string): Array<{ dir: string; version: string; at: number }> {
  const start = /^importers:[ \t]*\r?$/m.exec(c);
  if (!start) return [];
  const out: Array<{ dir: string; version: string; at: number }> = [];
  let dir: string | undefined;
  let inOpenai = false;
  for (let k = c.indexOf("\n", start.index) + 1; k > 0 && k < c.length; ) {
    const nl = c.indexOf("\n", k);
    const line = c.slice(k, nl < 0 ? c.length : nl).replace(/\r$/, "");
    if (/^\S/.test(line)) break;
    const head = /^ {2}(\S.*?):[ \t]*$/.exec(line);
    if (head) {
      dir = head[1]!.replace(/^(["'])(.*)\1$/, "$2");
      inOpenai = false;
    } else if (/^ {6}\S/.test(line)) inOpenai = /^ {6}["']?openai["']?:[ \t]*$/.test(line);
    else if (inOpenai && dir !== undefined) {
      const v = /^ {8}version:[ \t]*["']?(\d[\d.]*)/.exec(line);
      if (v) out.push({ dir, version: v[1]!.replace(/\.$/, ""), at: k });
    }
    if (nl < 0) break;
    k = nl + 1;
  }
  return out;
}

function findPins(files: VirtualFile[], py: boolean): { lock: Pin[]; range: Pin[] } {
  const lock: Pin[] = [];
  const range: Pin[] = [];
  for (const f of files) {
    if (typeof f.content !== "string") continue;
    const b = basename(normalizePath(f.path));
    const c = f.content;
    const at = (k: number) => lineAt(c, k);
    if (py) {
      if (b === "poetry.lock" || b === "uv.lock" || b === "pdm.lock") {
        const m = /name\s*=\s*"openai"\s*\r?\nversion\s*=\s*"([\d.]+)"/.exec(c);
        if (m) lock.push({ exact: m[1]!, where: f.path, line: at(m.index) });
      } else if (b === "Pipfile.lock") {
        const m = /"openai"\s*:\s*\{[^}]*?"version"\s*:\s*"==([\d.]+)"/.exec(c);
        if (m) lock.push({ exact: m[1]!, where: f.path, line: at(m.index) });
      } else if (/^(?:requirements.*|constraints.*)\.(?:txt|in)$/.test(b) || b === "setup.py" || b === "setup.cfg" || b === "pyproject.toml" || b === "Pipfile") {
        const re = /(?:^|["'\s,[])openai(?:\[[^\]]*\])?\s*(?:=\s*["']|=\s*\{[^}]*?version\s*=\s*["'])?\s*((?:===|==|>=|<=|~=|!=|\^|~|<|>)?\s*v?\d+(?:\.\d+)*(?:\s*,\s*(?:===|==|>=|<=|~=|!=|<|>)\s*\d+(?:\.\d+)*)*)/gm;
        let m: RegExpExecArray | null;
        while ((m = re.exec(c))) {
          const spec = parseSpec(m[1]!);
          if (spec) {
            (spec.exact ? lock : range).push({ ...spec, where: f.path, line: at(m.index + (m[0].length - m[0].trimStart().length)) });
            break;
          }
        }
      }
    } else {
      if (b === "package-lock.json" || b === "npm-shrinkwrap.json") {
        const m = /"node_modules\/openai"\s*:\s*\{\s*"version"\s*:\s*"([\d.]+)"/.exec(c) ?? /"openai"\s*:\s*\{\s*"version"\s*:\s*"([\d.]+)"/.exec(c);
        if (m) lock.push({ exact: m[1]!, where: f.path, line: at(m.index) });
        // "apps/web/node_modules/openai": a workspace that installs its own version. A copy inside another package
        // ("node_modules/x/node_modules/openai") is that package's, not this project's.
        const nested = /"((?!node_modules\/)[^"\n]+?)\/node_modules\/openai"\s*:\s*\{\s*"version"\s*:\s*"([\d.]+)"/g;
        let w: RegExpExecArray | null;
        while ((w = nested.exec(c))) {
          if (!w[1]!.includes("node_modules")) lock.push({ exact: w[2]!, where: f.path, line: at(w.index), dir: joinDir(dirOf(f.path), w[1]!) });
        }
      } else if (b === "yarn.lock") {
        const m = /^"?openai@[^\n]*:\s*\r?\n\s+version:?\s+"?([\d.]+)"?/m.exec(c);
        if (m) lock.push({ exact: m[1]!, where: f.path, line: at(m.index) });
      } else if (b === "pnpm-lock.yaml") {
        // The importers section gives the version each workspace resolves to. The packages section only lists every
        // version some workspace uses, so it counts only when no workspace names openai.
        const own = pnpmImporters(c).map((w) => ({ exact: w.version, where: f.path, line: at(w.at), dir: joinDir(dirOf(f.path), w.dir) }));
        lock.push(...own);
        const m = own.length ? null : (/(?:^|\s)\/?openai@([\d.]+)[(:]/m.exec(c) ?? /\bopenai:\s*\r?\n\s+specifier:[^\n]*\r?\n\s+version:\s*([\d.]+)/.exec(c));
        if (m) lock.push({ exact: m[1]!, where: f.path, line: at(m.index) });
      } else if (b === "package.json") {
        const m = /"openai"\s*:\s*"([^"]+)"/.exec(c);
        if (m) {
          const spec = parseSpec(m[1]!);
          if (spec) range.push({ ...spec, where: f.path, line: at(m.index) });
        }
      }
    }
  }
  return { lock, range };
}

const NEED_INFO: Record<Need, { py: boolean; min: string; what: string }> = {
  "py-effort": { py: true, min: SDK_MIN.pyEffort, what: "reasoning_effort" },
  "py-cache": { py: true, min: SDK_MIN.pyCache, what: "prompt_cache_options" },
  "node-none": { py: false, min: SDK_MIN.nodeNone, what: 'reasoning effort "none"' },
  "node-cache": { py: false, min: SDK_MIN.nodeCache, what: "prompt_cache_options" },
};

/**
 * One step per language and governing pin when the edits need a newer openai SDK than the pin allows, or the version
 * is unknown. Each edited file is checked against the pin in the nearest folder above it, so a monorepo workspace is
 * never warned about another workspace's lockfile.
 */
function sdkVersionSteps(files: VirtualFile[], needs: Map<Need, Set<string>>, edits: TextEdit[]): ManualStep[] {
  const out: ManualStep[] = [];
  for (const py of [true, false]) {
    const mine = [...needs.entries()].filter(([n]) => NEED_INFO[n].py === py);
    if (!mine.length) continue;
    const pins = findPins(files, py);
    // edited files that need each feature, grouped by the pin that governs them
    const groups = new Map<Pin | null, { needs: Set<Need>; first: string }>();
    for (const [n, fileSet] of mine) {
      for (const f of fileSet) {
        const pin = governingPin(pins, f);
        let g = groups.get(pin);
        if (!g) groups.set(pin, (g = { needs: new Set(), first: f }));
        g.needs.add(n);
      }
    }
    for (const [pin, g] of groups) out.push(...sdkStep(files, py, pin, [...g.needs], g.first, edits));
  }
  return out;
}

function sdkStep(files: VirtualFile[], py: boolean, pin: Pin | null, mine: Need[], file: string, edits: TextEdit[]): ManualStep[] {
  const out: ManualStep[] = [];
  {
    const min = mine.map((n) => NEED_INFO[n].min).reduce((a, b) => (cmpVer(a, b) >= 0 ? a : b));
    const whats = [...new Set(mine.map((n) => NEED_INFO[n].what))];
    const what = whats.join(" and ");
    const needs1 = whats.length > 1 ? "need" : "needs";
    const pkg = py ? "openai Python package" : "openai npm package";
    const docsUrl = py ? PY_SDK_CHANGELOG : NODE_SDK_CHANGELOG;
    const tail = py ? " Older versions raise a TypeError for the new argument." : " With older versions, TypeScript rejects the new field.";
    if (pin) {
      const known = pin.exact ?? undefined;
      if (known && cmpVer(known, min) >= 0) return out;
      if (!known && pin.lower && cmpVer(pin.lower, min) >= 0) return out;
      const old = (known && cmpVer(known, min) < 0) || (pin.upper && cmpVer(pin.upper, min) <= 0);
      if (old) {
        out.push({
          file: pin.where,
          line: pin.line,
          message: `This project pins the ${pkg} below ${min}. The fix uses ${what}, which ${needs1} ${min} or later. Upgrade it before you ship.${tail}`,
          docsUrl,
          ruleId: STEP.sdkVersion,
        });
        return out;
      }
      out.push({
        file: pin.where,
        line: pin.line,
        message: `The fix uses ${what}, which ${needs1} the ${pkg} ${min} or later. Your requirement allows older versions, so check the version you install.${tail}`,
        docsUrl,
        ruleId: STEP.sdkVersion,
      });
      return out;
    }
    const first = edits.find((e) => e.file === file);
    const content = files.find((f) => f.path === file)?.content ?? "";
    out.push({
      file,
      line: first ? lineAt(content, first.start) : 1,
      message: `The changes in this project use ${what}, which ${needs1} the ${pkg} ${min} or later. Breakdate found no pinned version, so check the version you install before you ship.${tail}`,
      docsUrl,
      ruleId: STEP.sdkVersion,
    });
  }
  return out;
}
