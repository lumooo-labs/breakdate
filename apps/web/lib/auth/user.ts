// Users, their GitHub tokens, and the signed-in user. Owner: web-scaffold.
import "server-only";
import { cache } from "react";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { eq, getTableColumns, sql } from "drizzle-orm";
import { getDb } from "@/lib/db";
import { users, userTokens, type User } from "@/lib/db/schema";
import { env } from "@/lib/env";
import { decrypt, encrypt } from "./crypto";
import { refreshAccessToken, type GitHubTokens, type GitHubUser, type HttpDeps } from "./oauth";
import { DEFAULT_RETURN_TO, safeReturnTo } from "./return-to";
import { encryptionKey, sessionSecret } from "./secrets";
import { sessionCookieName, verifySessionToken, type Session } from "./session";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Refresh a user token when it has less than this left. */
export const REFRESH_MARGIN_MS = 5 * 60 * 1000;

const aad = (userId: string, kind: "access" | "refresh") => `user_tokens:${userId}:${kind}`;

/** Insert or update the user for a GitHub account. `created` is true on first sign-in. */
export async function upsertGitHubUser(gh: GitHubUser): Promise<{ user: User; created: boolean }> {
  const db = getDb();
  const rows = await db
    .insert(users)
    .values({ githubId: gh.id, login: gh.login, avatarUrl: gh.avatar_url, email: gh.email, lastSignInAt: new Date() })
    .onConflictDoUpdate({
      target: users.githubId,
      set: {
        login: gh.login,
        avatarUrl: gh.avatar_url,
        // GitHub hides email unless the user made it public: keep the one we had.
        email: sql`coalesce(excluded.email, ${users.email})`,
        updatedAt: sql`now()`,
        lastSignInAt: sql`now()`,
      },
    })
    .returning({ ...getTableColumns(users), created: sql<boolean>`(xmax = 0)` });
  const row = rows[0];
  if (!row) throw new Error("User upsert returned no row.");
  const { created, ...user } = row;
  return { user, created: Boolean(created) };
}

/** Store (or replace) a user's GitHub tokens, encrypted. */
export async function storeUserTokens(userId: string, tokens: GitHubTokens): Promise<void> {
  const key = encryptionKey();
  const values = {
    accessTokenEnc: encrypt(tokens.accessToken, key, aad(userId, "access")),
    accessTokenExpiresAt: tokens.accessTokenExpiresAt,
    refreshTokenEnc: tokens.refreshToken ? encrypt(tokens.refreshToken, key, aad(userId, "refresh")) : null,
    refreshTokenExpiresAt: tokens.refreshTokenExpiresAt,
    updatedAt: new Date(),
  };
  await getDb()
    .insert(userTokens)
    .values({ userId, ...values })
    .onConflictDoUpdate({ target: userTokens.userId, set: values });
}

/**
 * Remove a user's GitHub tokens and end all their sessions (for example when they revoke the
 * app's authorization on GitHub). They sign in again to get new ones.
 */
export async function deleteUserTokens(userId: string): Promise<void> {
  await getDb().delete(userTokens).where(eq(userTokens.userId, userId));
  await revokeSessions(userId);
}

/**
 * End every session of this user, on every device: session cookies issued before now stop
 * working. Sign out calls this. Returns false if the user does not exist.
 */
export async function revokeSessions(userId: string): Promise<boolean> {
  const rows = await getDb()
    .update(users)
    .set({ sessionVersion: sql`${users.sessionVersion} + 1`, updatedAt: sql`now()` })
    .where(eq(users.id, userId))
    .returning({ id: users.id });
  return rows.length > 0;
}

const refreshing = new Map<string, Promise<string | null>>();

/**
 * A usable GitHub user token for this user, refreshed first if it expires within 5 minutes.
 * Returns null when there is none or it cannot be refreshed: send the user to sign in again.
 * Refreshes for the same user in this process share one request (GitHub refresh tokens work once).
 */
export async function getUserToken(userId: string, deps: HttpDeps = {}): Promise<string | null> {
  const now = (deps.now ?? Date.now)();
  const [row] = await getDb().select().from(userTokens).where(eq(userTokens.userId, userId)).limit(1);
  if (!row) return null;
  const key = encryptionKey();
  const fresh = !row.accessTokenExpiresAt || row.accessTokenExpiresAt.getTime() - now > REFRESH_MARGIN_MS;
  if (fresh) {
    try {
      return decrypt(row.accessTokenEnc, key, aad(userId, "access"));
    } catch {
      return null;
    }
  }
  if (!row.refreshTokenEnc) return null;
  if (row.refreshTokenExpiresAt && row.refreshTokenExpiresAt.getTime() <= now) return null;
  const pending = refreshing.get(userId);
  if (pending) return pending;
  const job = (async () => {
    try {
      const { GITHUB_APP_CLIENT_ID: clientId, GITHUB_APP_CLIENT_SECRET: clientSecret } = env();
      if (!clientId || !clientSecret) return null;
      const refreshToken = decrypt(row.refreshTokenEnc!, key, aad(userId, "refresh"));
      const tokens = await refreshAccessToken({ clientId, clientSecret, refreshToken }, deps);
      await storeUserTokens(userId, tokens);
      return tokens.accessToken;
    } catch {
      return null;
    } finally {
      refreshing.delete(userId);
    }
  })();
  refreshing.set(userId, job);
  return job;
}

export async function getUserById(id: string): Promise<User | null> {
  const [row] = await getDb().select().from(users).where(eq(users.id, id)).limit(1);
  return row ?? null;
}

/**
 * The session and user for a session cookie value, or null when the token is missing, invalid,
 * expired, revoked (signed out since it was issued) or the user no longer exists.
 * This is the one check every reader of the session cookie should use.
 */
export async function resolveSessionToken(token: string | null | undefined): Promise<{ session: Session; user: User } | null> {
  if (!token) return null;
  let secret: string;
  try {
    secret = sessionSecret();
  } catch {
    // Misconfigured server (no SESSION_SECRET in production): nobody is signed in.
    return null;
  }
  const session = await verifySessionToken(token, secret);
  if (!session || !UUID.test(session.userId)) return null;
  const user = await getUserById(session.userId);
  if (!user || user.sessionVersion !== session.version) return null;
  return { session, user };
}

/**
 * The signed-in user for a session cookie value, or null. For route handlers that read the cookie
 * from the Request: `getSessionUser(req.cookies.get(sessionCookieName())?.value)`.
 */
export async function getSessionUser(token: string | null | undefined): Promise<User | null> {
  return (await resolveSessionToken(token))?.user ?? null;
}

const currentSession = cache(async (): Promise<{ session: Session; user: User } | null> => {
  const token = (await cookies()).get(sessionCookieName())?.value;
  return resolveSessionToken(token);
});

/**
 * The session from the request cookie, or null. Server components, actions and route handlers.
 * Checks the database too, so a signed-out (revoked) cookie gives null. If the database cannot
 * be reached, this answers null (signed out) instead of failing the page.
 */
export const getSession = cache(async (): Promise<Session | null> => {
  try {
    return (await currentSession())?.session ?? null;
  } catch {
    return null;
  }
});

/** The signed-in user (from the database), or null. */
export const getCurrentUser = cache(async (): Promise<User | null> => {
  return (await currentSession())?.user ?? null;
});

/** URL of the sign-in page that comes back to `returnTo` afterwards. */
export function signInPath(returnTo: string = DEFAULT_RETURN_TO): string {
  return `/signin?returnTo=${encodeURIComponent(safeReturnTo(returnTo))}`;
}

/**
 * The signed-in user, or a redirect to /signin. Pass the current path as returnTo, since a server
 * component cannot read its own URL. For JSON route handlers use getCurrentUser() and return 401.
 */
export async function requireUser(opts: { returnTo?: string } = {}): Promise<User> {
  const user = await getCurrentUser();
  if (!user) redirect(signInPath(opts.returnTo));
  return user;
}

/**
 * True if the user's numeric GitHub id is in ADMIN_GITHUB_IDS. Never by login: GitHub logins can
 * be renamed and then registered by someone else. False when the variable is unset or malformed.
 */
export function isAdmin(user: Pick<User, "githubId"> | null | undefined): boolean {
  if (!user) return false;
  let ids: readonly number[];
  try {
    ids = env().ADMIN_GITHUB_IDS;
  } catch {
    return false;
  }
  return Number.isSafeInteger(user.githubId) && ids.includes(user.githubId);
}
