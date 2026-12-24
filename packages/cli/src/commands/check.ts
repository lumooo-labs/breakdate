// breakdate check [path]
import { scan } from "@breakdate/core";
import { ALL_OPT, flag, list, parseArgs, positionalsAtMost, str, type OptSpec } from "../args.js";
import { tipLine, tipsEnabled, UsageError } from "../config.js";
import type { Ctx } from "../context.js";
import { collectFiles, displayPrefix, sarifBaseDir } from "../files.js";
import { renderHuman } from "../report/human.js";
import { renderJson } from "../report/json.js";
import { renderMarkdown } from "../report/markdown.js";
import { buildReport, type CheckReport } from "../report/model.js";
import { renderSarif } from "../report/sarif.js";
import { parseDays } from "../util.js";
import { colorsFor, resolveTarget, rootLabel, TODAY_OPT, todayFrom } from "./shared.js";

export const CHECK_OPTS: OptSpec[] = [
  { name: "json", type: "boolean" },
  { name: "sarif", type: "boolean" },
  { name: "markdown", type: "boolean" },
  { name: "within", type: "string", example: "like --within 90d" },
  { name: "fail-within", type: "string", example: "like --fail-within 30d" },
  { name: "include-docs", type: "boolean" },
  { name: "ignore", type: "list", example: "like --ignore 'examples/**'" },
  ALL_OPT,
  TODAY_OPT,
];

/** Run a scan and build the report. Shared by `check` and tests. */
export function runCheck(ctx: Ctx, argv: string[]): { report: CheckReport; format: "text" | "json" | "sarif" | "markdown"; quiet: boolean; parsed: ReturnType<typeof parseArgs> } {
  const p = parseArgs(argv, CHECK_OPTS, "check");
  positionalsAtMost(p, 1, "check");
  const formats = (["json", "sarif", "markdown"] as const).filter((f) => flag(p, f));
  if (formats.length > 1) throw new UsageError(`Pick one output format. Got ${formats.map((f) => `--${f}`).join(" and ")}.`);
  const today = todayFrom(p, ctx);
  const withinRaw = str(p, "within");
  const failRaw = str(p, "fail-within");
  const withinDays = withinRaw !== undefined ? parseDays(withinRaw, "--within") : undefined;
  const failWithinDays = failRaw !== undefined ? parseDays(failRaw, "--fail-within") : undefined;
  const ignore = list(p, "ignore").map((s) => s.trim()).filter(Boolean);
  const includeDocs = flag(p, "include-docs");
  const target = resolveTarget(ctx, p);
  const collected = collectFiles(target, { ignore, includeDocs });
  const result = scan(
    collected.files.map((f) => ({ path: f.path, content: f.content })),
    { today, includeDocs, ignore },
  );
  const report = buildReport(result, {
    today,
    root: rootLabel(ctx, collected.rootDir),
    rootDir: collected.rootDir,
    prefix: displayPrefix(ctx.cwd, collected.rootDir),
    withinDays,
    failWithinDays,
    includeDocs,
    ignore,
    filesSkippedBeforeScan: collected.skipped,
    skippedBy: collected.skippedBy,
    notScanned: collected.notScanned,
    truncated: collected.truncated,
  });
  return { report, format: formats[0] ?? "text", quiet: flag(p, "quiet"), parsed: p };
}

export async function checkCommand(ctx: Ctx, argv: string[]): Promise<number> {
  const { report, format, quiet, parsed } = runCheck(ctx, argv);
  if (format === "json") ctx.stdout.write(renderJson(report));
  else if (format === "sarif") ctx.stdout.write(renderSarif(report, { baseDir: sarifBaseDir(report.rootDir, ctx.env) }));
  else if (format === "markdown") ctx.stdout.write(renderMarkdown(report));
  else {
    const c = colorsFor(parsed, ctx);
    ctx.stdout.write(renderHuman(report, c, { quiet, all: flag(parsed, "all") }));
    if (!quiet && tipsEnabled(ctx.env)) {
      // A bad BREAKDATE_SITE_URL must not change the exit code of a check: warn once and use the default.
      const tip = tipLine(ctx.env);
      if (tip.warning) ctx.stderr.write(`breakdate: ${tip.warning}\n`);
      ctx.stdout.write(c.dim(tip.text) + "\n");
    }
  }
  if (format !== "text" && report.fail?.failed && !quiet) {
    ctx.stderr.write(
      `breakdate: ${report.fail.lines} breaking line${report.fail.lines === 1 ? " is" : "s are"} due within ${report.fail.days} days or already past (--fail-within). Exit code 1.\n`,
    );
  }
  return report.fail?.failed ? 1 : 0;
}
