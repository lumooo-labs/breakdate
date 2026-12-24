// The action: collect files, scan, then write annotations, a job summary, SARIF and outputs.
import { existsSync, lstatSync, mkdirSync, realpathSync, statSync, writeFileSync } from "node:fs";
import { dirname, isAbsolute, relative, resolve, sep } from "node:path";
import * as core from "@actions/core";
import { scan } from "@breakdate/core";
import { DATA_AS_OF } from "@breakdate/data";
import pkg from "../package.json" with { type: "json" };
import { collectFiles, gitTopLevel } from "./collect.js";
import { readInputs, siteUrl, tipsAllowedByEnv, todayUtc } from "./inputs.js";
import {
  alertsTip,
  computeOutputs,
  failureFor,
  joinPath,
  leftOutText,
  logLines,
  planAnnotations,
  renderSummary,
  selectReported,
} from "./report.js";
import { buildSarif } from "./sarif.js";

export const VERSION: string = pkg.version;

/** True when `target` is `base` or inside it. Both must be absolute. */
export function isInside(base: string, target: string): boolean {
  const rel = relative(base, target);
  return rel === "" || (!rel.startsWith(`..${sep}`) && rel !== ".." && !isAbsolute(rel));
}

/** Path from the workspace to the scanned folder, POSIX style. "" when it is the workspace or outside it. */
export function prefixFor(workspace: string, root: string): string {
  const rel = relative(workspace, root);
  if (rel === "" || !isInside(workspace, root)) return "";
  return rel.split(sep).join("/");
}

/** Real path of `p`, or of its nearest folder that exists (for a file not written yet). */
function realOrNearest(p: string): string {
  let cur = p;
  for (;;) {
    if (existsSync(cur)) return realpathSync(cur);
    const up = dirname(cur);
    if (up === cur) return cur;
    cur = up;
  }
}

/**
 * Check that the path and sarif inputs stay inside the checkout. Annotations and SARIF paths are relative to
 * the workspace, so a folder outside it would point them at the wrong files, and a SARIF path outside it
 * would write outside the checkout. Symlinks are resolved first. Returns an error message, or null.
 */
export function checkPaths(workspace: string, root: string, pathInput: string, sarifTarget?: string, sarifInput?: string): string | null {
  const realWs = realOrNearest(workspace);
  if (!isInside(workspace, root) || !isInside(realWs, realOrNearest(root))) {
    return `The path input "${pathInput}" points outside the checkout (${workspace}). Use a folder inside the repository, like "." or "services/api".`;
  }
  if (sarifTarget !== undefined) {
    let isLink = false;
    try {
      isLink = lstatSync(sarifTarget).isSymbolicLink();
    } catch {
      isLink = false;
    }
    if (!isInside(workspace, sarifTarget) || isLink || !isInside(realWs, realOrNearest(sarifTarget))) {
      return `The sarif input "${sarifInput}" points outside the checkout (${workspace}). Use a path inside the repository, like "breakdate.sarif".`;
    }
  }
  return null;
}

/**
 * Folder that SARIF URIs are relative to, and the path from it to the scanned folder. Code scanning wants paths
 * from the repository root, so this is the git work tree top when there is one (it differs from the workspace
 * when actions/checkout used its path input), else the workspace. Same rule as the CLI's sarifBaseDir.
 */
export function sarifBase(workspace: string, root: string, top: string | null = gitTopLevel(root)): { baseDir: string; prefix: string } {
  const baseDir = top ?? workspace;
  const rel = relative(realOrNearest(baseDir), realOrNearest(root));
  if (rel === "" || !isInside(realOrNearest(baseDir), realOrNearest(root))) return { baseDir, prefix: "" };
  return { baseDir, prefix: rel.split(sep).join("/") };
}

/** Link to a file and line on GitHub, from the runner's environment. */
export function blobLinker(env: Record<string, string | undefined>): ((path: string, line: number) => string | null) | undefined {
  const server = env.GITHUB_SERVER_URL || "https://github.com";
  const repo = env.GITHUB_REPOSITORY;
  const sha = env.GITHUB_SHA;
  if (!repo || !sha || !/^[\w.-]+\/[\w.-]+$/.test(repo) || !/^[0-9a-f]{7,64}$/i.test(sha)) return undefined;
  return (path, line) => `${server}/${repo}/blob/${sha}/${path.split("/").map(encodeURIComponent).join("/")}#L${line}`;
}

export async function run(env: Record<string, string | undefined> = process.env): Promise<void> {
  try {
    const inputs = readInputs((name) => core.getInput(name));
    const today = todayUtc(env);
    const workspace = resolve(env.GITHUB_WORKSPACE || process.cwd());
    const root = resolve(workspace, inputs.path);
    const sarifTarget = inputs.sarif ? resolve(workspace, inputs.sarif) : undefined;
    const outside = checkPaths(workspace, root, inputs.path, sarifTarget, inputs.sarif);
    if (outside) {
      core.setFailed(outside);
      return;
    }
    let isDir = false;
    try {
      isDir = statSync(root).isDirectory();
    } catch {
      isDir = false;
    }
    if (!isDir) {
      core.setFailed(`The path input "${inputs.path}" is not a folder in this checkout. Did the job run actions/checkout first?`);
      return;
    }
    const prefix = prefixFor(workspace, root);

    core.info(`Breakdate ${VERSION}. Today is ${today} (UTC). Break dates from the Breakdate dataset as of ${DATA_AS_OF}.`);
    const collected = collectFiles(root, { includeDocs: inputs.includeDocs, ignore: inputs.ignore });
    core.info(`Read ${collected.files.length} files with ${collected.method === "git" ? "git ls-files" : "a folder walk"}.`);
    if (inputs.ignore.length > 0) core.info(`Ignoring paths that match: ${inputs.ignore.join(", ")}`);
    if (collected.truncated) {
      core.info("This repository is larger than the action reads in one run. The scan is partial. Run npx breakdate check locally for the rest.");
    }

    // Scan every date, then apply within when choosing what to report. Scanning with a window would drop
    // lines that make fail-within fail whenever within is smaller than fail-within.
    const full = scan(collected.files, { today, includeDocs: inputs.includeDocs, ignore: inputs.ignore });
    const { result, hidden } = selectReported(full, inputs.within, inputs.failWithin);
    const filesSkipped = collected.skipped + full.filesSkipped;
    const outputs = computeOutputs(result);
    const breaking = Number(outputs.breaking);

    if (result.findings.length === 0) {
      core.info(`Checked ${full.filesScanned} files. No lines break${hidden > 0 ? ` within ${inputs.within} days` : ""}.`);
    } else {
      const head =
        breaking > 0 && result.earliest
          ? `${breaking} ${breaking === 1 ? "line breaks" : "lines break"}. The first break date is ${result.earliest.date}.`
          : "No lines break.";
      core.info(`Checked ${full.filesScanned} files. ${head} ${result.findings.length} findings in all.`);
      core.startGroup("Findings by date");
      for (const l of logLines(result, prefix)) core.info(l);
      core.endGroup();
    }
    if (hidden > 0) core.info(`${hidden} more ${hidden === 1 ? "finding is" : "findings are"} after the within window (${inputs.within} days) and not reported.`);

    const plan = planAnnotations(result.findings, inputs.failWithin);
    for (const a of plan.shown) {
      const f = a.finding;
      const props: core.AnnotationProperties = { title: a.title, file: joinPath(prefix, f.file), startLine: f.line, startColumn: f.column };
      if (f.match && !/[\r\n]/.test(f.match)) props.endColumn = f.column + f.match.length - 1;
      if (a.level === "error") core.error(a.message, props);
      else if (a.level === "warning") core.warning(a.message, props);
      else core.notice(a.message, props);
    }
    const note = leftOutText(plan, { summary: inputs.summary && !!env.GITHUB_STEP_SUMMARY, findings: result.findings.length });
    if (note) core.info(note);

    if (sarifTarget) {
      mkdirSync(dirname(sarifTarget), { recursive: true });
      const base = sarifBase(workspace, root);
      const sarif = buildSarif(result.findings, {
        version: VERSION,
        prefix: base.prefix,
        baseDir: base.baseDir,
        failWithin: inputs.failWithin,
        today,
        dataAsOf: DATA_AS_OF,
        filesScanned: full.filesScanned,
      });
      writeFileSync(sarifTarget, JSON.stringify(sarif, null, 2) + "\n");
      core.info(`Wrote SARIF to ${sarifTarget}.`);
    }

    if (inputs.summary) {
      if (env.GITHUB_STEP_SUMMARY) {
        let tip: string | undefined;
        if (inputs.tips && tipsAllowedByEnv(env)) {
          const site = siteUrl(env);
          if (site.note) core.info(site.note);
          tip = alertsTip(site.url);
        }
        const md = renderSummary(result, {
          today,
          dataAsOf: DATA_AS_OF,
          filesScanned: full.filesScanned,
          filesSkipped,
          tooLarge: collected.tooLarge,
          failWithin: inputs.failWithin,
          within: inputs.within,
          hidden,
          truncated: collected.truncated,
          plan,
          prefix,
          link: blobLinker(env),
          tip,
        });
        try {
          await core.summary.addRaw(md).write();
        } catch (e) {
          core.info(`Could not write the job summary: ${e instanceof Error ? e.message : String(e)}`);
        }
      } else {
        core.info("No job summary written: GITHUB_STEP_SUMMARY is not set.");
      }
    }

    for (const [name, value] of Object.entries(outputs)) core.setOutput(name, value);

    const failure = failureFor(full, inputs.failWithin);
    if (failure) core.setFailed(failure);
  } catch (e) {
    core.setFailed(e instanceof Error ? e.message : String(e));
  }
}
