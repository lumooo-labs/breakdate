// "Check it first": a counts-only look at a private repo the user's plan does not cover yet, so
// they know whether Fix-now would open a pull request before they pay. Owner: web-dashboard.
//
// Same access rules as a project: the installation must be theirs, and GitHub must list the repo
// for their own token (lib/dashboard/access.ts) before the installation token reads it. The repo
// is scanned and planned in memory with @breakdate/core like a prepared fix, and only counts are
// kept: breaking lines, lines Breakdate would change, files, and manual steps. No code, no diff,
// no file names. At most PREVIEWS_PER_DAY per user in 24 hours, counted under a per-user lease.
import "server-only";
import { and, count as sqlCount, eq, gt } from "drizzle-orm";
import { isPrivateRepoCovered } from "@/lib/billing/limits";
import { getDb } from "@/lib/db";
import { repoPreviews, type RepoPreview } from "@/lib/db/schema";
import { createGitHubClient, GitHubApiError } from "@/lib/github/client";
import { getInstallationToken } from "@/lib/github/installation";
import { count, utcDay } from "@/lib/metrics";
import { findRepoForUser } from "./access";
import { planFromFiles } from "./fix";
import { userCanUseInstallation } from "./installations";
import { LeaseBusyError, withLease } from "./locks";
import type { DashboardError } from "./messages";
import { describeRepoError, downloadRepo, getRepoHead, RepoAccessError, type RepoDeps } from "./repo";
import { summarize } from "./scan";

export const PREVIEWS_PER_DAY = 5;

export type PreviewResult = { ok: true; preview: RepoPreview } | { ok: false; error: DashboardError; status: number };

export interface PreviewDeps extends Omit<RepoDeps, "userToken"> {
  /** The user's GitHub token. Null means they must sign in again. */
  token: string | null;
  today?: string;
}

/** The user's preview with this id, or null. */
export async function getPreviewForUser(userId: string, previewId: string): Promise<RepoPreview | null> {
  const [row] = await getDb()
    .select()
    .from(repoPreviews)
    .where(and(eq(repoPreviews.id, previewId), eq(repoPreviews.userId, userId)))
    .limit(1);
  return row ?? null;
}

export async function previewPrivateRepo(userId: string, input: { installationId: number; repoId: number }, deps: PreviewDeps): Promise<PreviewResult> {
  if (!(await userCanUseInstallation(userId, input.installationId))) return { ok: false, error: "no-installation", status: 403 };
  if (!deps.token) return { ok: false, error: "signin-again", status: 401 };
  const now = (deps.now ?? (() => new Date()))();

  let repo;
  try {
    repo = await findRepoForUser(deps.token, input.installationId, { repoId: input.repoId, fullName: "" }, deps);
  } catch (err) {
    const status = err instanceof GitHubApiError ? err.status : 0;
    if (status === 401) return { ok: false, error: "signin-again", status: 401 };
    if (status === 403 || status === 404) return { ok: false, error: "no-repo-access", status: 403 };
    return { ok: false, error: "github", status: 502 };
  }
  if (!repo) return { ok: false, error: "no-repo-access", status: 403 };
  // Read-only: a look before buying is not a use, so it never locks a Fix-now pass to this repo.
  if (!repo.private || (await isPrivateRepoCovered(userId, repo.fullName, now))) return { ok: false, error: "preview-not-needed", status: 409 };

  // Count and claim a slot together, one request at a time per user.
  let row: RepoPreview | undefined;
  try {
    row = await withLease(`preview:${userId}`, async () => {
      const [used] = await getDb()
        .select({ n: sqlCount() })
        .from(repoPreviews)
        .where(and(eq(repoPreviews.userId, userId), gt(repoPreviews.createdAt, new Date(now.getTime() - 86_400_000))));
      if ((used?.n ?? 0) >= PREVIEWS_PER_DAY) return undefined;
      const [inserted] = await getDb()
        .insert(repoPreviews)
        .values({ userId, installationId: input.installationId, repoId: repo.id, repoFullName: repo.fullName, status: "running", createdAt: now })
        .returning();
      return inserted;
    });
  } catch (err) {
    if (err instanceof LeaseBusyError) return { ok: false, error: "busy", status: 409 };
    throw err;
  }
  if (!row) return { ok: false, error: "preview-limit", status: 429 };

  try {
    const token = await (deps.installationToken ?? getInstallationToken)(input.installationId);
    const client = createGitHubClient(token, { fetch: deps.fetch });
    const head = await getRepoHead(client, repo.fullName);
    if (head.repoId !== repo.id) throw new RepoAccessError("repo-replaced", "Different repo.");
    const snapshot = await downloadRepo(client, head.fullName, head.headSha);
    const plan = planFromFiles(snapshot.files, deps.today ?? utcDay(now));
    const [saved] = await getDb()
      .update(repoPreviews)
      .set({
        status: "done",
        repoFullName: head.fullName,
        commitSha: head.headSha,
        breakingCount: summarize(plan.result).breakingCount,
        editCount: plan.changes.length,
        fileCount: plan.files.length,
        manualCount: plan.manual.length,
      })
      .where(eq(repoPreviews.id, row.id))
      .returning();
    await count("repo_preview");
    return { ok: true, preview: saved ?? row };
  } catch (err) {
    const { message } = describeRepoError(err);
    if (!(err instanceof Error) || (err.name !== "RepoAccessError" && err.name !== "GitHubApiError")) {
      console.error("[breakdate] preview failed:", err instanceof Error ? err.name : "unknown error");
    }
    const [saved] = await getDb().update(repoPreviews).set({ status: "error", error: message }).where(eq(repoPreviews.id, row.id)).returning();
    return { ok: true, preview: saved ?? { ...row, status: "error", error: message } };
  }
}
