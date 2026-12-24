// /app/projects/new  Pick a repo from the user's GitHub App installations and add it, with an
// optional client. Repos are listed with the user's own token, so only repos they can open on
// GitHub appear. Limits are enforced again on the server (POST /api/projects). Owner: web-dashboard.
// ?add=owner/name (from the public checker) preselects that repo, or says how to give the app
// access to it. ?preview=<id> shows the counts from "Check it first" on a private repo.
// ?plan=fixnow (from the Fix-now button, through /app/billing) says to run that check before paying.
import type { Metadata } from "next";
import Link from "next/link";
import { Fragment } from "react";
import { InstallAppCard } from "@/components/dashboard/InstallAppCard";
import { PageMessages } from "@/components/dashboard/PageMessages";
import { PreviewResult } from "@/components/dashboard/PreviewResult";
import { UpgradePath } from "@/components/dashboard/UpgradePath";
import styles from "@/components/dashboard/dashboard.module.css";
import { Badge } from "@/components/ui/Badge";
import { Button, ButtonLink } from "@/components/ui/Button";
import { Callout } from "@/components/ui/Callout";
import { Card } from "@/components/ui/Card";
import { EmptyState } from "@/components/ui/EmptyState";
import { TextField } from "@/components/ui/Field";
import { SubmitButton } from "@/components/ui/SubmitButton";
import { requireUser } from "@/lib/auth";
import { getUserToken } from "@/lib/auth/user";
import { foundingSeatsLeft } from "@/lib/billing/founding";
import { getActiveFixNowPasses, getPlan, sameRepo } from "@/lib/billing/limits";
import { isUuid } from "@/lib/dashboard/http";
import { addParam, one } from "@/lib/dashboard/links";
import { errorCode } from "@/lib/dashboard/messages";
import { getPreviewForUser } from "@/lib/dashboard/preview";
import { listReposForUser, listUserInstallations, type AccessibleRepo } from "@/lib/dashboard/installations";
import { CLIENT_NAME_MAX, listClients } from "@/lib/dashboard/projects";
import { listProjectRows, projectsUsed } from "@/lib/dashboard/overview";
import { githubAppInstallUrl } from "@/lib/github/app";
import { PLANS } from "@/lib/site";

export const metadata: Metadata = { title: "Add project" };
export const dynamic = "force-dynamic";

type SearchParams = Promise<Record<string, string | string[] | undefined>>;

function installUrlOrNull(): string | null {
  try {
    return githubAppInstallUrl();
  } catch {
    return null;
  }
}

export default async function NewProjectPage({ searchParams }: { searchParams: SearchParams }) {
  const params = await searchParams;
  const fixNowFirst = one(params.plan) === "fixnow";
  const user = await requireUser({ returnTo: fixNowFirst ? "/app/projects/new?plan=fixnow" : "/app/projects/new" });
  const previewId = one(params.preview);
  const [installs, plan, clientList, rows, token, seats, passes, preview] = await Promise.all([
    listUserInstallations(user.id),
    getPlan(user.id),
    listClients(user.id),
    listProjectRows(user.id),
    getUserToken(user.id),
    foundingSeatsLeft().catch(() => 0),
    getActiveFixNowPasses(user.id),
    isUuid(previewId) ? getPreviewForUser(user.id, previewId) : Promise.resolve(null),
  ]);
  const wanted = addParam(params);
  // A private repo is covered by Care or Agency, a Fix-now pass naming it, or a pass not yet named.
  const covered = (fullName: string) => plan.privateRepos || passes.some((p) => !p.repoFullName || sameRepo(p.repoFullName, fullName));
  const installUrl = installUrlOrNull();
  const err = errorCode(params.error);
  const used = projectsUsed(rows, plan);
  const atLimit = used >= plan.projects;
  const added = new Map(rows.map((r) => [r.project.repoId, r.project.id]));

  const lists = token
    ? await Promise.all(
        installs.map(async (inst) => {
          try {
            return { inst, repos: await listReposForUser(token, inst.id), failed: false };
          } catch {
            return { inst, repos: [] as AccessibleRepo[], failed: true };
          }
        }),
      )
    : [];
  const anyRepo = lists.some((l) => l.repos.length > 0);
  const wantedHit = wanted
    ? lists.flatMap((l) => l.repos.map((r) => ({ inst: l.inst, repo: r }))).find((x) => x.repo.fullName.toLowerCase() === wanted.toLowerCase())
    : undefined;
  const wantedOwner = wanted?.split("/")[0] ?? "";

  return (
    <div className={`container ${styles.page}`}>
      <div className={styles.head}>
        <div>
          <p className={styles.kicker}>
            <Link href="/app">Projects</Link>
          </p>
          <h1>Add a project</h1>
          <p className={styles.lead}>
            Pick a repo. Breakdate scans its default branch now and again every week. You are using {used} of {plan.projects}{" "}
            {plan.privateRepos ? "projects" : "public repos"} on the {plan.name} plan.
            {plan.privateRepos ? "" : " Private repos need Care, Agency or a Fix-now pass."}
          </p>
        </div>
      </div>

      <PageMessages params={params}>
        {(err === "plan-private" || err === "plan-limit") && <UpgradePath privateRepo={err === "plan-private"} foundingOpen={seats > 0} />}
        {err === "signin-again" && (
          <p>
            <a href={`/api/auth/login?returnTo=${encodeURIComponent("/app/projects/new")}`}>Sign in with GitHub again</a>
          </p>
        )}
      </PageMessages>

      {fixNowFirst && !preview && !plan.privateRepos && (
        <Callout tone="info" title="Fix-now: check the repo first">
          <p>
            Pick the private repo below and click its Check first button. Breakdate shows how many lines it can change before you pay. If it
            cannot change any, you do not need {PLANS.fixnow.name}.
          </p>
        </Callout>
      )}

      {preview && <PreviewResult preview={preview} />}

      {wanted && installs.length === 0 && (
        <Callout tone="info" title={`To fix ${wanted}, install the Breakdate GitHub App first.`}>
          <p>Install it on {wantedOwner} and give it access to {wanted}. GitHub sends you back here, and the repo is listed below.</p>
        </Callout>
      )}

      {wanted && token && installs.length > 0 && (
        wantedHit ? (
          added.get(wantedHit.repo.id) ? (
            <Callout tone="info" title={`${wantedHit.repo.fullName} is already in your dashboard.`}>
              <p>
                <Link href={`/app/projects/${added.get(wantedHit.repo.id)}`}>Open the project</Link> and use Prepare fix to see the changes before the pull request.
              </p>
            </Callout>
          ) : (
            <Callout tone="info" title={`${wantedHit.repo.fullName} is selected below.`}>
              <p>Click Add and scan. Then Prepare fix shows the exact changes, and Breakdate opens the pull request only when you click.</p>
            </Callout>
          )
        ) : (
          <Callout tone="warning" title={`The Breakdate GitHub App cannot see ${wanted} yet.`}>
            <p>
              To open a fix pull request, install the app on {wantedOwner} and give it access to {wanted}. GitHub sends you back here when you are done.
            </p>
            <p className="muted">
              Not an owner of {wantedOwner}? Organisation members can ask for the install on GitHub, and an owner approves it. Breakdate tells you when the
              request has been sent.
            </p>
            {installUrl && (
              <p>
                <a href={installUrl}>Give the app access on GitHub</a>
              </p>
            )}
          </Callout>
        )
      )}

      {installs.length === 0 ? (
        <InstallAppCard installUrl={installUrl} hasInstallations={false} />
      ) : !token ? (
        <Callout tone="warning" title="GitHub needs you to sign in again.">
          <p>Your GitHub sign-in has expired, so Breakdate cannot list your repos.</p>
          <p>
            <a href={`/api/auth/login?returnTo=${encodeURIComponent("/app/projects/new")}`}>Sign in with GitHub again</a>
          </p>
        </Callout>
      ) : (
        <>
          {atLimit && !err && (
            <Callout tone="warning" title={`You are using all ${plan.projects} ${plan.privateRepos ? "projects" : "public repos"} on the ${plan.name} plan.`}>
              <p>Remove a project from its page, or upgrade to watch more.</p>
              <UpgradePath foundingOpen={seats > 0} />
            </Callout>
          )}
          {!anyRepo && !lists.some((l) => l.failed) ? (
            <EmptyState
              title="The app cannot see any repos yet"
              action={installUrl ? <ButtonLink href={installUrl}>Choose repos on GitHub</ButtonLink> : undefined}
            >
              <p>Give the Breakdate GitHub App access to at least one repo, then come back and refresh this page.</p>
            </EmptyState>
          ) : (
            <form method="post" action="/api/projects" className={styles.split}>
              <fieldset className={styles.picker}>
                <legend className="visually-hidden">Repository</legend>
                {lists.map(({ inst, repos, failed }) => (
                  <fieldset key={inst.id} className={styles.account}>
                    <legend>
                      {inst.accountLogin} <span className="muted">({inst.accountType === "Organization" ? "organisation" : "personal account"})</span>
                    </legend>
                    {inst.suspended && (
                      <Callout tone="warning">
                        <p>The app is suspended on this account. Unsuspend it in the account&apos;s GitHub settings to scan these repos.</p>
                      </Callout>
                    )}
                    {failed && (
                      <Callout tone="danger" role="alert">
                        <p>GitHub did not list the repos for this account. Refresh the page in a minute.</p>
                      </Callout>
                    )}
                    {!failed && repos.length === 0 && <p className="muted">No repos are shared with the app on this account.</p>}
                    {repos.map((r) => {
                      const existing = added.get(r.id);
                      const id = `repo-${inst.id}-${r.id}`;
                      const canPreview = r.private && !existing && !inst.suspended && !covered(r.fullName);
                      return (
                        <Fragment key={r.id}>
                        <label htmlFor={id} className={styles.option}>
                          <input
                            id={id}
                            type="radio"
                            name="repo"
                            value={`${inst.id}:${r.id}`}
                            disabled={Boolean(existing) || inst.suspended}
                            defaultChecked={wantedHit?.repo.id === r.id && wantedHit.inst.id === inst.id && !existing}
                            required
                          />
                          <span className={styles.optionName}>{r.fullName}</span>
                          {existing ? (
                            <span className={styles.optionNote}>Already added</span>
                          ) : r.private && !covered(r.fullName) ? (
                            <span className={styles.optionNote}>Needs a paid plan or Fix-now</span>
                          ) : r.archived ? (
                            <span className={styles.optionNote}>Archived</span>
                          ) : null}
                          <Badge tone="neutral" mark={false}>
                            {r.private ? "Private" : "Public"}
                          </Badge>
                        </label>
                        {canPreview && (
                          <div className={styles.previewButton}>
                            <Button type="submit" variant="ghost" size="sm" formAction="/api/projects/preview" formNoValidate name="preview" value={`${inst.id}:${r.id}`}>
                              Check {r.fullName} first<span className="visually-hidden">: counts only, before you buy</span>
                            </Button>
                          </div>
                        )}
                        </Fragment>
                      );
                    })}
                  </fieldset>
                ))}
              </fieldset>

              <div className={styles.side}>
                <Card title="Details" titleLevel={2}>
                  <div className={styles.inlineForm}>
                    <TextField
                      id="client"
                      name="client"
                      label="Client"
                      optional
                      hint="Group projects by the client you look after them for. Type a new name or pick one you used before."
                      maxLength={CLIENT_NAME_MAX}
                      list="client-names"
                      autoComplete="off"
                    />
                    <datalist id="client-names">
                      {clientList.map((c) => (
                        <option key={c.id} value={c.name} />
                      ))}
                    </datalist>
                    <SubmitButton pendingLabel="Adding and scanning...">Add and scan</SubmitButton>
                    <p className="muted">The first scan downloads the repo and can take up to a minute for a large one. Breakdate keeps the results, not the code.</p>
                  </div>
                </Card>
                {installUrl && (
                  <p className="muted">
                    Repo not listed? <a href={installUrl}>Change which repos the app can see</a>, then{" "}
                    <a href="/api/github/setup">refresh your GitHub access</a>.
                  </p>
                )}
              </div>
            </form>
          )}
        </>
      )}
    </div>
  );
}
