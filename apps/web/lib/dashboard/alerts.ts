// Email alerts for dashboard projects, public and private. Owner: web-dashboard.
//
// Once per UTC day per project (claimed through project_alerts.last_evaluated_on, so overlapping
// runs never both send), the newest finished scan is turned into the same summary the public
// watch emails use (lib/alerts/scan-summary.ts) and checked against the 30, 7 and 1 day thresholds
// (lib/alerts/thresholds.ts). One email at most: the countdown if a threshold is due, else "new
// breaking lines" when a newer scan found lines the last one did not have.
//
// Who gets it: the account's email from GitHub (users.email). Nothing is sent when it is missing,
// when the owner turned emails off on the project page, when the owner's access to the repo failed
// its last check, or for a private repo no plan covers. Dates and titles come from @breakdate/data
// at send time; tracker dates say "Reported, check vendor".
import "server-only";
import { formatDate } from "@breakdate/core";
import { and, asc, desc, eq, isNotNull, isNull, lt, or, sql } from "drizzle-orm";
import { newKeys, summarizeScan, type AlertGroup } from "@/lib/alerts/scan-summary";
import { dueThreshold, markThresholdSent } from "@/lib/alerts/thresholds";
import { canWatchProject, isPrivateRepoCovered } from "@/lib/billing/limits";
import { getDb } from "@/lib/db";
import { projectAccess, projectAlerts, projects, scans, users, type Project, type ProjectAlert } from "@/lib/db/schema";
import { emailConfigured, sendEmail, type EmailMessage, type SendResult } from "@/lib/email/send";
import { httpUrl, plural, renderEmail, siteHost, type Block, type Inline, type RenderedEmail } from "@/lib/email/templates/render";
import { count, utcDay } from "@/lib/metrics";
import { absoluteUrl, SITE, siteUrl } from "@/lib/site";

export interface ProjectAlertEmailInput {
  repo: string;
  /** ISO date the email is sent. */
  today: string;
  reason: "countdown" | "new-findings";
  earliest?: { date: string; daysLeft: number; lines: number };
  newLines?: number;
  groups: readonly AlertGroup[];
  /** ISO date of the scan the numbers come from. */
  checkedOn: string;
  commitSha?: string | null;
  projectUrl: string;
  /** The prepare-fix page, when the app can open a pull request for this repo. */
  fixUrl?: string | null;
  /** Where the owner turns these emails off. */
  settingsUrl: string;
}

const MAX_GROUPS = 12;

function daysText(days: number): string {
  if (days === 0) return "today";
  if (days > 0) return `${plural(days, "day")} left`;
  return `${plural(-days, "day")} ago`;
}

function groupItem(g: AlertGroup): Inline[] {
  const parts: Inline[] = [
    { strong: formatDate(g.date) },
    ` (${daysText(g.daysLeft)}): ${g.title}. ${plural(g.lines, "line")}. `,
    g.confidence === "official" ? "Official." : "Reported, check vendor.",
  ];
  const href = httpUrl(g.sourceUrl);
  if (href) parts.push(" ", { text: "Source", href });
  return parts;
}

/** The countdown or new-lines email for one dashboard project. Pure. */
export function projectAlertEmail(input: ProjectAlertEmailInput): RenderedEmail {
  const { repo, earliest } = input;
  const blocks: Block[] = [];
  let subject: string;

  if (input.reason === "countdown" && earliest) {
    const when = earliest.daysLeft === 0 ? "today" : earliest.daysLeft === 1 ? "tomorrow" : `in ${earliest.daysLeft} days`;
    subject = `${repo} breaks ${when} (${formatDate(earliest.date)})`;
    blocks.push({ kind: "h", text: `${repo} breaks on ${formatDate(earliest.date)}` });
    const sentence =
      earliest.daysLeft === 0 ? "That is today." : earliest.daysLeft === 1 ? "That is tomorrow." : `That is ${earliest.daysLeft} days from today.`;
    blocks.push({ kind: "p", parts: [`${plural(earliest.lines, "line")} in `, { strong: repo }, ` stop working on ${formatDate(earliest.date)}. ${sentence}`] });
    if (input.newLines && input.newLines > 0) {
      blocks.push({ kind: "p", parts: [`The latest scan also found ${plural(input.newLines, "new breaking line")}.`] });
    }
  } else {
    subject = `New breaking lines in ${repo}`;
    blocks.push({ kind: "h", text: subject });
    blocks.push({ kind: "p", parts: ["The latest scan of ", { strong: repo }, ` found ${plural(input.newLines ?? 0, "new line")} that will stop working.`] });
  }

  const shown = input.groups.slice(0, MAX_GROUPS);
  if (shown.length > 0) {
    blocks.push({ kind: "h", text: "What breaks" });
    blocks.push({ kind: "list", items: shown.map(groupItem) });
    if (input.groups.length > shown.length) {
      blocks.push({ kind: "p", parts: [`And ${plural(input.groups.length - shown.length, "more date")} in your dashboard.`] });
    }
  }

  blocks.push({ kind: "h", text: "Fix it" });
  const steps: Inline[][] = [["See every line in your dashboard: ", { text: input.projectUrl, href: input.projectUrl }]];
  if (input.fixUrl) {
    steps.push(["Prepare fix shows the exact changes. Breakdate opens a pull request only after you click: ", { text: input.fixUrl, href: input.fixUrl }]);
  }
  steps.push(["Or run ", { code: "npx breakdate fix" }, " in the repo. Add ", { code: "--write" }, " to apply the safe changes."]);
  blocks.push({ kind: "list", items: steps });
  const sha = input.commitSha ? ` at commit ${input.commitSha.slice(0, 7)}` : "";
  blocks.push({ kind: "small", parts: [`Scanned on ${formatDate(input.checkedOn)}${sha}. Days are counted from ${formatDate(input.today)}, in UTC.`] });

  blocks.push(
    { kind: "rule" },
    { kind: "small", parts: [`You get this email because ${repo} is a project in your ${SITE.name} dashboard.`] },
    { kind: "small", parts: [{ text: `Turn off emails for ${repo}`, href: input.settingsUrl }] },
    { kind: "small", parts: [`${SITE.name}, made by ${SITE.maker}. `, { text: siteHost(), href: siteUrl() }] },
  );

  const preheader = earliest
    ? `${plural(earliest.lines, "line")} stop working on ${formatDate(earliest.date)}. Prepare fix shows the safe changes.`
    : "Prepare fix shows the safe changes.";
  return renderEmail({ subject, preheader, blocks });
}

// ---------- The daily pass ----------

export interface ProjectAlertsOptions {
  now?: Date;
  /** Most projects looked at per run. Default 500. */
  maxProjects?: number;
  /** Most emails per run. Default 300. */
  maxEmails?: number;
  /** Stop after this long. Default 50 s. */
  budgetMs?: number;
  /** Pause after each email (Resend allows 10 requests a second). Default 150 ms. */
  sendDelayMs?: number;
  /** For tests. Default: lib/email/send.ts. */
  send?: (message: EmailMessage) => Promise<SendResult>;
}

export interface ProjectAlertsSummary {
  skipped?: "email-not-configured";
  evaluated: number;
  sent: number;
  failed: number;
  /** True when a limit stopped the run; the next run picks up the rest. */
  more: boolean;
}

const sleep = (ms: number) => (ms > 0 ? new Promise<void>((r) => setTimeout(r, ms)) : Promise.resolve());

/** Claim today's evaluation of one project. Null when it was evaluated today already or emails are off. */
async function claim(projectId: string, today: string, now: Date): Promise<ProjectAlert | null> {
  const rows = await getDb()
    .insert(projectAlerts)
    .values({ projectId, lastEvaluatedOn: today, updatedAt: now })
    .onConflictDoUpdate({
      target: projectAlerts.projectId,
      set: { lastEvaluatedOn: today, updatedAt: now },
      setWhere: sql`${projectAlerts.emailOff} = false and (${projectAlerts.lastEvaluatedOn} is null or ${projectAlerts.lastEvaluatedOn} < ${today})`,
    })
    .returning();
  return rows[0] ?? null;
}

async function eligible(project: Project, now: Date): Promise<boolean> {
  if (project.installationId) {
    const [access] = await getDb().select({ status: projectAccess.status }).from(projectAccess).where(eq(projectAccess.projectId, project.id)).limit(1);
    if (access && access.status !== "ok") return false;
  } else if (project.private) {
    return false;
  }
  // Read-only checks: no Fix-now pass is locked by an email. A project over the plan's limit is paused.
  if (project.private && !(await isPrivateRepoCovered(project.userId, project.repoFullName, now))) return false;
  return (await canWatchProject(project.userId, project.id, now)).ok;
}

/** Evaluate every project not yet evaluated today and send the emails that are due. */
export async function sendProjectAlerts(opts: ProjectAlertsOptions = {}): Promise<ProjectAlertsSummary> {
  const summary: ProjectAlertsSummary = { evaluated: 0, sent: 0, failed: 0, more: false };
  const send = opts.send ?? ((m: EmailMessage) => sendEmail(m));
  if (!opts.send && !emailConfigured()) return { ...summary, skipped: "email-not-configured" };
  const now = opts.now ?? new Date();
  const today = utcDay(now);
  const started = Date.now();
  const budgetMs = opts.budgetMs ?? 50_000;
  let emailsLeft = opts.maxEmails ?? 300;
  const db = getDb();

  const rows = await db
    .select({ project: projects, email: users.email, previous: projectAlerts.lastEvaluatedOn })
    .from(projects)
    .innerJoin(users, eq(users.id, projects.userId))
    .leftJoin(projectAlerts, eq(projectAlerts.projectId, projects.id))
    .where(
      and(
        isNotNull(users.email),
        or(isNull(projectAlerts.projectId), and(eq(projectAlerts.emailOff, false), or(isNull(projectAlerts.lastEvaluatedOn), lt(projectAlerts.lastEvaluatedOn, today)))),
      ),
    )
    .orderBy(sql`${projectAlerts.lastEvaluatedOn} asc nulls first`, asc(projects.createdAt))
    .limit(opts.maxProjects ?? 500);
  if (rows.length >= (opts.maxProjects ?? 500)) summary.more = true;

  for (const { project, email, previous } of rows) {
    if (Date.now() - started > budgetMs) {
      summary.more = true;
      break;
    }
    if (!email) continue;
    const state = await claim(project.id, today, now);
    if (!state) continue;
    summary.evaluated += 1;
    const release = () => db.update(projectAlerts).set({ lastEvaluatedOn: previous ?? null }).where(eq(projectAlerts.projectId, project.id));

    const [lastDone] = await db
      .select()
      .from(scans)
      .where(and(eq(scans.projectId, project.id), eq(scans.status, "done")))
      .orderBy(desc(scans.createdAt))
      .limit(1);
    if (!lastDone?.result || !(await eligible(project, now))) continue;

    const s = summarizeScan(lastDone.result, today);
    const due = s.earliest ? dueThreshold(s.earliest.date, s.earliest.daysLeft, state.sentThresholds) : null;
    const fresh = state.findingKeys !== null && state.lastScanId !== lastDone.id ? newKeys(state.findingKeys, s.keys) : [];
    const baseline = { findingKeys: s.keys, lastScanId: lastDone.id, updatedAt: now };
    if (!due && fresh.length === 0) {
      await db.update(projectAlerts).set(baseline).where(eq(projectAlerts.projectId, project.id));
      continue;
    }
    if (emailsLeft <= 0) {
      await release();
      summary.more = true;
      break;
    }

    const message = projectAlertEmail({
      repo: project.repoFullName,
      today,
      reason: due ? "countdown" : "new-findings",
      earliest: s.earliest,
      newLines: fresh.length,
      groups: s.groups,
      checkedOn: lastDone.createdAt.toISOString().slice(0, 10),
      commitSha: lastDone.commitSha,
      projectUrl: absoluteUrl(`/app/projects/${project.id}`),
      fixUrl: project.installationId ? absoluteUrl(`/app/projects/${project.id}/fix`) : null,
      settingsUrl: absoluteUrl(`/app/projects/${project.id}#alerts`),
    });
    emailsLeft -= 1;
    const result = await send({
      to: email,
      ...message,
      idempotencyKey: `project-alert-${project.id}-${due ? due.key : lastDone.id}`,
      tags: [{ name: "kind", value: "project-alert" }],
    });

    if (result.sent || result.reason === "rejected") {
      await db
        .update(projectAlerts)
        .set({
          ...baseline,
          ...(due && s.earliest ? { sentThresholds: markThresholdSent(state.sentThresholds, s.earliest.date, due.threshold, today) } : {}),
          ...(result.sent ? { lastAlertAt: now } : {}),
        })
        .where(eq(projectAlerts.projectId, project.id));
      if (result.sent) {
        summary.sent += 1;
        await count("project_alert_sent");
      } else {
        summary.failed += 1;
      }
    } else {
      // Not sent (outage, rate limit, no keys): try again on the next run.
      await release();
      summary.failed += 1;
      if (result.reason === "rate-limited") {
        summary.more = true;
        break;
      }
    }
    await sleep(opts.sendDelayMs ?? 150);
  }
  return summary;
}

// ---------- The owner's switch ----------

/** Turn a project's email alerts on or off. The project must belong to the user (checked by the caller). */
export async function setProjectEmail(projectId: string, on: boolean): Promise<void> {
  await getDb()
    .insert(projectAlerts)
    .values({ projectId, emailOff: !on })
    .onConflictDoUpdate({ target: projectAlerts.projectId, set: { emailOff: !on, updatedAt: new Date() } });
}

/** Whether emails are on for a project (on unless the owner turned them off). */
export async function projectEmailOn(projectId: string): Promise<boolean> {
  const [row] = await getDb().select({ off: projectAlerts.emailOff }).from(projectAlerts).where(eq(projectAlerts.projectId, projectId)).limit(1);
  return !row?.off;
}
