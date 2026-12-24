// breakdate fix [path]
import { applyEdits, classifyPath, planFixes, scan, unifiedDiff, type Finding, type FixPlan, type ManualStep, type TextEdit } from "@breakdate/core";
import { DATA_AS_OF } from "@breakdate/data";
import { ALL_OPT, flag, list, parseArgs, positionalsAtMost, str, type OptSpec } from "../args.js";
import type { Colors } from "../color.js";
import { UsageError } from "../config.js";
import type { Ctx } from "../context.js";
import { collectFiles, displayPrefix, type LoadedFile } from "../files.js";
import { byContextThenPlace, countLines } from "../report/lines.js";
import { formatDate, plural } from "../util.js";
import { VERSION } from "../version.js";
import { changedOnDisk, encodeFile, writeFileSafely } from "../write.js";
import { colorsFor, resolveTarget, rootLabel, TODAY_OPT, todayFrom } from "./shared.js";

export const FIX_OPTS: OptSpec[] = [
  { name: "write", type: "boolean" },
  { name: "swap-model-only", type: "boolean" },
  { name: "replacement", type: "string", example: "like --replacement gpt-6-luna" },
  { name: "json", type: "boolean" },
  { name: "include-docs", type: "boolean" },
  { name: "ignore", type: "list", example: "like --ignore 'examples/**'" },
  ALL_OPT,
  TODAY_OPT,
];

export const FIX_SCHEMA_VERSION = 1;

/** Manual step groups listed by default, and places listed per group. --all lists every step. */
export const SHOW_STEP_GROUPS = 10;
export const SHOW_STEP_PLACES = 5;

function lineOf(content: string, offset: number): number {
  let n = 1;
  for (let i = content.indexOf("\n"); i >= 0 && i < offset; i = content.indexOf("\n", i + 1)) n++;
  return n;
}

function colorDiff(diff: string, c: Colors): string {
  return diff
    .split("\n")
    .map((l) => {
      if (l.startsWith("+++") || l.startsWith("---")) return c.bold(l);
      if (l.startsWith("@@")) return c.cyan(l);
      if (l.startsWith("+")) return c.green(l);
      if (l.startsWith("-")) return c.red(l);
      return l;
    })
    .join("\n");
}

export interface FixRun {
  today: string;
  rootDir: string;
  prefix: string;
  plan: FixPlan;
  byPath: Map<string, LoadedFile>;
  changed: { file: LoadedFile; content: string }[];
  diff: string;
  /** Breaking findings left after the edits, checked in memory. */
  leftBreaking: number;
  /** Distinct lines with a breaking finding left after the edits. */
  leftBreakingLines: number;
  /** Findings of the scan before the edits, to order manual steps by date. */
  findings: Finding[];
  /** Files not read (too large, unreadable, not UTF-8), paths for display. The fixer never writes these. */
  notRead: { file: string; reason: string }[];
}

export interface WriteOutcome {
  written: string[];
  refused: { file: string; reason: string }[];
  error?: string;
}

/** Plan the fix without touching the disk. */
export function planFixRun(
  ctx: Ctx,
  o: { target: string; today: string; ignore: string[]; includeDocs: boolean; replacement?: string; swapModelOnly: boolean },
): FixRun {
  // strictUtf8: a file that is not valid UTF-8 is never rewritten, so the fixer does not read it at all.
  const collected = collectFiles(o.target, { ignore: o.ignore, includeDocs: o.includeDocs, lockfiles: true, strictUtf8: true });
  const prefix = displayPrefix(ctx.cwd, collected.rootDir);
  const vfiles = collected.files.map((f) => ({ path: f.path, content: f.content }));
  const result = scan(vfiles, { today: o.today, includeDocs: o.includeDocs, ignore: o.ignore });
  const plan = planFixes(vfiles, result, {
    today: o.today,
    ...(o.replacement ? { replacementOverride: o.replacement } : {}),
    ...(o.swapModelOnly ? { swapModelOnly: true } : {}),
  });
  const after = applyEdits(vfiles, plan.edits);
  const byPath = new Map<string, LoadedFile>(collected.files.map((f) => [f.path, f]));
  const changed: { file: LoadedFile; content: string }[] = [];
  after.forEach((a, i) => {
    if (a.content !== vfiles[i]!.content) changed.push({ file: byPath.get(a.path)!, content: a.content });
  });
  const diff = unifiedDiff(
    changed.map((c) => ({ path: prefix + c.file.path, content: c.file.content })),
    changed.map((c) => ({ path: prefix + c.file.path, content: c.content })),
  );
  const again = scan(after, { today: o.today, includeDocs: o.includeDocs, ignore: o.ignore });
  const left = again.findings.filter((f) => f.severity === "breaks");
  const notRead = collected.notScanned.map((x) => ({ file: prefix + x.path, reason: x.reason }));
  return {
    today: o.today,
    rootDir: collected.rootDir,
    prefix,
    plan,
    byPath,
    changed,
    diff,
    leftBreaking: left.length,
    leftBreakingLines: countLines(left),
    findings: result.findings,
    notRead,
  };
}

/**
 * Write the changed files. If any file changed on disk since it was read, nothing is written.
 * Each file is checked again right before its own write.
 */
export function writeFixRun(run: FixRun): WriteOutcome {
  const out: WriteOutcome = { written: [], refused: [] };
  if (run.changed.length === 0) return out;
  out.refused = run.changed
    .map((c) => ({ file: run.prefix + c.file.path, reason: changedOnDisk(c.file) }))
    .filter((x): x is { file: string; reason: string } => x.reason !== null);
  if (out.refused.length) return out;
  for (const c of run.changed) {
    const reason = changedOnDisk(c.file);
    if (reason) {
      out.refused.push({ file: run.prefix + c.file.path, reason });
      break;
    }
    try {
      writeFileSafely(c.file, encodeFile(c.file, c.content));
      out.written.push(run.prefix + c.file.path);
    } catch (err) {
      out.error = `Could not write ${run.prefix + c.file.path}: ${(err as Error).message}`;
      break;
    }
  }
  return out;
}

/**
 * The one-line summary. "N breaking lines left after these edits" only when there are edits; with none, it says
 * plainly how many lines still break.
 */
export function fixSummary(
  o: { edits: number; changed: number; manual: number; left: number; write: boolean; written: number; refused: { file: string; reason: string }[]; writeError?: string | undefined },
  c: Colors,
): string {
  const edits = `${plural(o.edits, "edit")} in ${plural(o.changed, "file")}`;
  const steps = plural(o.manual, "manual step");
  const stillBreak = o.left ? ` ${plural(o.left, "line")} still ${o.left === 1 ? "breaks" : "break"}.` : "";
  const leftAfter = o.left ? ` ${plural(o.left, "breaking line")} left after these edits.` : "";
  if (o.edits === 0 && o.manual === 0) {
    return o.left ? `Nothing Breakdate can fix here.${stillBreak} Run npx breakdate check to see them.` : c.green("Nothing to fix. No breaking lines found.");
  }
  if (o.write && o.refused.length) {
    return c.red(`Wrote ${plural(o.written, "file")}. Stopped: ${o.refused.map((r) => `${r.file} (${r.reason})`).join(", ")}. Run breakdate fix again.`);
  }
  if (o.write && o.writeError) return c.red(`Wrote ${plural(o.written, "file")}. ${o.writeError}`);
  if (o.changed === 0) return `Nothing to change automatically.${stillBreak} ${steps}.`;
  if (!o.write) return `${edits}. ${steps}.${leftAfter} Dry run: no files changed. Add --write to apply.`;
  return c.green(`Wrote ${plural(o.written, "file")} (${edits}).`) + ` ${steps}.${leftAfter} Run npx breakdate check to confirm.`;
}

interface StepGroup {
  message: string;
  docsUrl?: string;
  steps: ManualStep[];
}

/**
 * Manual steps with the same message and docs link, as one group. Groups are ordered by the soonest date still
 * to come on their lines, then dates already past (newest first), then code before config before tests.
 */
export function groupSteps(manual: readonly ManualStep[], findings: readonly Finding[]): StepGroup[] {
  const when = new Map<string, number>();
  for (const f of findings) {
    // Upcoming dates sort by days left; past dates after them, newest first.
    const rank = f.daysLeft >= 0 ? f.daysLeft : 1_000_000 - f.daysLeft;
    const k = `${f.file}:${f.line}`;
    const prev = when.get(k);
    if (prev === undefined || rank < prev) when.set(k, rank);
  }
  const rankOf = (m: ManualStep) => when.get(`${m.file}:${m.line}`) ?? 2_000_000_000;
  const place = (m: ManualStep) => ({ file: m.file, line: m.line, context: classifyPath(m.file) });
  const byKey = new Map<string, StepGroup>();
  for (const m of manual) {
    const k = `${m.message}\u0000${m.docsUrl ?? ""}`;
    let g = byKey.get(k);
    if (!g) {
      g = { message: m.message, steps: [] };
      if (m.docsUrl) g.docsUrl = m.docsUrl;
      byKey.set(k, g);
    }
    g.steps.push(m);
  }
  const groups = [...byKey.values()];
  for (const g of groups) g.steps.sort((a, b) => byContextThenPlace(place(a), place(b)));
  const best = new Map(groups.map((g) => [g, Math.min(...g.steps.map(rankOf))]));
  return groups.sort((a, b) => best.get(a)! - best.get(b)! || byContextThenPlace(place(a.steps[0]!), place(b.steps[0]!)));
}

export async function fixCommand(ctx: Ctx, argv: string[]): Promise<number> {
  const p = parseArgs(argv, FIX_OPTS, "fix");
  positionalsAtMost(p, 1, "fix");
  const today = todayFrom(p, ctx);
  const write = flag(p, "write");
  const json = flag(p, "json");
  const quiet = flag(p, "quiet");
  const replacement = str(p, "replacement")?.trim();
  if (replacement !== undefined && !/^[A-Za-z0-9][A-Za-z0-9._:-]*$/.test(replacement)) {
    throw new UsageError(`--replacement needs a model ID like gpt-6-luna. Got "${replacement}".`);
  }
  const swapModelOnly = flag(p, "swap-model-only");
  const ignore = list(p, "ignore").map((s) => s.trim()).filter(Boolean);
  const includeDocs = flag(p, "include-docs");
  const target = resolveTarget(ctx, p);
  const run = planFixRun(ctx, { target, today, ignore, includeDocs, ...(replacement ? { replacement } : {}), swapModelOnly });
  const { plan, byPath, changed, diff, leftBreaking, prefix, notRead } = run;
  const outcome: WriteOutcome = write ? writeFixRun(run) : { written: [], refused: [] };
  const { written, refused } = outcome;
  const writeError = outcome.error;
  const editCount = (file: string) => plan.edits.filter((e) => e.file === file).length;
  const manual = [...plan.manual].sort((a, b) => (a.file === b.file ? a.line - b.line : a.file < b.file ? -1 : 1));

  if (json) {
    const contentOf = (file: string) => byPath.get(file)?.content ?? "";
    ctx.stdout.write(
      JSON.stringify(
        {
          schemaVersion: FIX_SCHEMA_VERSION,
          tool: { name: "breakdate", version: VERSION, dataAsOf: DATA_AS_OF },
          today,
          root: rootLabel(ctx, run.rootDir),
          mode: write ? "write" : "dry-run",
          options: { replacement: replacement ?? null, swapModelOnly },
          summary: {
            edits: plan.edits.length,
            filesChanged: changed.length,
            manual: manual.length,
            written: written.length,
            breakingLeftAfterFix: leftBreaking,
          },
          files: changed.map((c) => ({
            file: prefix + c.file.path,
            edits: editCount(c.file.path),
            written: written.includes(prefix + c.file.path),
          })),
          edits: plan.edits.map((e: TextEdit) => ({
            file: prefix + e.file,
            line: lineOf(contentOf(e.file), e.start),
            start: e.start,
            end: e.end,
            newText: e.newText,
            ruleId: e.ruleId,
          })),
          manual: manual.map((m: ManualStep) => ({
            file: prefix + m.file,
            line: m.line,
            message: m.message,
            docsUrl: m.docsUrl ?? null,
            ruleId: m.ruleId,
          })),
          refused,
          notRead,
          error: writeError ?? null,
          diff,
        },
        null,
        2,
      ) + "\n",
    );
  } else {
    const c = colorsFor(p, ctx);
    const all = flag(p, "all");
    const header = c.dim(`Breakdate ${VERSION}. Data as of ${formatDate(DATA_AS_OF)}. Today is ${formatDate(today)}.`);
    const summaryLine = fixSummary({ edits: plan.edits.length, changed: changed.length, manual: manual.length, left: run.leftBreakingLines, write, written: written.length, refused, writeError }, c);
    const notReadLine = (): string | undefined => {
      if (!notRead.length) return undefined;
      const why: Record<string, string> = { "too-large": "over 1 MB of text", "not-utf8": "not UTF-8", unreadable: "could not be read" };
      const named = notRead.slice(0, 10).map((x) => `${x.file} (${why[x.reason] ?? x.reason})`);
      const more = notRead.length > 10 ? `, and ${notRead.length - 10} more` : "";
      return c.yellow(`Not read, so not fixed. Check these by hand: ${named.join(", ")}${more}.`);
    };
    const out: string[] = [];
    if (quiet) {
      out.push(summaryLine);
    } else if (all) {
      // Every manual step on its own line, with the summary at the end.
      out.push(header, "");
      if (diff) out.push(colorDiff(diff.replace(/\n$/, ""), c), "");
      if (manual.length) {
        out.push(c.bold(`Manual steps (${manual.length})`));
        for (const m of manual) {
          out.push(`  ${c.cyan(`${prefix}${m.file}:${m.line}`)}  ${m.message}`);
          if (m.docsUrl) out.push(`    ${c.dim(`Docs: ${m.docsUrl}`)}`);
        }
        out.push("");
      }
      const nr = notReadLine();
      if (nr) out.push(nr, "");
      out.push(summaryLine);
    } else {
      // The summary first, then the diff, then manual steps grouped by message, soonest date first.
      out.push(summaryLine, "");
      if (diff) out.push(colorDiff(diff.replace(/\n$/, ""), c), "");
      const groups = groupSteps(manual, run.findings);
      let hiddenSteps = 0;
      let cut = false;
      if (groups.length) {
        out.push(c.bold(`Manual steps (${manual.length})`));
        for (const g of groups.slice(0, SHOW_STEP_GROUPS)) {
          const places = g.steps.map((m) => c.cyan(`${prefix}${m.file}:${m.line}`));
          if (places.length === 1) {
            out.push(`  ${places[0]}  ${g.message}`);
          } else {
            const shown = places.slice(0, SHOW_STEP_PLACES);
            const more = places.length - shown.length;
            if (more) cut = true;
            out.push(`  ${g.message}`, `    ${shown.join(", ")}${more ? `, and ${more.toLocaleString("en-US")} more` : ""}`);
          }
          if (g.docsUrl) out.push(`    ${c.dim(`Docs: ${g.docsUrl}`)}`);
        }
        const rest = groups.slice(SHOW_STEP_GROUPS);
        hiddenSteps = rest.reduce((n, g) => n + g.steps.length, 0);
        if (rest.length) out.push(c.dim(`Not shown: ${plural(hiddenSteps, "more manual step")} in ${plural(rest.length, "group")}.`));
        out.push("");
      }
      const nr = notReadLine();
      if (nr) out.push(nr, "");
      if (cut || hiddenSteps) out.push("Run with --all to see every manual step.");
      out.push(header);
    }
    ctx.stdout.write(out.join("\n") + "\n");
  }
  if (refused.length || writeError) {
    if (json) ctx.stderr.write(`breakdate: ${writeError ?? `refused to write ${refused.map((r) => r.file).join(", ")}: changed on disk`}\n`);
    return 2;
  }
  return 0;
}
