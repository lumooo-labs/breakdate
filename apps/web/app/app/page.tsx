// /app  Dashboard overview: the first break date in one sentence, then every project on the planner
// board, grouped by client. Owner: web-dashboard.
import { formatDate } from "@breakdate/core";
import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { InstallAppCard } from "@/components/dashboard/InstallAppCard";
import { PageMessages } from "@/components/dashboard/PageMessages";
import { ProjectBoard } from "@/components/dashboard/ProjectBoard";
import styles from "@/components/dashboard/dashboard.module.css";
import { ButtonLink } from "@/components/ui/Button";
import { daysLeftText } from "@/components/ui/Countdown";
import { EmptyState } from "@/components/ui/EmptyState";
import { requireUser } from "@/lib/auth";
import { getPlan } from "@/lib/billing/limits";
import { listUserInstallations } from "@/lib/dashboard/installations";
import { overviewRedirect } from "@/lib/dashboard/links";
import { earliestAcross, groupByClient, listProjectRows, projectsUsed, safeDaysLeft, type ProjectRow } from "@/lib/dashboard/overview";
import { githubAppInstallUrl } from "@/lib/github/app";
import { utcDay } from "@/lib/metrics";

export const metadata: Metadata = { title: "Projects" };
export const dynamic = "force-dynamic";

type SearchParams = Promise<Record<string, string | string[] | undefined>>;

function installUrlOrNull(): string | null {
  try {
    return githubAppInstallUrl();
  } catch {
    return null;
  }
}

export default async function OverviewPage({ searchParams }: { searchParams: SearchParams }) {
  const params = await searchParams;
  const next = overviewRedirect(params);
  const user = await requireUser({ returnTo: next ?? "/app" });
  if (next) redirect(next);
  const today = utcDay();
  const [rows, installs, plan] = await Promise.all([listProjectRows(user.id), listUserInstallations(user.id), getPlan(user.id)]);
  const installUrl = installUrlOrNull();
  const groups = groupByClient(rows);
  const isPast = (r: ProjectRow) => (safeDaysLeft(today, r.lastDone?.earliestDate) ?? 0) < 0;
  const broken = rows.filter(isPast).length;
  const upcoming = earliestAcross(rows.filter((r) => !isPast(r)));
  const daysLeft = safeDaysLeft(today, upcoming?.date);
  const breaking = rows.reduce((n, r) => n + (r.lastDone?.breakingCount ?? 0), 0);

  return (
    <div className={`container ${styles.page}`}>
      <div className={styles.head}>
        <div className={styles.headText}>
          <h1>
            {rows.length === 0 && "Projects"}
            {rows.length > 0 && !broken && !upcoming && "No break dates found"}
            {broken > 0 && <span className={styles.sentence}>{`${broken} ${broken === 1 ? "project is" : "projects are"} broken now.`}</span>}{" "}
            {upcoming && (
              <span className={styles.sentence}>
                {upcoming.projects} {broken > 0 && "more "}
                {broken > 0 ? "" : upcoming.projects === 1 ? "project " : "projects "}
                {upcoming.projects === 1 ? "breaks" : "break"} on{" "}
                <time dateTime={upcoming.date} className={daysLeft !== null && daysLeft <= 30 ? styles.date : undefined}>
                  {formatDate(upcoming.date)}
                </time>
              </span>
            )}
          </h1>
          <p className={styles.lead}>
            {upcoming && daysLeft !== null && `${daysLeftText(daysLeft)}. `}
            {breaking > 0 && `${breaking.toLocaleString("en-US")} ${breaking === 1 ? "line" : "lines"} to fix across your projects. `}
            {projectsUsed(rows, plan)} of {plan.projects} {plan.privateRepos ? "projects" : "public repos"} used on the {plan.name} plan.
          </p>
        </div>
        {installs.length > 0 && rows.length > 0 && <ButtonLink href="/app/projects/new" variant="secondary">Add project</ButtonLink>}
      </div>

      <PageMessages params={params} />

      {installs.length === 0 && rows.length === 0 ? (
        <InstallAppCard installUrl={installUrl} hasInstallations={false} />
      ) : rows.length === 0 ? (
        <EmptyState title="No projects yet" action={<ButtonLink href="/app/projects/new">Add your first project</ButtonLink>}>
          <p>Pick a repo the Breakdate GitHub App can see. Breakdate scans it right away and shows the date it breaks, if it does.</p>
        </EmptyState>
      ) : (
        <>
          <ProjectBoard groups={groups} today={today} />

          {installs.length === 0 ? (
            <InstallAppCard installUrl={installUrl} hasInstallations={false} />
          ) : (
            installUrl && (
              <p className={styles.after}>
                Breakdate scans each project every week. Repo missing? <a href={installUrl}>Give the GitHub App access to it</a>, then{" "}
                <a href="/api/github/setup">refresh the list</a>.
              </p>
            )
          )}
        </>
      )}
    </div>
  );
}
