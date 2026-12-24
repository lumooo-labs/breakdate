// Tests only: users, sessions, installations and requests for dashboard tests. Owner: web-dashboard.
import { randomBytes } from "node:crypto";
import { NextRequest } from "next/server";
import { createSessionToken } from "@/lib/auth/session";
import { storeUserTokens } from "@/lib/auth/user";
import type { Db } from "@/lib/db";
import { installations, projects, userInstallations, users, type NewProject, type Project, type User } from "@/lib/db/schema";
import { resetEnvCache } from "@/lib/env";

export const TEST_SESSION_SECRET = "dashboard-test-secret-at-least-32-characters";
export const ORIGIN = "http://localhost:3000";

const KEYS = ["SESSION_SECRET", "ENCRYPTION_KEY", "NEXT_PUBLIC_SITE_URL", "GITHUB_APP_WEBHOOK_SECRET", "CRON_SECRET", "ADMIN_GITHUB_IDS", "GITHUB_APP_SLUG", "RESEND_API_KEY", "EMAIL_FROM"] as const;

export function setTestEnv(extra: Partial<Record<(typeof KEYS)[number], string>> = {}): void {
  process.env.SESSION_SECRET = TEST_SESSION_SECRET;
  process.env.ENCRYPTION_KEY = randomBytes(32).toString("base64");
  process.env.NEXT_PUBLIC_SITE_URL = ORIGIN;
  for (const [k, v] of Object.entries(extra)) process.env[k] = v;
  resetEnvCache();
}

export function clearTestEnv(): void {
  for (const k of KEYS) delete process.env[k];
  resetEnvCache();
}

let nextGithubId = 1000;

/** The GitHub id the next makeUser() call will use. */
export function peekNextGithubId(): number {
  return nextGithubId;
}

export async function makeUser(db: Db, login = "octocat", opts: { token?: string | null; email?: string | null } = {}): Promise<User> {
  const [u] = await db.insert(users).values({ githubId: nextGithubId++, login, email: opts.email ?? null }).returning();
  if (opts.token !== null) {
    await storeUserTokens(u!.id, { accessToken: opts.token ?? "ghu_user", accessTokenExpiresAt: null, refreshToken: null, refreshTokenExpiresAt: null });
  }
  return u!;
}

export async function makeInstallation(db: Db, id: number, login: string, linkUserIds: string[] = []): Promise<void> {
  await db.insert(installations).values({ id, accountLogin: login, accountType: "User" }).onConflictDoNothing();
  for (const userId of linkUserIds) await db.insert(userInstallations).values({ userId, installationId: id }).onConflictDoNothing();
}

export async function makeProject(db: Db, values: Partial<NewProject> & { userId: string; repoFullName: string }): Promise<Project> {
  const [p] = await db.insert(projects).values({ defaultBranch: "main", ...values }).returning();
  return p!;
}

export async function cookieFor(user: Pick<User, "id" | "login">): Promise<string> {
  return `bd_session=${await createSessionToken({ userId: user.id, login: user.login }, TEST_SESSION_SECRET)}`;
}

/** A same-origin form POST, like a browser submitting a form on this site. */
export function formPost(path: string, fields: Record<string, string>, opts: { cookie?: string; site?: string; origin?: string } = {}): NextRequest {
  const headers: Record<string, string> = { "content-type": "application/x-www-form-urlencoded", accept: "text/html" };
  if (opts.cookie) headers.cookie = opts.cookie;
  if (opts.site !== "none") headers["sec-fetch-site"] = opts.site ?? "same-origin";
  if (opts.origin) headers.origin = opts.origin;
  return new NextRequest(`${ORIGIN}${path}`, { method: "POST", headers, body: new URLSearchParams(fields).toString() });
}

/** A same-origin JSON POST. */
export function jsonPost(path: string, data: Record<string, unknown>, opts: { cookie?: string } = {}): NextRequest {
  const headers: Record<string, string> = { "content-type": "application/json", accept: "application/json", "sec-fetch-site": "same-origin" };
  if (opts.cookie) headers.cookie = opts.cookie;
  return new NextRequest(`${ORIGIN}${path}`, { method: "POST", headers, body: JSON.stringify(data) });
}

export function get(path: string, opts: { cookie?: string } = {}): NextRequest {
  return new NextRequest(`${ORIGIN}${path}`, { headers: opts.cookie ? { cookie: opts.cookie } : {} });
}

export const params = (id: string) => ({ params: Promise.resolve({ id }) });

/** Location of a redirect, relative to the site, with any #fragment. */
export function location(res: Response): string {
  const l = res.headers.get("location");
  if (!l) return "";
  // Our own redirects are paths. An absolute address would be the server's own (localhost) behind a proxy.
  if (!l.startsWith("/")) throw new Error(`redirect is not a path on this site: ${l}`);
  return l;
}
