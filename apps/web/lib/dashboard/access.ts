// Does the project's owner still have access to the repo on GitHub? Owner: web-dashboard.
//
// The app's installation token can read every repo the installation covers, whoever asks. So
// before Breakdate uses it for a person (a scan, a prepared fix, a fix pull request, the weekly
// rescan), it asks GitHub with that person's own user token:
//   GET /user/installations/{installation_id}/repositories
// which lists only the repos in that installation the person can open. This is the same call that
// let them add the project, so access is judged the same way every time. The repo is matched by
// its numeric id, so a renamed repo is followed and a different repo reusing the name is not.
//
// Outcomes: "ok" (with GitHub's current name and visibility), "no-access" (GitHub does not list it,
// or the installation is gone for them, in which case their stale installation link is removed too)
// and "signin-again" (no usable user token). The outcome is stored in project_access for the pages.
import "server-only";
import { and, eq, inArray } from "drizzle-orm";
import { getUserToken } from "@/lib/auth/user";
import { getDb } from "@/lib/db";
import { projectAccess, projects, userInstallations, type AccessStatus, type Project } from "@/lib/db/schema";
import { createGitHubClient, GitHubApiError, type GitHubClientOptions } from "@/lib/github/client";
import type { GhRepo } from "@/lib/github/types";
import type { AccessibleRepo } from "./installations";

/** Most pages of 100 repos read to find one repo in an installation. */
export const ACCESS_MAX_PAGES = 30;

export interface AccessDeps extends GitHubClientOptions {
  /** The owner's GitHub user token. Default: lib/auth getUserToken (refreshes it when needed). */
  userToken?: (userId: string) => Promise<string | null>;
}

export type AccessResult = { ok: true; repo: AccessibleRepo } | { ok: false; status: Exclude<AccessStatus, "ok"> };

function toRepo(r: GhRepo): AccessibleRepo {
  return {
    id: r.id,
    fullName: r.full_name,
    private: Boolean(r.private),
    defaultBranch: typeof r.default_branch === "string" ? r.default_branch : null,
    archived: Boolean(r.archived),
  };
}

/** A 403 that is GitHub's rate limit, not a refusal. */
function isRateLimit(err: GitHubApiError): boolean {
  return err.status === 429 || (err.status === 403 && /rate limit/i.test(err.githubMessage ?? ""));
}

/**
 * Find one repo, by id (or by name for old rows without an id), among the repos the user token can
 * open in this installation. Null when it is not there. Throws GitHubApiError (401, 403, 404, ...).
 */
export async function findRepoForUser(
  userToken: string,
  installationId: number,
  match: { repoId: number | null; fullName: string },
  opts: GitHubClientOptions = {},
): Promise<AccessibleRepo | null> {
  const client = createGitHubClient(userToken, opts);
  const name = match.fullName.toLowerCase();
  for (let page = 1; page <= ACCESS_MAX_PAGES; page++) {
    const data = await client.request<{ repositories?: unknown; total_count?: unknown }>(
      "GET",
      `/user/installations/${installationId}/repositories?per_page=100&page=${page}`,
    );
    const list = Array.isArray(data.repositories) ? (data.repositories as GhRepo[]) : [];
    const hit = list.find((r) =>
      typeof r?.id === "number" && typeof r.full_name === "string" && (match.repoId !== null ? r.id === match.repoId : r.full_name.toLowerCase() === name),
    );
    if (hit) return toRepo(hit);
    const total = typeof data.total_count === "number" ? data.total_count : undefined;
    if (list.length < 100 || (total !== undefined && page * 100 >= total)) break;
  }
  return null;
}

/** Store the outcome of a check for the pages. */
export async function recordAccess(projectId: string, status: AccessStatus, at: Date = new Date()): Promise<void> {
  await getDb()
    .insert(projectAccess)
    .values({ projectId, status, checkedAt: at })
    .onConflictDoUpdate({ target: projectAccess.projectId, set: { status, checkedAt: at } });
}

/** The last stored outcome for each project, or nothing for projects never checked. */
export async function accessStatuses(projectIds: string[]): Promise<Map<string, AccessStatus>> {
  if (projectIds.length === 0) return new Map();
  const rows = await getDb()
    .select({ projectId: projectAccess.projectId, status: projectAccess.status })
    .from(projectAccess)
    .where(inArray(projectAccess.projectId, projectIds));
  return new Map(rows.map((r) => [r.projectId, r.status]));
}

/**
 * Check, with the owner's own token, that they can still open this project's repo through its
 * installation. Throws only for passing problems (GitHub down, rate limited): callers show
 * "try again later" and change nothing. Requires project.installationId.
 */
export async function verifyProjectAccess(
  project: Pick<Project, "id" | "userId" | "installationId" | "repoId" | "repoFullName">,
  deps: AccessDeps = {},
): Promise<AccessResult> {
  const installationId = project.installationId;
  if (!installationId) return { ok: false, status: "no-access" };
  const token = await (deps.userToken ?? getUserToken)(project.userId);
  if (!token) {
    await recordAccess(project.id, "signin-again");
    return { ok: false, status: "signin-again" };
  }
  let repo: AccessibleRepo | null;
  try {
    repo = await findRepoForUser(token, installationId, { repoId: project.repoId, fullName: project.repoFullName }, deps);
  } catch (err) {
    if (!(err instanceof GitHubApiError) || isRateLimit(err) || err.status >= 500) throw err;
    if (err.status === 401) {
      await recordAccess(project.id, "signin-again");
      return { ok: false, status: "signin-again" };
    }
    if (err.status === 403 || err.status === 404) {
      // GitHub no longer lets this person use the installation at all: drop the stale link.
      await getDb()
        .delete(userInstallations)
        .where(and(eq(userInstallations.userId, project.userId), eq(userInstallations.installationId, installationId)));
      await recordAccess(project.id, "no-access");
      return { ok: false, status: "no-access" };
    }
    throw err;
  }
  if (!repo) {
    await recordAccess(project.id, "no-access");
    return { ok: false, status: "no-access" };
  }
  if (project.repoId === null) {
    // Old row without an id: remember it, so from now on the repo is matched by id.
    await getDb().update(projects).set({ repoId: repo.id }).where(eq(projects.id, project.id));
  }
  await recordAccess(project.id, "ok");
  return { ok: true, repo };
}
