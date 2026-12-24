// End-to-end sign-in: login route -> GitHub (mocked) -> callback route -> database -> session.
import { randomBytes } from "node:crypto";
import { eq } from "drizzle-orm";
import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { GET as login } from "@/app/api/auth/login/route";
import { GET as callback } from "@/app/api/auth/callback/route";
import { POST as logout } from "@/app/api/auth/logout/route";
import { metricsDaily, users, userTokens } from "@/lib/db/schema";
import { resetEnvCache } from "@/lib/env";
import { useTestDb } from "@/test/helpers/db";
import { getUserToken, storeUserTokens } from "./user";
import { verifySessionToken } from "./session";

const t = useTestDb();
const SECRET = "flow-test-secret-that-is-at-least-32-chars";

function githubMock(opts: { tokenError?: boolean; user?: Record<string, unknown> } = {}) {
  return vi.fn(async (input: string | URL | Request) => {
    const url = String(input instanceof Request ? input.url : input);
    if (url === "https://github.com/login/oauth/access_token") {
      if (opts.tokenError) return Response.json({ error: "bad_verification_code" });
      return Response.json({ access_token: "ghu_access_1", expires_in: 28800, refresh_token: "ghr_refresh_1", refresh_token_expires_in: 15897600 });
    }
    if (url === "https://api.github.com/user") {
      return Response.json(opts.user ?? { id: 583231, login: "octocat", avatar_url: "https://avatars.githubusercontent.com/u/583231", email: "octo@example.com" });
    }
    return new Response("unexpected", { status: 500 });
  });
}

async function startLogin(returnTo = "/app/projects") {
  const res = await login(new NextRequest(`http://localhost:3000/api/auth/login?returnTo=${encodeURIComponent(returnTo)}`));
  const location = new URL(res.headers.get("location")!);
  const cookie = /bd_oauth=([^;]+)/.exec(res.headers.get("set-cookie") ?? "")?.[1];
  return { res, location, cookie: cookie!, state: location.searchParams.get("state")! };
}

function callbackRequest(params: Record<string, string>, cookie?: string) {
  const url = new URL("http://localhost:3000/api/auth/callback");
  for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v);
  return new NextRequest(url, { headers: cookie ? { cookie: `bd_oauth=${cookie}` } : {} });
}

beforeEach(() => {
  process.env.GITHUB_APP_CLIENT_ID = "Iv1.testclient";
  process.env.GITHUB_APP_CLIENT_SECRET = "test-client-secret";
  process.env.SESSION_SECRET = SECRET;
  process.env.ENCRYPTION_KEY = randomBytes(32).toString("base64");
  process.env.NEXT_PUBLIC_SITE_URL = "http://localhost:3000";
  resetEnvCache();
});

afterEach(() => {
  for (const k of ["GITHUB_APP_CLIENT_ID", "GITHUB_APP_CLIENT_SECRET", "SESSION_SECRET", "ENCRYPTION_KEY", "NEXT_PUBLIC_SITE_URL"]) delete process.env[k];
  resetEnvCache();
  vi.unstubAllGlobals();
});

describe("GET /api/auth/login", () => {
  it("redirects to GitHub with state and PKCE and sets a short-lived HttpOnly state cookie", async () => {
    const { res, location, cookie } = await startLogin();
    expect(res.status).toBe(302);
    expect(location.origin + location.pathname).toBe("https://github.com/login/oauth/authorize");
    expect(location.searchParams.get("client_id")).toBe("Iv1.testclient");
    expect(location.searchParams.get("redirect_uri")).toBe("http://localhost:3000/api/auth/callback");
    expect(location.searchParams.get("code_challenge_method")).toBe("S256");
    expect(cookie).toBeTruthy();
    const setCookie = res.headers.get("set-cookie")!.toLowerCase();
    expect(setCookie).toContain("httponly");
    expect(setCookie).toContain("samesite=lax");
    expect(setCookie).toContain("path=/api/auth");
  });

  it("sends people to /signin when sign-in is not configured", async () => {
    delete process.env.GITHUB_APP_CLIENT_ID;
    resetEnvCache();
    const res = await login(new NextRequest("http://localhost:3000/api/auth/login"));
    expect(res.headers.get("location")).toBe("/signin?error=not-configured");
  });
});

describe("GET /api/auth/callback", () => {
  it("creates the user, stores the token encrypted, sets the session and returns to the page", async () => {
    vi.stubGlobal("fetch", githubMock());
    const { cookie, state } = await startLogin("/app/projects?x=1");
    const res = await callback(callbackRequest({ code: "abc", state }, cookie));
    expect(res.status).toBe(303);
    expect(res.headers.get("location")).toBe("http://localhost:3000/app/projects?x=1");

    const [user] = await t.db.select().from(users);
    expect(user).toMatchObject({ githubId: 583231, login: "octocat", email: "octo@example.com" });

    const [tok] = await t.db.select().from(userTokens).where(eq(userTokens.userId, user!.id));
    expect(tok!.accessTokenEnc).not.toContain("ghu_access_1");
    expect(tok!.refreshTokenEnc).not.toContain("ghr_refresh_1");
    expect(await getUserToken(user!.id)).toBe("ghu_access_1");

    const session = /bd_session=([^;]+)/.exec(res.headers.get("set-cookie") ?? "")?.[1];
    const s = await verifySessionToken(session, SECRET);
    expect(s).toMatchObject({ userId: user!.id, login: "octocat", version: user!.sessionVersion });
    expect(res.headers.get("set-cookie")!.toLowerCase()).toContain("httponly");

    const counts = await t.db.select().from(metricsDaily);
    expect(counts.map((c) => [c.event, c.count])).toEqual([["signup", 1]]);
  });

  it("updates the same user on a second sign-in and keeps a known email", async () => {
    vi.stubGlobal("fetch", githubMock());
    let l = await startLogin();
    await callback(callbackRequest({ code: "a", state: l.state }, l.cookie));
    vi.stubGlobal("fetch", githubMock({ user: { id: 583231, login: "octocat-renamed", avatar_url: null, email: null } }));
    l = await startLogin();
    await callback(callbackRequest({ code: "b", state: l.state }, l.cookie));
    const rows = await t.db.select().from(users);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ login: "octocat-renamed", email: "octo@example.com" });
    const events = Object.fromEntries((await t.db.select().from(metricsDaily)).map((m) => [m.event, m.count]));
    expect(events).toEqual({ signup: 1, signin: 1 });
  });

  it("refuses a missing or wrong state and creates nothing", async () => {
    const f = githubMock();
    vi.stubGlobal("fetch", f);
    const { cookie, state } = await startLogin();
    for (const req of [
      callbackRequest({ code: "abc", state: state + "x" }, cookie),
      callbackRequest({ code: "abc", state }),
      callbackRequest({ code: "abc" }, cookie),
    ]) {
      const res = await callback(req);
      expect(new URL(res.headers.get("location")!, "https://breakdate.dev").searchParams.get("error")).toBe("state");
    }
    expect(f).not.toHaveBeenCalled();
    expect(await t.db.select().from(users)).toEqual([]);
  });

  it("handles a cancelled sign-in and GitHub errors", async () => {
    vi.stubGlobal("fetch", githubMock({ tokenError: true }));
    let l = await startLogin("/app/billing");
    let res = await callback(callbackRequest({ error: "access_denied", state: l.state }, l.cookie));
    let loc = new URL(res.headers.get("location")!, "https://breakdate.dev");
    expect(loc.pathname).toBe("/signin");
    expect(loc.searchParams.get("error")).toBe("denied");
    expect(loc.searchParams.get("returnTo")).toBe("/app/billing");

    l = await startLogin();
    res = await callback(callbackRequest({ code: "abc", state: l.state }, l.cookie));
    loc = new URL(res.headers.get("location")!, "https://breakdate.dev");
    expect(loc.searchParams.get("error")).toBe("github");
    expect(await t.db.select().from(users)).toEqual([]);
  });

  it("never redirects off-site, even if a returnTo was forged into the state", async () => {
    vi.stubGlobal("fetch", githubMock());
    const { cookie, state } = await startLogin("//evil.example/steal");
    const res = await callback(callbackRequest({ code: "abc", state }, cookie));
    expect(res.headers.get("location")).toBe("http://localhost:3000/app");
  });
});

describe("POST /api/auth/logout", () => {
  it("clears the session for same-site requests", async () => {
    const res = await logout(new NextRequest("http://localhost:3000/api/auth/logout", { method: "POST", headers: { "sec-fetch-site": "same-origin" } }));
    expect(res.status).toBe(303);
    expect(res.headers.get("set-cookie")).toMatch(/bd_session=;.*Max-Age=0/i);
  });

  it("refuses cross-site requests", async () => {
    const cross = await logout(new NextRequest("http://localhost:3000/api/auth/logout", { method: "POST", headers: { "sec-fetch-site": "cross-site" } }));
    expect(cross.status).toBe(403);
    const foreign = await logout(new NextRequest("http://localhost:3000/api/auth/logout", { method: "POST", headers: { origin: "https://evil.example" } }));
    expect(foreign.status).toBe(403);
    const ok = await logout(new NextRequest("http://localhost:3000/api/auth/logout", { method: "POST", headers: { origin: "http://localhost:3000" } }));
    expect(ok.status).toBe(303);
  });
});

describe("getUserToken", () => {
  async function makeUser() {
    const [u] = await t.db.insert(users).values({ githubId: 1, login: "octocat" }).returning();
    return u!;
  }

  it("returns null when there is no token", async () => {
    const u = await makeUser();
    expect(await getUserToken(u.id)).toBeNull();
  });

  it("refreshes a token that is about to expire, once, even with parallel calls", async () => {
    const u = await makeUser();
    const now = Date.UTC(2026, 11, 22, 12);
    await storeUserTokens(u.id, {
      accessToken: "ghu_old",
      accessTokenExpiresAt: new Date(now + 60_000),
      refreshToken: "ghr_old",
      refreshTokenExpiresAt: new Date(now + 86_400_000),
    });
    const f = vi.fn(async () => Response.json({ access_token: "ghu_new", expires_in: 28800, refresh_token: "ghr_new", refresh_token_expires_in: 15897600 }));
    const deps = { fetch: f as unknown as typeof fetch, now: () => now };
    const [a, b] = await Promise.all([getUserToken(u.id, deps), getUserToken(u.id, deps)]);
    expect([a, b]).toEqual(["ghu_new", "ghu_new"]);
    expect(f).toHaveBeenCalledTimes(1);
    const body = JSON.parse(String((f.mock.calls[0] as unknown as [string, RequestInit])[1].body));
    expect(body).toMatchObject({ grant_type: "refresh_token", refresh_token: "ghr_old" });
    expect(await getUserToken(u.id, deps)).toBe("ghu_new");
  });

  it("returns null when the refresh token has expired or refresh fails", async () => {
    const u = await makeUser();
    const now = Date.UTC(2026, 11, 22, 12);
    await storeUserTokens(u.id, {
      accessToken: "ghu_old",
      accessTokenExpiresAt: new Date(now - 1000),
      refreshToken: "ghr_old",
      refreshTokenExpiresAt: new Date(now - 1000),
    });
    const f = vi.fn();
    expect(await getUserToken(u.id, { fetch: f as unknown as typeof fetch, now: () => now })).toBeNull();
    expect(f).not.toHaveBeenCalled();

    await storeUserTokens(u.id, {
      accessToken: "ghu_old",
      accessTokenExpiresAt: new Date(now - 1000),
      refreshToken: "ghr_old",
      refreshTokenExpiresAt: new Date(now + 86_400_000),
    });
    const failing = vi.fn(async () => Response.json({ error: "bad_refresh_token" }));
    expect(await getUserToken(u.id, { fetch: failing as unknown as typeof fetch, now: () => now })).toBeNull();
  });
});
