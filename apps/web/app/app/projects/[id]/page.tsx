// /app/projects/[id]  One project: when it breaks, the lines to change, fix pull requests, settings.
// Only the owner can see it: any other id is a 404. Owner: web-dashboard.
import { formatDate } from "@breakdate/core";
import { getEvent } from "@breakdate/data";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { FindingsList } from "@/components/dashboard/FindingsList";
import { FixPrList } from "@/components/dashboard/FixPrList";
import { PageMessages } from "@/components/dashboard/PageMessages";
import { StateBadge } from "@/components/dashboard/StateBadge";
import styles from "@/components/dashboard/dashboard.module.css";
import { Button, ButtonLink } from "@/components/ui/Button";
import { Callout } from "@/components/ui/Callout";
import { Countdown } from "@/components/ui/Countdown";
import { TextField } from "@/components/ui/Field";
import { SubmitButton } from "@/components/ui/SubmitButton";
import { requireUser } from "@/lib/auth";
import { projectEmailOn } from "@/lib/dashboard/alerts";
import { isUuid } from "@/lib/dashboard/http";
import { getProjectDetail, safeDaysLeft, scannedWithOldData } from "@/lib/dashboard/overview";
import { CLIENT_NAME_MAX } from "@/lib/dashboard/projects";
import { utcDay } from "@/lib/metrics";

export const metadata: Metadata = { title: "Project" };
export const dynamic = "force-dynamic";

type Props = { params: Promise<{ id: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> };

const plural = (n: number, one: string, many: string) => `${n.toLocaleString("en-US")} ${n === 1 ? one : many}`;

function when(d: Date | null | undefined): string {
  return d ? formatDate(d.toISOString().slice(0, 10)) : "Never";
}

export default async function ProjectPage({ params, searchParams }: Props) {
  const { id } = await params;
  const user = await requireUser({ returnTo: isUuid(id) ? `/app/projects/${id}` : "/app" });
  if (!isUuid(id)) notFound();
  const detail = await getProjectDetail(user.id, id);
  if (!detail) notFound();
  const query = await searchParams;
  const today = utcDay();
  const { row, fixPrs } = detail;
  const { project, latest, lastDone, state, access, pausedReason } = row;
  const emailOn = await projectEmailOn(project.id);
  const appGone = !project.installationId && project.private;
  const repoUrl = `https://github.com/${project.repoFullName}`;
  const canFix = Boolean(project.installationId) && state !== "scanning";
  const findings = lastDone?.result?.findings.length ?? 0;
  const firstEventId = lastDone?.result?.earliest?.eventId;
  const firstEvent = firstEventId ? getEvent(firstEventId) : undefined;
  const days = safeDaysLeft(today, lastDone?.earliestDate);
  const verdict =
    days === null
      ? !lastDone
        ? "Not scanned yet"
        : findings > 0
          ? "Nothing stops working"
          : "No break dates found"
      : days > 0
        ? `Breaks in ${plural(days, "day", "days")}`
        : days === 0
          ? "Breaks today"
          : `Broke ${plural(-days, "day", "days")} ago`;

  return (
    <div className={`container ${styles.page}`}>
      <div className={styles.verdict}>
        <div className={styles.verdictText}>
          <p className={styles.kicker}>
            <Link href="/app">Projects</Link>
            {row.clientName ? ` / ${row.clientName}` : ""}
          </p>
          <h1 className={styles.repoTitle}>
            <a href={repoUrl} rel="noopener noreferrer" target="_blank">
              {project.repoFullName}
              <span className="visually-hidden"> (opens on GitHub in a new tab)</span>
            </a>
          </h1>
          <p className={styles.big}>{verdict}</p>
          <p className={styles.verdictLead}>
            {lastDone && (
              <>
                {firstEvent && `${firstEvent.title}. `}
                {plural(lastDone.breakingCount, "line stops", "lines stop")} working
                {findings > 0 && `, and Breakdate can fix ${lastDone.fixableCount} of ${plural(findings, "finding", "findings")}`}.{" "}
              </>
            )}
          </p>
          <div className={styles.actions}>
            {canFix && findings > 0 && (
              <ButtonLink href={`/app/projects/${project.id}/fix`} variant={lastDone && lastDone.fixableCount > 0 ? "primary" : "secondary"}>
                Prepare fix
              </ButtonLink>
            )}
            {!appGone && (
              <form method="post" action={`/api/projects/${project.id}/scan`}>
                <SubmitButton variant="secondary" pendingLabel="Scanning...">
                  Scan now
                </SubmitButton>
              </form>
            )}
            {(state === "no-access" || state === "error" || state === "scanning") && <StateBadge state={state} />}
          </div>
          <p className={styles.scanNote}>
            {project.private ? "Private repo" : "Public repo"}. Last scan {when(project.lastScanAt)}
            {lastDone?.commitSha ? (
              <>
                {" "}
                of commit <span className={styles.mono}>{lastDone.commitSha.slice(0, 7)}</span>
              </>
            ) : null}
            {project.defaultBranch ? (
              <>
                {" "}
                on <span className={styles.mono}>{project.defaultBranch}</span>
              </>
            ) : null}
            {lastDone ? `, ${plural(lastDone.filesScanned, "file", "files")}` : ""}. Next one within a week.
          </p>
        </div>
        {lastDone?.earliestDate && (
          <Countdown
            className={styles.leaf}
            variant="leaf"
            date={lastDone.earliestDate}
            today={today}
            caption={firstEvent?.title ?? "First break"}
            confidence={firstEvent?.confidence}
            sourceUrl={firstEvent?.sources[0]?.url}
          />
        )}
      </div>

      <PageMessages params={query} />

      {pausedReason && (
        <Callout tone="warning" title="Paused: over your plan">
          <p>{pausedReason}</p>
          <p>
            <Link href="/app/billing">See plans and upgrade</Link>
          </p>
        </Callout>
      )}
      {appGone && (
        <Callout tone="warning" title="The Breakdate GitHub App no longer has access to this repo.">
          <p>Weekly scans and fix pull requests are paused. Give the app access to the repo again on GitHub, and this project picks up where it left off.</p>
        </Callout>
      )}
      {project.installationId && access === "no-access" && (
        <Callout tone="warning" title="GitHub no longer lists this repo for your account.">
          <p>
            Before every scan and fix, Breakdate asks GitHub, with your own sign-in, whether you can still open the repo. The last answer was no, so{" "}
            {project.private ? "scans, email alerts and fix pull requests are paused" : "fix pull requests are paused. The public repo is still scanned through GitHub's public API"}.
          </p>
          <p>
            If you should have access, ask an owner of {project.repoFullName.split("/")[0]} to add you back, then <a href="/api/github/setup">refresh your GitHub access</a> and
            use Scan now.
          </p>
        </Callout>
      )}
      {project.installationId && access === "signin-again" && (
        <Callout tone="warning" title="GitHub needs you to sign in again.">
          <p>Breakdate checks with your own GitHub sign-in that you can still open this repo before every scan. Your sign-in has expired, so scans are paused.</p>
          <p>
            <a href={`/api/auth/login?returnTo=${encodeURIComponent(`/app/projects/${project.id}`)}`}>Sign in with GitHub again</a>
          </p>
        </Callout>
      )}
      {!project.installationId && !project.private && (
        <Callout tone="info" title="Scanned without the GitHub App.">
          <p>This public repo is scanned through GitHub&apos;s public API. Give the app access to it again to open fix pull requests.</p>
        </Callout>
      )}
      {latest?.status === "error" && latest.error && (
        <Callout tone="danger" role="alert" title={`The last scan, on ${when(latest.createdAt)}, did not finish.`}>
          <p>{latest.error}</p>
          {lastDone && <p>The results below are from the scan on {when(lastDone.createdAt)}.</p>}
        </Callout>
      )}
      {scannedWithOldData(lastDone) && (
        <Callout tone="info">
          <p>This scan used an older copy of the Breakdate dataset. Scan again to check against the newest dates.</p>
        </Callout>
      )}

      <section aria-labelledby="findings-title" className={styles.group}>
        <h2 id="findings-title">Lines to change</h2>
        {lastDone?.result ? (
          <FindingsList result={lastDone.result} today={today} repoUrl={repoUrl} commitSha={lastDone.commitSha} />
        ) : state === "scanning" ? (
          <p className="muted">The first scan is running. Refresh this page in a minute.</p>
        ) : (
          <p className="muted">No finished scan yet. Use Scan now.</p>
        )}
      </section>

      <section aria-labelledby="prs-title" className={styles.group}>
        <h2 id="prs-title">Fix pull requests</h2>
        {fixPrs.length ? (
          <FixPrList prs={fixPrs} />
        ) : (
          <p className="muted">
            None yet. Prepare fix shows the exact changes first. Breakdate opens a pull request only after you click the button, and never pushes to{" "}
            {project.defaultBranch ? <span className={styles.mono}>{project.defaultBranch}</span> : "your default branch"}.
          </p>
        )}
      </section>

      <div className={styles.settings}>
      <section aria-labelledby="alerts-title" className={styles.group} id="alerts">
        <h2 id="alerts-title">Email alerts</h2>
        <p className="muted">
          30, 7 and 1 day before the first break date, and when a scan finds new breaking lines. One email a day at most.
          {project.private ? " Private repos get alerts while your plan or Fix-now pass covers them." : ""}
        </p>
        {user.email ? (
          <form method="post" action={`/api/projects/${project.id}/alerts`} className={styles.inlineForm}>
            <p>
              {emailOn ? "On. Emails go to " : "Off. When on, emails go to "}
              <strong>{user.email}</strong>, the email on your GitHub account.
            </p>
            <input type="hidden" name="email" value={emailOn ? "off" : "on"} />
            <SubmitButton variant="secondary" pendingLabel="Saving...">
              {emailOn ? "Turn off emails" : "Turn on emails"}
            </SubmitButton>
          </form>
        ) : (
          <Callout tone="info" title="Breakdate has no email address for you.">
            <p>
              Breakdate could not read an email from your GitHub account. Sign out and sign in again, and approve the Email addresses permission if GitHub
              asks. Or set a public email in your GitHub profile settings.
            </p>
          </Callout>
        )}
      </section>

      <section aria-labelledby="client-title" className={styles.group}>
        <h2 id="client-title">Client</h2>
        <form method="post" action={`/api/projects/${project.id}/client`} className={styles.inlineForm}>
          <TextField
            id="client"
            name="client"
            label="Client name"
            hint="Projects are grouped by client on the overview. Leave empty for no client."
            defaultValue={row.clientName ?? ""}
            maxLength={CLIENT_NAME_MAX}
            autoComplete="off"
          />
          <SubmitButton variant="secondary" pendingLabel="Saving...">
            Save client
          </SubmitButton>
        </form>
      </section>

      </div>

      <details className={styles.danger}>
        <summary>Remove this project</summary>
        <form method="post" action={`/api/projects/${project.id}/remove`} className={styles.dangerBody}>
          <p>
            Breakdate stops watching the repo and deletes its scans and fix pull request records here. Nothing changes on GitHub, and open pull requests stay
            open.
          </p>
          <TextField id="confirm" name="confirm" label={`Type ${project.repoFullName} to confirm`} autoComplete="off" required spellCheck={false} />
          <div>
            <Button type="submit" variant="danger" size="sm">
              Remove project
            </Button>
          </div>
        </form>
      </details>
    </div>
  );
}
