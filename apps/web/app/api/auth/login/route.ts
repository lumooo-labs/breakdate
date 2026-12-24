// GET /api/auth/login?returnTo=/app  Start GitHub sign-in. Owner: web-scaffold.
import { NextResponse, type NextRequest } from "next/server";
import { env, features } from "@/lib/env";
import { absoluteUrl } from "@/lib/site";
import { authorizeUrl, newOAuthState, OAUTH_COOKIE, oauthCookieOptions, sealOAuthState } from "@/lib/auth/oauth";
import { sessionSecret } from "@/lib/auth/secrets";

const CALLBACK_PATH = "/api/auth/callback";

export async function GET(req: NextRequest): Promise<Response> {
  const { GITHUB_APP_CLIENT_ID: clientId, GITHUB_APP_CLIENT_SECRET: clientSecret } = env();
  if (!clientId || !clientSecret || !features.githubSignIn()) {
    return new NextResponse(null, { status: 303, headers: { Location: "/signin?error=not-configured" } });
  }
  const state = newOAuthState(req.nextUrl.searchParams.get("returnTo"));
  const sealed = await sealOAuthState(state, sessionSecret());
  const res = NextResponse.redirect(
    authorizeUrl({ clientId, redirectUri: absoluteUrl(CALLBACK_PATH), state: state.state, verifier: state.verifier }),
    302,
  );
  res.cookies.set(OAUTH_COOKIE, sealed, oauthCookieOptions());
  res.headers.set("Cache-Control", "no-store");
  return res;
}
