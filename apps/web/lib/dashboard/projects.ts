// Dashboard projects and clients. Every function takes the signed-in user's id and scopes every
// query to it, so an id from the URL or a form can never reach another account's rows.
// Owner: web-dashboard.
import "server-only";
import { and, eq, or, sql } from "drizzle-orm";
import { attachFixNowRepo } from "@/lib/billing/fixnow";
import { canAddProject } from "@/lib/billing/limits";
import { getDb } from "@/lib/db";
import { clients, projects, type Client, type Project } from "@/lib/db/schema";
import type { GitHubClientOptions } from "@/lib/github/client";
import { count } from "@/lib/metrics";
import { listReposForUser, userCanUseInstallation, type AccessibleRepo } from "./installations";
import { LeaseBusyError, withLease } from "./locks";
import type { DashboardError } from "./messages";

export const CLIENT_NAME_MAX = 80;

/** The project if this user owns it, else null. */
export async function getProjectForUser(userId: string, projectId: string): Promise<Project | null> {
  const [row] = await getDb()
    .select()
    .from(projects)
    .where(and(eq(projects.id, projectId), eq(projects.userId, userId)))
    .limit(1);
  return row ?? null;
}

/** Trim and collapse spaces. Empty means "no client". Null means too long. */
export function cleanClientName(raw: string | undefined | null): string | "" | null {
  const name = (raw ?? "").replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim();
  if (name.length > CLIENT_NAME_MAX) return null;
  return name;
}

/** The user's client with this name, created if new. Names are matched case-insensitively. */
export async function findOrCreateClient(userId: string, name: string): Promise<Client> {
  const db = getDb();
  const [found] = await db
    .select()
    .from(clients)
    .where(and(eq(clients.userId, userId), sql`lower(${clients.name}) = lower(${name})`))
    .limit(1);
  if (found) return found;
  const [created] = await db.insert(clients).values({ userId, name }).onConflictDoNothing().returning();
  if (created) return created;
  const [again] = await db.select().from(clients).where(and(eq(clients.userId, userId), eq(clients.name, name))).limit(1);
  if (!again) throw new Error("Could not save the client.");
  return again;
}

export async function listClients(userId: string): Promise<Client[]> {
  return getDb().select().from(clients).where(eq(clients.userId, userId)).orderBy(clients.name);
}

export type AddProjectResult =
  | { ok: true; project: Project }
  | { ok: false; error: DashboardError; status: number; reason?: string; projectId?: string };

export interface AddProjectInput {
  installationId: number;
  repoId: number;
  clientName?: string;
}

export interface AddProjectDeps extends GitHubClientOptions {
  /** The user's GitHub token. Null means they must sign in again. */
  userToken: string | null;
}

/**
 * Add a repo the user can access through one of their installations.
 * Facts about the repo (name, visibility, default branch) come from GitHub, never from the form.
 * Plan limits come from lib/billing/limits.ts. The limit check, the Fix-now attach and the insert
 * run under a per-user lease (lib/dashboard/locks.ts), so concurrent adds cannot pass the limit.
 */
export async function addProject(userId: string, input: AddProjectInput, deps: AddProjectDeps): Promise<AddProjectResult> {
  const clientName = cleanClientName(input.clientName);
  if (clientName === null) return { ok: false, error: "client-name", status: 400 };
  if (!(await userCanUseInstallation(userId, input.installationId))) return { ok: false, error: "no-installation", status: 403 };
  if (!deps.userToken) return { ok: false, error: "signin-again", status: 401 };

  let repo: AccessibleRepo | undefined;
  try {
    const repos = await listReposForUser(deps.userToken, input.installationId, deps);
    repo = repos.find((r) => r.id === input.repoId);
  } catch (err) {
    const status = (err as { status?: number }).status;
    if (status === 401) return { ok: false, error: "signin-again", status: 401 };
    if (status === 403 || status === 404) return { ok: false, error: "no-repo-access", status: 403 };
    return { ok: false, error: "github", status: 502 };
  }
  if (!repo) return { ok: false, error: "no-repo-access", status: 403 };
  const found = repo;

  // From here to the insert, one add at a time per user: the plan limit counts the user's projects,
  // so parallel requests must not all count before any of them inserts. GitHub calls stay above.
  try {
    return await withLease(`add-project:${userId}`, () => insertProject(userId, input, found, clientName));
  } catch (err) {
    if (err instanceof LeaseBusyError) return { ok: false, error: "busy", status: 409 };
    throw err;
  }
}

async function insertProject(userId: string, input: AddProjectInput, repo: AccessibleRepo, clientName: string): Promise<AddProjectResult> {
  const db = getDb();
  const [existing] = await db
    .select({ id: projects.id })
    .from(projects)
    .where(and(eq(projects.userId, userId), or(eq(projects.repoId, repo.id), eq(projects.repoFullName, repo.fullName))))
    .limit(1);
  if (existing) return { ok: false, error: "already-added", status: 409, projectId: existing.id };

  const limit = await canAddProject(userId, { private: repo.private, repoFullName: repo.fullName });
  if (!limit.ok) return { ok: false, error: repo.private ? "plan-private" : "plan-limit", status: 402, reason: limit.reason };
  if (limit.fixNowPurchaseId) {
    // A Fix-now pass covers this private repo: name the repo on the pass before adding it.
    const attached = await attachFixNowRepo(userId, limit.fixNowPurchaseId, repo.fullName);
    if (!attached.ok) return { ok: false, error: "plan-private", status: 402, reason: attached.reason };
  }

  const client = clientName ? await findOrCreateClient(userId, clientName) : null;
  const [project] = await db
    .insert(projects)
    .values({
      userId,
      installationId: input.installationId,
      repoFullName: repo.fullName,
      repoId: repo.id,
      private: repo.private,
      clientId: client?.id ?? null,
      defaultBranch: repo.defaultBranch,
    })
    .onConflictDoNothing()
    .returning();
  if (!project) return { ok: false, error: "already-added", status: 409 };
  await count("project_added");
  return { ok: true, project };
}

/** Delete a project the user owns (its scans and fix pull request records go with it). */
export async function removeProject(userId: string, projectId: string): Promise<boolean> {
  const rows = await getDb()
    .delete(projects)
    .where(and(eq(projects.id, projectId), eq(projects.userId, userId)))
    .returning({ id: projects.id });
  return rows.length > 0;
}

/** Set or clear the client of a project the user owns. */
export async function setProjectClient(userId: string, projectId: string, rawName: string): Promise<"ok" | "not-found" | "client-name"> {
  const name = cleanClientName(rawName);
  if (name === null) return "client-name";
  const project = await getProjectForUser(userId, projectId);
  if (!project) return "not-found";
  const client = name ? await findOrCreateClient(userId, name) : null;
  await getDb()
    .update(projects)
    .set({ clientId: client?.id ?? null })
    .where(and(eq(projects.id, project.id), eq(projects.userId, userId)));
  return "ok";
}
