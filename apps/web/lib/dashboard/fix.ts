// "Prepare fix" and "Open pull request" for a dashboard project. Owner: web-dashboard.
//
// prepareFix: read the default branch head, scan it, plan the safe edits with @breakdate/core and
// build the diff. Read-only. Both steps open the repo through openProjectRepo, which first checks
// with the owner's own token that they can still open it, and checks the plan against GitHub's
// visibility right now.
// openFixPullRequest: the same plan, rebuilt from the commit the user saw, written to a new branch
// breakdate/fix-YYYY-MM-DD through the Git Data API, and a pull request from the app's identity.
// It refuses when there are no edits and never writes to the default branch (lib/github/git-data.ts).
import "server-only";
import { applyEdits, formatDate, planFixes, scan, unifiedDiff, type ManualStep, type ScanResult, type TextEdit, type VirtualFile } from "@breakdate/core";
import { getEvent, type BreakEvent } from "@breakdate/data";
import { and, count as sqlCount, eq, gt } from "drizzle-orm";
import { getDb } from "@/lib/db";
import { fixPrs, projects, type FixPr, type Project } from "@/lib/db/schema";
import { GitHubApiError, type GitHubClient } from "@/lib/github/client";
import { createFixPullRequest, GitDataError, type ChangedFile } from "@/lib/github/git-data";
import { count, utcDay } from "@/lib/metrics";
import { absoluteUrl, SITE } from "@/lib/site";
import { userCanUseInstallation } from "./installations";
import type { DashboardError } from "./messages";
import { describeRepoError, downloadRepo, openProjectRepo, type RepoDeps, type RepoHead } from "./repo";

export interface FixDeps extends RepoDeps {
  today?: string;
  now?: () => Date;
}

export interface FixOptions {
  /**
   * Also change model names in env and config files, where Breakdate cannot set reasoning effort
   * at the call. Each such change comes with a manual step to set it (core's swapModelOnly).
   */
  swapModelOnly?: boolean;
}

/** Most fix pull requests per project in 24 hours. */
export const FIX_PR_DAILY_LIMIT = 5;
/** GitHub's pull request body limit is 65,536 characters. Stay well under it. */
export const MAX_BODY_CHARS = 60_000;

export interface ChangeLine {
  file: string;
  /** 1-based line of the edit in the original file. */
  line: number;
  before: string;
  after: string;
  ruleId: string;
}

export interface PreparedFix {
  swapModelOnly: boolean;
  repoId: number;
  repoFullName: string;
  defaultBranch: string;
  baseSha: string;
  today: string;
  /** Branch the pull request would use (a suffix is added if it exists). */
  branch: string;
  result: ScanResult;
  changes: ChangeLine[];
  manual: ManualStep[];
  files: ChangedFile[];
  diff: string;
  /** Events behind the findings, in date order, for dates and source links. */
  events: BreakEvent[];
}

export class FixError extends Error {
  constructor(
    public readonly code: DashboardError,
    message: string,
  ) {
    super(message);
    this.name = "FixError";
  }
}

/** "breakdate-fix-acme-app-1111111.patch": letters, digits, dots, dashes and underscores only. */
export function patchFileName(repoFullName: string, sha: string): string {
  return `breakdate-fix-${repoFullName.replace("/", "-").replace(/[^A-Za-z0-9._-]/g, "_")}-${sha.slice(0, 7)}.patch`;
}

/** "breakdate/fix-2026-12-22" */
export function fixBranchName(today: string): string {
  return `breakdate/fix-${today}`;
}

function lineOf(content: string, offset: number): number {
  let n = 1;
  for (let i = content.indexOf("\n"); i >= 0 && i < offset; i = content.indexOf("\n", i + 1)) n++;
  return n;
}

/** One readable line per edit, in file and offset order. */
export function describeEdits(files: VirtualFile[], edits: TextEdit[]): ChangeLine[] {
  const byPath = new Map(files.map((f) => [f.path, f.content]));
  return [...edits]
    .sort((a, b) => (a.file === b.file ? a.start - b.start : a.file < b.file ? -1 : 1))
    .map((e) => {
      const content = byPath.get(e.file) ?? "";
      return { file: e.file, line: lineOf(content, e.start), before: content.slice(e.start, e.end), after: e.newText, ruleId: e.ruleId };
    });
}

/** Events named by the findings, in date order. */
export function eventsOf(result: ScanResult): BreakEvent[] {
  const out: BreakEvent[] = [];
  for (const id of Object.keys(result.byEvent)) {
    const ev = getEvent(id);
    if (ev) out.push(ev);
  }
  return out.sort((a, b) => (a.date === b.date ? a.id.localeCompare(b.id) : a.date < b.date ? -1 : 1));
}

/** Plan the fix for files already downloaded. Pure apart from @breakdate/core. */
export function planFromFiles(
  files: VirtualFile[],
  today: string,
  opts: FixOptions = {},
): Pick<PreparedFix, "result" | "changes" | "manual" | "files" | "diff" | "events"> {
  const result = scan(files, { today });
  const plan = planFixes(files, result, { today, swapModelOnly: Boolean(opts.swapModelOnly) });
  const after = applyEdits(files, plan.edits);
  const before = new Map(files.map((f) => [f.path, f.content]));
  const changedAfter = after.filter((f) => before.get(f.path) !== f.content);
  const changedBefore = files.filter((f) => changedAfter.some((c) => c.path === f.path));
  return {
    result,
    changes: describeEdits(files, plan.edits),
    manual: plan.manual,
    files: changedAfter.map((f) => ({ path: f.path, content: f.content })),
    diff: changedAfter.length ? unifiedDiff(changedBefore, changedAfter) : "",
    events: eventsOf(result),
  };
}

async function prepareWith(client: GitHubClient, head: RepoHead, today: string, opts: FixOptions): Promise<PreparedFix> {
  const snapshot = await downloadRepo(client, head.fullName, head.headSha);
  return {
    swapModelOnly: Boolean(opts.swapModelOnly),
    repoId: head.repoId,
    repoFullName: head.fullName,
    defaultBranch: head.defaultBranch,
    baseSha: head.headSha,
    today,
    branch: fixBranchName(today),
    ...planFromFiles(snapshot.files, today, opts),
  };
}

/** Build the fix for the default branch head. Read-only. Throws FixError with a code to show. */
export async function prepareFix(project: Project, deps: FixDeps = {}, opts: FixOptions = {}): Promise<PreparedFix> {
  const now = deps.now ?? (() => new Date());
  const today = deps.today ?? utcDay(now());
  try {
    const { client, head } = await openProjectRepo(project, { ...deps, now }, { needApp: true });
    return await prepareWith(client, head, today, opts);
  } catch (err) {
    throw toFixError(err);
  }
}

function toFixError(err: unknown): FixError {
  if (err instanceof FixError) return err;
  const d = describeRepoError(err);
  return new FixError(d.code, d.message);
}

// ---------- Pull request text ----------

/** Inline code that survives backticks and line breaks in the text. */
export function inlineCode(text: string, max = 120): string {
  let s = text.replace(/\r?\n/g, " ").replace(/[\u0000-\u001f\u007f]/g, " ");
  if (s.length > max) s = s.slice(0, max - 3) + "...";
  if (s === "") return "(empty)";
  const longest = Math.max(0, ...[...s.matchAll(/`+/g)].map((m) => m[0].length));
  const fence = "`".repeat(longest + 1);
  const pad = s.startsWith("`") || s.endsWith("`") || longest > 0 ? " " : "";
  return `${fence}${pad}${s}${pad}${fence}`;
}

/** Plain text for Markdown: escapes the characters that would format, link or open HTML. */
export function escapeMarkdown(text: string): string {
  return text.replace(/\r?\n/g, " ").replace(/([\\`*_{}[\]()<>#|!~])/g, "\\$1");
}

function describeChange(c: ChangeLine): string {
  if (c.before === "") return `add ${inlineCode(c.after)}`;
  if (c.after === "") return `remove ${inlineCode(c.before)}`;
  return `${inlineCode(c.before)} replaced with ${inlineCode(c.after)}`;
}

export interface PrText {
  title: string;
  body: string;
  commitMessage: string;
}

/** Title, body and commit message for a prepared fix. Every change and manual step is listed. */
export function buildPrText(fix: Pick<PreparedFix, "changes" | "manual" | "events" | "files" | "baseSha" | "defaultBranch" | "result">): PrText {
  const breaking = fix.result.earliest;
  const title = breaking
    ? `Breakdate: fix AI model shutdowns (first on ${formatDate(breaking.date)})`
    : "Breakdate: update AI model settings before they change";

  const lines: string[] = [];
  lines.push(
    `This pull request was prepared by [${SITE.name}](${absoluteUrl("/")}) after someone on your team clicked "Open pull request" in the Breakdate dashboard.`,
    "",
    `It was built from commit \`${fix.baseSha.slice(0, 7)}\` of \`${fix.defaultBranch}\`. Breakdate created this branch and never pushes to \`${fix.defaultBranch}\`.`,
    "",
    "**Review the changes and run your tests before you merge.**",
    "",
  );

  if (fix.events.length) {
    lines.push("### What changes on which date", "", "| Date | What | Confidence |", "| --- | --- | --- |");
    for (const ev of fix.events) {
      const src = ev.sources[0];
      const conf = ev.confidence === "official" ? "Official" : "Reported, check vendor";
      lines.push(`| ${formatDate(ev.date)} | ${escapeMarkdown(ev.title)} | ${conf}${src ? ` ([source](${src.url}))` : ""} |`);
    }
    lines.push("");
  }

  const changeLines = fix.changes.map((c) => `- ${inlineCode(c.file, 200)} line ${c.line}: ${describeChange(c)} (rule ${inlineCode(c.ruleId, 60)})`);
  const manualLines = fix.manual.map(
    (m) => `- [ ] ${inlineCode(m.file, 200)} line ${m.line}: ${escapeMarkdown(m.message)}${m.docsUrl && /^https:\/\//.test(m.docsUrl) ? ` ([docs](${m.docsUrl}))` : ""}`,
  );
  const sources = new Map<string, string>();
  for (const ev of fix.events) for (const s of ev.sources) if (!sources.has(s.url)) sources.set(s.url, `- [${escapeMarkdown(s.title)}](${s.url}), checked ${formatDate(s.checkedOn)}`);
  for (const m of fix.manual) if (m.docsUrl && /^https:\/\//.test(m.docsUrl) && !sources.has(m.docsUrl)) sources.set(m.docsUrl, `- <${m.docsUrl}>`);

  const footer = [
    "",
    "---",
    `Prepared by ${SITE.name}, made by ${SITE.maker}. Breakdate only changes lines it is sure about, following the vendor's own migration guide. Everything else is a manual step above.`,
  ];

  const fileCount = fix.files.length;
  const head = lines.join("\n");
  const sections = (changes: string[], manual: string[], cutChanges: number, cutManual: number) => {
    const out = [
      `### Changes (${fix.changes.length} in ${fileCount} ${fileCount === 1 ? "file" : "files"})`,
      "",
      ...changes,
      ...(cutChanges ? [`- and ${cutChanges} more. See the Files changed tab.`] : []),
      "",
      `### Manual steps (${fix.manual.length})`,
      "",
      ...(fix.manual.length ? manual : ["None. Breakdate changed everything it found."]),
      ...(cutManual ? [`- and ${cutManual} more. Run \`npx breakdate fix\` in the repo to see them all.`] : []),
      "",
      "### Sources",
      "",
      ...sources.values(),
      ...footer,
    ];
    return out.join("\n");
  };

  let keepChanges = changeLines.length;
  let keepManual = manualLines.length;
  let body = head + sections(changeLines, manualLines, 0, 0);
  while (body.length > MAX_BODY_CHARS && (keepChanges > 20 || keepManual > 20)) {
    if (keepChanges >= keepManual) keepChanges = Math.max(20, Math.floor(keepChanges * 0.8));
    else keepManual = Math.max(20, Math.floor(keepManual * 0.8));
    body = head + sections(changeLines.slice(0, keepChanges), manualLines.slice(0, keepManual), changeLines.length - keepChanges, manualLines.length - keepManual);
  }
  if (body.length > MAX_BODY_CHARS) body = body.slice(0, MAX_BODY_CHARS - 40) + "\n\n(List cut to fit GitHub's limit.)";

  const commitMessage = [
    breaking ? "Breakdate: replace AI models that shut down" : "Breakdate: update AI model settings",
    "",
    `Prepared by Breakdate from ${fix.baseSha.slice(0, 7)} on ${fix.defaultBranch}.`,
    `${fix.changes.length} ${fix.changes.length === 1 ? "change" : "changes"} in ${fileCount} ${fileCount === 1 ? "file" : "files"}. The pull request lists each change and every manual step.`,
  ].join("\n");

  return { title, body, commitMessage };
}

// ---------- Opening the pull request ----------

/**
 * Open the fix pull request for a project the user owns. `baseSha` is the commit the user saw on
 * the prepare page; if the default branch has moved since, nothing is written ("branch-moved").
 */
export async function openFixPullRequest(
  userId: string,
  projectId: string,
  input: { baseSha: string; swapModelOnly?: boolean },
  deps: FixDeps = {},
): Promise<FixPr> {
  const db = getDb();
  const now = deps.now ?? (() => new Date());
  const [project] = await db
    .select()
    .from(projects)
    .where(and(eq(projects.id, projectId), eq(projects.userId, userId)))
    .limit(1);
  if (!project) throw new FixError("not-found", "Project not found.");
  if (!project.installationId) throw new FixError("no-app-access", "The app has no access to this repo.");
  // Fast refusal from the stored link; the live check with the owner's token follows below.
  if (!(await userCanUseInstallation(userId, project.installationId))) throw new FixError("no-repo-access", "The user cannot use this installation.");
  if (!/^[0-9a-f]{40}$/.test(input.baseSha)) throw new FixError("bad-request", "Missing base commit.");

  const [recent] = await db
    .select({ n: sqlCount() })
    .from(fixPrs)
    .where(and(eq(fixPrs.projectId, project.id), gt(fixPrs.createdAt, new Date(now().getTime() - 86_400_000))));
  if ((recent?.n ?? 0) >= FIX_PR_DAILY_LIMIT) throw new FixError("pr-limit", "Too many fix pull requests today.");

  const today = deps.today ?? utcDay(now());
  let client: GitHubClient;
  let fix: PreparedFix;
  try {
    // The owner's access, checked again now with their own token, and the plan against GitHub's
    // visibility now: the prepare page may be hours old.
    const opened = await openProjectRepo(project, { ...deps, now }, { needApp: true });
    client = opened.client;
    fix = await prepareWith(client, opened.head, today, { swapModelOnly: input.swapModelOnly });
  } catch (err) {
    throw toFixError(err);
  }
  if (fix.baseSha !== input.baseSha) throw new FixError("branch-moved", "The default branch moved.");
  if (fix.files.length === 0) throw new FixError("no-edits", "Nothing to change.");

  const text = buildPrText(fix);
  let created;
  try {
    created = await createFixPullRequest(client, {
      repoFullName: fix.repoFullName,
      baseBranch: fix.defaultBranch,
      baseSha: fix.baseSha,
      branch: fix.branch,
      files: fix.files,
      commitMessage: text.commitMessage,
      title: text.title,
      body: text.body,
    });
  } catch (err) {
    if (err instanceof GitDataError && err.code === "unsupported-file") throw new FixError("unsupported-file", err.message);
    if (err instanceof GitDataError || err instanceof GitHubApiError) {
      console.warn(`[breakdate] fix pull request failed: ${err.message}`);
      throw new FixError("pr-failed", "GitHub refused the change.");
    }
    throw err;
  }

  const [row] = await db
    .insert(fixPrs)
    .values({
      projectId: project.id,
      repoId: fix.repoId,
      repoFullName: fix.repoFullName,
      number: created.number,
      url: created.url,
      status: "open",
      branch: created.branch,
      baseBranch: fix.defaultBranch,
      baseSha: fix.baseSha,
      commitSha: created.commitSha,
      editsCount: fix.changes.length,
      manualCount: fix.manual.length,
    })
    .onConflictDoNothing()
    .returning();
  await count("fix_pr_opened");
  if (row) return row;
  const [existing] = await db.select().from(fixPrs).where(and(eq(fixPrs.repoId, fix.repoId), eq(fixPrs.number, created.number))).limit(1);
  if (!existing) throw new Error("Could not record the pull request.");
  return existing;
}
