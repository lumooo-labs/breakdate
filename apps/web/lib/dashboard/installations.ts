// Which GitHub App installations a user can use, and the repos in them. Owner: web-dashboard.
//
// Access rule: a user may use an installation only if GitHub lists it for them in
// GET /user/installations (called with their own user token). That list is copied into
// user_installations on every sync. Repos are listed with the user's token too
// (GET /user/installations/{id}/repositories), which returns only repos the user can access,
// so an org member never sees or adds a repo they cannot open on GitHub.
import "server-only";
import { and, eq, inArray, notInArray, sql } from "drizzle-orm";
import { getDb } from "@/lib/db";
import { installations, userInstallations, type Installation } from "@/lib/db/schema";
import { createGitHubClient, getAllPages, type GitHubClientOptions } from "@/lib/github/client";
import type { GhInstallation, GhRepo } from "@/lib/github/types";

export interface InstallationInput {
  id: number;
  accountLogin: string;
  accountId: number | null;
  accountType: string;
  suspended: boolean;
}

/** Normalise an installation object from the REST API or a webhook. Null if it is unusable. */
export function toInstallationInput(raw: GhInstallation | null | undefined): InstallationInput | null {
  if (!raw || typeof raw.id !== "number" || !Number.isSafeInteger(raw.id)) return null;
  const login = typeof raw.account?.login === "string" ? raw.account.login : null;
  if (!login) return null;
  return {
    id: raw.id,
    accountLogin: login,
    accountId: typeof raw.account?.id === "number" ? raw.account.id : null,
    accountType: typeof raw.account?.type === "string" ? raw.account.type : "User",
    suspended: Boolean(raw.suspended_at),
  };
}

/** Insert or update installation rows. */
export async function upsertInstallations(rows: InstallationInput[]): Promise<void> {
  if (rows.length === 0) return;
  await getDb()
    .insert(installations)
    .values(rows)
    .onConflictDoUpdate({
      target: installations.id,
      set: {
        accountLogin: sql`excluded.account_login`,
        accountId: sql`excluded.account_id`,
        accountType: sql`excluded.account_type`,
        suspended: sql`excluded.suspended`,
        updatedAt: sql`now()`,
      },
    });
}

/**
 * Copy the user's installations from GitHub into the database: upsert each installation, link the
 * user to every one GitHub lists, and unlink the ones it no longer lists. Returns the installations.
 */
export async function syncUserInstallations(userId: string, userToken: string, opts: GitHubClientOptions = {}): Promise<InstallationInput[]> {
  const client = createGitHubClient(userToken, opts);
  const raw = await getAllPages<GhInstallation>(client, "/user/installations", "installations");
  const rows = raw.map(toInstallationInput).filter((r): r is InstallationInput => r !== null);
  await upsertInstallations(rows);
  const ids = rows.map((r) => r.id);
  const db = getDb();
  await db
    .delete(userInstallations)
    .where(ids.length ? and(eq(userInstallations.userId, userId), notInArray(userInstallations.installationId, ids)) : eq(userInstallations.userId, userId));
  if (ids.length) {
    await db
      .insert(userInstallations)
      .values(ids.map((installationId) => ({ userId, installationId })))
      .onConflictDoNothing();
  }
  return rows;
}

/** Installations the user is linked to, in account name order. */
export async function listUserInstallations(userId: string): Promise<Installation[]> {
  return getDb()
    .select({
      id: installations.id,
      accountLogin: installations.accountLogin,
      accountId: installations.accountId,
      accountType: installations.accountType,
      suspended: installations.suspended,
      createdAt: installations.createdAt,
      updatedAt: installations.updatedAt,
    })
    .from(userInstallations)
    .innerJoin(installations, eq(installations.id, userInstallations.installationId))
    .where(eq(userInstallations.userId, userId))
    .orderBy(installations.accountLogin);
}

/** True when the user is linked to this installation (from the last sync with GitHub). */
export async function userCanUseInstallation(userId: string, installationId: number): Promise<boolean> {
  const rows = await getDb()
    .select({ id: userInstallations.installationId })
    .from(userInstallations)
    .where(and(eq(userInstallations.userId, userId), eq(userInstallations.installationId, installationId)))
    .limit(1);
  return rows.length > 0;
}

/** Link a user to installations (webhook: the person who installed the app). */
export async function linkUserToInstallations(userId: string, installationIds: number[]): Promise<void> {
  if (installationIds.length === 0) return;
  const known = await getDb().select({ id: installations.id }).from(installations).where(inArray(installations.id, installationIds));
  if (known.length === 0) return;
  await getDb()
    .insert(userInstallations)
    .values(known.map((k) => ({ userId, installationId: k.id })))
    .onConflictDoNothing();
}

export interface AccessibleRepo {
  id: number;
  fullName: string;
  private: boolean;
  defaultBranch: string | null;
  archived: boolean;
}

/** Repos in one installation that this user can access on GitHub (user token). */
export async function listReposForUser(userToken: string, installationId: number, opts: GitHubClientOptions = {}): Promise<AccessibleRepo[]> {
  const client = createGitHubClient(userToken, opts);
  const raw = await getAllPages<GhRepo>(client, `/user/installations/${installationId}/repositories`, "repositories");
  return raw
    .filter((r) => typeof r?.id === "number" && typeof r.full_name === "string")
    .map((r) => ({
      id: r.id,
      fullName: r.full_name,
      private: Boolean(r.private),
      defaultBranch: typeof r.default_branch === "string" ? r.default_branch : null,
      archived: Boolean(r.archived),
    }))
    .sort((a, b) => a.fullName.localeCompare(b.fullName));
}
