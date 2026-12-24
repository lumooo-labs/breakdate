import { describe, expect, it, vi } from "vitest";
import {
  authorizeUrl,
  exchangeCode,
  fetchGitHubUser,
  newOAuthState,
  OAUTH_COOKIE_MAX_AGE_SECONDS,
  OAuthError,
  oauthCookieOptions,
  openOAuthState,
  pkceChallenge,
  refreshAccessToken,
  sealOAuthState,
  stateMatches,
} from "./oauth";

const secret = "test-secret-that-is-at-least-32-characters-long";

describe("sign-in state", () => {
  it("makes a fresh random state and verifier each time", () => {
    const a = newOAuthState("/app");
    const b = newOAuthState("/app");
    expect(a.state).not.toBe(b.state);
    expect(a.verifier).not.toBe(b.verifier);
    expect(a.verifier.length).toBeGreaterThanOrEqual(43);
  });

  it("cleans the return path when the state is made", () => {
    expect(newOAuthState("https://evil.example").returnTo).toBe("/app");
    expect(newOAuthState("/app/projects/1").returnTo).toBe("/app/projects/1");
  });

  it("round-trips through the signed cookie", async () => {
    const s = newOAuthState("/app/billing");
    expect(await openOAuthState(await sealOAuthState(s, secret), secret)).toEqual(s);
  });

  it("rejects a cookie signed with another secret, tampered, or expired", async () => {
    const now = Date.UTC(2026, 11, 22, 12);
    const sealed = await sealOAuthState(newOAuthState("/app"), secret, now);
    expect(await openOAuthState(sealed, "another-secret-that-is-also-32-characters!", now)).toBeNull();
    expect(await openOAuthState(sealed.slice(0, -3) + "abc", secret, now)).toBeNull();
    expect(await openOAuthState(sealed, secret, now + (OAUTH_COOKIE_MAX_AGE_SECONDS + 30) * 1000)).toBeNull();
    expect(await openOAuthState(undefined, secret)).toBeNull();
  });

  it("matches the returned state exactly", async () => {
    const s = newOAuthState("/app");
    expect(stateMatches(s, s.state)).toBe(true);
    expect(stateMatches(s, s.state + "x")).toBe(false);
    expect(stateMatches(s, "")).toBe(false);
    expect(stateMatches(s, null)).toBe(false);
    expect(stateMatches(null, s.state)).toBe(false);
  });

  it("keeps the state cookie short-lived and scoped to /api/auth", () => {
    expect(oauthCookieOptions()).toMatchObject({ httpOnly: true, sameSite: "lax", path: "/api/auth", maxAge: 600 });
  });
});

describe("GitHub requests", () => {
  it("builds the authorize URL with state and a PKCE S256 challenge", () => {
    const url = new URL(authorizeUrl({ clientId: "Iv1.abc", redirectUri: "https://breakdate.dev/api/auth/callback", state: "st", verifier: "v".repeat(64) }));
    expect(url.origin + url.pathname).toBe("https://github.com/login/oauth/authorize");
    expect(url.searchParams.get("client_id")).toBe("Iv1.abc");
    expect(url.searchParams.get("state")).toBe("st");
    expect(url.searchParams.get("code_challenge_method")).toBe("S256");
    expect(url.searchParams.get("code_challenge")).toBe(pkceChallenge("v".repeat(64)));
  });

  it("matches the RFC 7636 PKCE example", () => {
    expect(pkceChallenge("dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk")).toBe("E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM");
  });

  it("exchanges a code and computes expiry times", async () => {
    const fetchMock = vi.fn(async () =>
      Response.json({ access_token: "ghu_a", expires_in: 28800, refresh_token: "ghr_r", refresh_token_expires_in: 15897600, token_type: "bearer" }),
    );
    const now = Date.UTC(2026, 11, 22);
    const t = await exchangeCode(
      { clientId: "c", clientSecret: "s", code: "code", redirectUri: "https://x/cb", verifier: "v" },
      { fetch: fetchMock as unknown as typeof fetch, now: () => now },
    );
    expect(t.accessToken).toBe("ghu_a");
    expect(t.accessTokenExpiresAt?.getTime()).toBe(now + 28800 * 1000);
    expect(t.refreshToken).toBe("ghr_r");
    const body = JSON.parse(String((fetchMock.mock.calls[0] as unknown as [string, RequestInit])[1].body));
    expect(body).toMatchObject({ client_id: "c", code: "code", code_verifier: "v", redirect_uri: "https://x/cb" });
  });

  it("handles tokens that never expire", async () => {
    const f = vi.fn(async () => Response.json({ access_token: "ghu_a", token_type: "bearer" }));
    const t = await exchangeCode({ clientId: "c", clientSecret: "s", code: "x", redirectUri: "r", verifier: "v" }, { fetch: f as unknown as typeof fetch });
    expect(t).toEqual({ accessToken: "ghu_a", accessTokenExpiresAt: null, refreshToken: null, refreshTokenExpiresAt: null });
  });

  it("turns GitHub errors into OAuthError without echoing the response", async () => {
    const f = vi.fn(async () => Response.json({ error: "bad_verification_code", error_description: "ghu_leak?" }));
    const err = await exchangeCode({ clientId: "c", clientSecret: "s", code: "x", redirectUri: "r", verifier: "v" }, { fetch: f as unknown as typeof fetch }).catch((e) => e);
    expect(err).toBeInstanceOf(OAuthError);
    expect(err.code).toBe("exchange-failed");
    expect(err.message).toContain("bad_verification_code");
    expect(err.message).not.toContain("ghu_leak");
    const down = vi.fn(async () => {
      throw new Error("network");
    });
    await expect(refreshAccessToken({ clientId: "c", clientSecret: "s", refreshToken: "r" }, { fetch: down as unknown as typeof fetch })).rejects.toMatchObject({ code: "refresh-failed" });
  });

  it("reads the GitHub user", async () => {
    const f = vi.fn(async () => Response.json({ id: 1, login: "octocat", avatar_url: "https://avatars.githubusercontent.com/u/1", email: null }));
    expect(await fetchGitHubUser("ghu_a", { fetch: f as unknown as typeof fetch })).toEqual({
      id: 1,
      login: "octocat",
      avatar_url: "https://avatars.githubusercontent.com/u/1",
      email: null,
    });
    const bad = vi.fn(async () => new Response("nope", { status: 401 }));
    await expect(fetchGitHubUser("x", { fetch: bad as unknown as typeof fetch })).rejects.toMatchObject({ code: "user-failed" });
  });
});
