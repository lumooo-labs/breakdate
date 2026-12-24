// GET /api/auth/callback?code=...&state=...  Finish GitHub sign-in. Owner: web-scaffold.
import { NextResponse, type NextRequest } from "next/server";
import { env, features } from "@/lib/env";
import { absoluteUrl, siteUrl } from "@/lib/site";
import { count } from "@/lib/metrics";
import {
  exchangeCode,
  fetchGitHubUser,
  OAUTH_COOKIE,
  OAuthError,
  oauthCookieOptions,
  openOAuthState,
  stateMatches,
} from "@/lib/auth/oauth";
import { safeReturnTo } from "@/lib/auth/return-to";
import type { SignInError } from "@/lib/auth/signin-errors";
import { sessionSecret } from "@/lib/auth/secrets";
import { createSessionToken, sessionCookieName, sessionCookieOptions } from "@/lib/auth/session";
import { storeUserTokens, upsertGitHubUser } from "@/lib/auth/user";
import { syncUserInstallations } from "@/lib/dashboard/installations";

const CALLBACK_PATH = "/api/auth/callback";

function fail(error: SignInError, returnTo?: string): NextResponse {
  const query = new URLSearchParams({ error, ...(returnTo ? { returnTo } : {}) });
  const res = new NextResponse(null, { status: 303, headers: { Location: `/signin?${query}` } });
  res.cookies.set(OAUTH_COOKIE, "", oauthCookieOptions(0));
  res.headers.set("Cache-Control", "no-store");
  return res;
}

export async function GET(req: NextRequest): Promise<Response> {
  const params = req.nextUrl.searchParams;
  const { GITHUB_APP_CLIENT_ID: clientId, GITHUB_APP_CLIENT_SECRET: clientSecret } = env();
  if (!clientId || !clientSecret || !features.githubSignIn()) return fail("not-configured");

  const saved = await openOAuthState(req.cookies.get(OAUTH_COOKIE)?.value, sessionSecret());
  if (!stateMatches(saved, params.get("state"))) return fail("state");
  const returnTo = safeReturnTo(saved!.returnTo);

  if (params.get("error")) return fail("denied", returnTo);
  const code = params.get("code");
  if (!code || code.length > 512) return fail("github", returnTo);

  try {
    const tokens = await exchangeCode({
      clientId,
      clientSecret,
      code,
      redirectUri: absoluteUrl(CALLBACK_PATH),
      verifier: saved!.verifier,
    });
    const ghUser = await fetchGitHubUser(tokens.accessToken);
    const { user, created } = await upsertGitHubUser(ghUser);
    await storeUserTokens(user.id, tokens);
    // Refresh which app installations this user can use on every sign-in. Best effort: every
    // dashboard action also checks access live, so a failure here only delays the refresh.
    await syncUserInstallations(user.id, tokens.accessToken).catch(() => {});
    await count(created ? "signup" : "signin");

    const target = new URL(returnTo, siteUrl());
    if (target.origin !== new URL(siteUrl()).origin) return fail("server");
    const res = NextResponse.redirect(target, 303);
    res.cookies.set(OAUTH_COOKIE, "", oauthCookieOptions(0));
    res.cookies.set(
      sessionCookieName(),
      await createSessionToken({ userId: user.id, login: user.login, version: user.sessionVersion }, sessionSecret()),
      sessionCookieOptions(),
    );
    res.headers.set("Cache-Control", "no-store");
    return res;
  } catch (err) {
    if (err instanceof OAuthError) {
      console.warn(`[breakdate] sign-in failed: ${err.code}: ${err.message}`);
      return fail("github", returnTo);
    }
    console.error("[breakdate] sign-in failed:", err instanceof Error ? err.name : "unknown error");
    return fail("server", returnTo);
  }
}
