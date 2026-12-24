// GitHub App user sign-in (OAuth web flow with state and PKCE). Owner: web-scaffold.
// Docs: https://docs.github.com/en/apps/creating-github-apps/authenticating-with-a-github-app/generating-a-user-access-token-for-a-github-app
// Nothing here logs or returns tokens in error messages.
import { SignJWT, jwtVerify } from "jose";
import { isProduction } from "@/lib/env";
import { randomToken, safeEqual } from "./crypto";
import { createHash } from "node:crypto";
import { safeReturnTo } from "./return-to";

export const GITHUB_AUTHORIZE_URL = "https://github.com/login/oauth/authorize";
export const GITHUB_TOKEN_URL = "https://github.com/login/oauth/access_token";
export const GITHUB_API_URL = "https://api.github.com";
export const USER_AGENT = "Breakdate (+https://github.com/lumooo-labs/breakdate)";

/** Short-lived cookie that carries state, the PKCE verifier and the return path. */
export const OAUTH_COOKIE = "bd_oauth";
export const OAUTH_COOKIE_MAX_AGE_SECONDS = 10 * 60;
const STATE_AUDIENCE = "breakdate:oauth-state";

export function oauthCookieOptions(maxAge: number = OAUTH_COOKIE_MAX_AGE_SECONDS) {
  return {
    httpOnly: true,
    secure: isProduction(),
    // Lax: the cookie must come back on GitHub's top-level redirect to the callback.
    sameSite: "lax" as const,
    path: "/api/auth",
    maxAge,
  };
}

export interface OAuthState {
  state: string;
  verifier: string;
  returnTo: string;
}

export function newOAuthState(returnTo: string | null | undefined): OAuthState {
  return { state: randomToken(32), verifier: randomToken(48), returnTo: safeReturnTo(returnTo) };
}

const keyOf = (secret: string) => new TextEncoder().encode(secret);

export async function sealOAuthState(s: OAuthState, secret: string, now: number = Date.now()): Promise<string> {
  const iat = Math.floor(now / 1000);
  return new SignJWT({ st: s.state, cv: s.verifier, rt: s.returnTo })
    .setProtectedHeader({ alg: "HS256", typ: "JWT" })
    .setAudience(STATE_AUDIENCE)
    .setIssuedAt(iat)
    .setExpirationTime(iat + OAUTH_COOKIE_MAX_AGE_SECONDS)
    .sign(keyOf(secret));
}

export async function openOAuthState(
  token: string | null | undefined,
  secret: string,
  now: number = Date.now(),
): Promise<OAuthState | null> {
  if (!token || token.length > 4096) return null;
  try {
    const { payload } = await jwtVerify(token, keyOf(secret), {
      algorithms: ["HS256"],
      audience: STATE_AUDIENCE,
      currentDate: new Date(now),
    });
    const { st, cv, rt } = payload as { st?: unknown; cv?: unknown; rt?: unknown };
    if (typeof st !== "string" || typeof cv !== "string" || typeof rt !== "string") return null;
    return { state: st, verifier: cv, returnTo: safeReturnTo(rt) };
  } catch {
    return null;
  }
}

/** True only when the cookie opened and the state GitHub sent back matches it exactly. */
export function stateMatches(expected: OAuthState | null, received: string | null | undefined): boolean {
  if (!expected || typeof received !== "string" || received.length === 0) return false;
  return safeEqual(expected.state, received);
}

/** PKCE S256 code challenge for a verifier. */
export function pkceChallenge(verifier: string): string {
  return createHash("sha256").update(verifier, "ascii").digest("base64url");
}

export function authorizeUrl(opts: { clientId: string; redirectUri: string; state: string; verifier: string }): string {
  const url = new URL(GITHUB_AUTHORIZE_URL);
  url.searchParams.set("client_id", opts.clientId);
  url.searchParams.set("redirect_uri", opts.redirectUri);
  url.searchParams.set("state", opts.state);
  url.searchParams.set("code_challenge", pkceChallenge(opts.verifier));
  url.searchParams.set("code_challenge_method", "S256");
  url.searchParams.set("allow_signup", "true");
  return url.toString();
}

export interface GitHubTokens {
  accessToken: string;
  /** Null when the GitHub App does not use expiring user tokens. */
  accessTokenExpiresAt: Date | null;
  refreshToken: string | null;
  refreshTokenExpiresAt: Date | null;
}

export interface GitHubUser {
  id: number;
  login: string;
  avatar_url: string | null;
  email: string | null;
}

export type OAuthErrorCode = "exchange-failed" | "refresh-failed" | "user-failed";

export class OAuthError extends Error {
  constructor(
    public readonly code: OAuthErrorCode,
    message: string,
  ) {
    super(message);
    this.name = "OAuthError";
  }
}

export interface HttpDeps {
  fetch?: typeof fetch;
  now?: () => number;
}

async function tokenRequest(
  body: Record<string, string>,
  code: OAuthErrorCode,
  deps: HttpDeps,
): Promise<GitHubTokens> {
  const doFetch = deps.fetch ?? fetch;
  const now = (deps.now ?? Date.now)();
  let res: Response;
  try {
    res = await doFetch(GITHUB_TOKEN_URL, {
      method: "POST",
      headers: { Accept: "application/json", "Content-Type": "application/json", "User-Agent": USER_AGENT },
      body: JSON.stringify(body),
      cache: "no-store",
    });
  } catch {
    throw new OAuthError(code, "Could not reach GitHub.");
  }
  let data: Record<string, unknown>;
  try {
    data = (await res.json()) as Record<string, unknown>;
  } catch {
    throw new OAuthError(code, `GitHub answered ${res.status} without JSON.`);
  }
  if (!res.ok || typeof data.error === "string" || typeof data.access_token !== "string") {
    const reason = typeof data.error === "string" ? data.error.replace(/[^a-z_]/gi, "").slice(0, 64) : `status ${res.status}`;
    throw new OAuthError(code, `GitHub refused the token request (${reason}).`);
  }
  const secs = (v: unknown) => (typeof v === "number" && v > 0 ? new Date(now + v * 1000) : null);
  return {
    accessToken: data.access_token,
    accessTokenExpiresAt: secs(data.expires_in),
    refreshToken: typeof data.refresh_token === "string" && data.refresh_token ? data.refresh_token : null,
    refreshTokenExpiresAt: secs(data.refresh_token_expires_in),
  };
}

/** Swap the ?code from the callback for a user token. */
export function exchangeCode(
  opts: { clientId: string; clientSecret: string; code: string; redirectUri: string; verifier: string },
  deps: HttpDeps = {},
): Promise<GitHubTokens> {
  return tokenRequest(
    {
      client_id: opts.clientId,
      client_secret: opts.clientSecret,
      code: opts.code,
      redirect_uri: opts.redirectUri,
      code_verifier: opts.verifier,
    },
    "exchange-failed",
    deps,
  );
}

/** Use a refresh token to get a new user token (GitHub refresh tokens work once). */
export function refreshAccessToken(
  opts: { clientId: string; clientSecret: string; refreshToken: string },
  deps: HttpDeps = {},
): Promise<GitHubTokens> {
  return tokenRequest(
    {
      client_id: opts.clientId,
      client_secret: opts.clientSecret,
      grant_type: "refresh_token",
      refresh_token: opts.refreshToken,
    },
    "refresh-failed",
    deps,
  );
}

/** GET /user with the user's token. */
export async function fetchGitHubUser(accessToken: string, deps: HttpDeps = {}): Promise<GitHubUser> {
  const doFetch = deps.fetch ?? fetch;
  let res: Response;
  try {
    res = await doFetch(`${GITHUB_API_URL}/user`, {
      headers: {
        Accept: "application/vnd.github+json",
        Authorization: `Bearer ${accessToken}`,
        "X-GitHub-Api-Version": "2022-11-28",
        "User-Agent": USER_AGENT,
      },
      cache: "no-store",
    });
  } catch {
    throw new OAuthError("user-failed", "Could not reach GitHub.");
  }
  if (!res.ok) throw new OAuthError("user-failed", `GitHub answered ${res.status} for /user.`);
  const data = (await res.json().catch(() => null)) as Record<string, unknown> | null;
  if (!data || typeof data.id !== "number" || typeof data.login !== "string") {
    throw new OAuthError("user-failed", "GitHub sent an unexpected /user response.");
  }
  const publicEmail = typeof data.email === "string" && data.email ? data.email : null;
  return {
    id: data.id,
    login: data.login,
    avatar_url: typeof data.avatar_url === "string" ? data.avatar_url : null,
    // No public email: ask for the primary verified address (needs the app's "Email addresses: read"
    // permission). Without that permission GitHub refuses, and the user simply gets no dashboard emails.
    email: publicEmail ?? (await fetchPrimaryEmail(accessToken, doFetch)),
  };
}

/** The user's primary, verified email from GET /user/emails, or null if GitHub does not share it. Never throws. */
async function fetchPrimaryEmail(accessToken: string, doFetch: typeof fetch): Promise<string | null> {
  try {
    const res = await doFetch(`${GITHUB_API_URL}/user/emails`, {
      headers: {
        Accept: "application/vnd.github+json",
        Authorization: `Bearer ${accessToken}`,
        "X-GitHub-Api-Version": "2022-11-28",
        "User-Agent": USER_AGENT,
      },
      cache: "no-store",
    });
    if (!res.ok) {
      await res.body?.cancel().catch(() => {});
      return null;
    }
    const list = (await res.json().catch(() => null)) as unknown;
    if (!Array.isArray(list)) return null;
    for (const e of list) {
      if (e && typeof e === "object" && (e as { primary?: unknown }).primary === true && (e as { verified?: unknown }).verified === true) {
        const email = (e as { email?: unknown }).email;
        if (typeof email === "string" && email.includes("@") && email.length <= 320) return email;
      }
    }
    return null;
  } catch {
    return null;
  }
}
