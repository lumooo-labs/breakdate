// Session checks against the database: revocation on sign out, deleted users, admin by numeric id.
import { eq } from "drizzle-orm";
import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { POST as logout } from "@/app/api/auth/logout/route";
import { users } from "@/lib/db/schema";
import { resetEnvCache } from "@/lib/env";
import { useTestDb } from "@/test/helpers/db";
import { createSessionToken } from "./session";
import { deleteUserTokens, getSessionUser, isAdmin, resolveSessionToken, revokeSessions, storeUserTokens } from "./user";

const t = useTestDb();
const SECRET = "user-test-secret-that-is-at-least-32-chars";

beforeEach(() => {
  process.env.SESSION_SECRET = SECRET;
  resetEnvCache();
});
afterEach(() => {
  delete process.env.SESSION_SECRET;
  delete process.env.ADMIN_GITHUB_IDS;
  delete process.env.ADMIN_GITHUB_LOGINS;
  resetEnvCache();
});

async function makeUser(githubId = 583231, login = "octocat") {
  const [u] = await t.db.insert(users).values({ githubId, login }).returning();
  return u!;
}

const tokenFor = (u: { id: string; login: string; sessionVersion: number }) =>
  createSessionToken({ userId: u.id, login: u.login, version: u.sessionVersion }, SECRET);

describe("resolveSessionToken", () => {
  it("accepts a fresh token and returns the user", async () => {
    const u = await makeUser();
    const r = await resolveSessionToken(await tokenFor(u));
    expect(r?.user.id).toBe(u.id);
    expect(r?.session.version).toBe(0);
    expect((await getSessionUser(await tokenFor(u)))?.login).toBe("octocat");
  });

  it("refuses a copied token after the user signs out, on every device", async () => {
    const u = await makeUser();
    const stolen = await tokenFor(u);
    expect(await revokeSessions(u.id)).toBe(true);
    expect(await resolveSessionToken(stolen)).toBeNull();
    const [fresh] = await t.db.select().from(users).where(eq(users.id, u.id));
    expect(fresh!.sessionVersion).toBe(1);
    expect(await getSessionUser(await tokenFor(fresh!))).not.toBeNull();
  });

  it("refuses tokens for deleted users, other secrets, bad ids and nothing", async () => {
    const u = await makeUser();
    const token = await tokenFor(u);
    expect(await resolveSessionToken(await createSessionToken({ userId: u.id, login: "x" }, "another-secret-that-is-also-32-characters!"))).toBeNull();
    expect(await resolveSessionToken(await createSessionToken({ userId: "not-a-uuid", login: "x" }, SECRET))).toBeNull();
    expect(await resolveSessionToken(undefined)).toBeNull();
    await t.db.delete(users);
    expect(await resolveSessionToken(token)).toBeNull();
    expect(await revokeSessions(u.id)).toBe(false);
  });

  it("ends sessions when the GitHub tokens are removed", async () => {
    process.env.ENCRYPTION_KEY = Buffer.alloc(32, 7).toString("base64");
    resetEnvCache();
    try {
      const u = await makeUser();
      await storeUserTokens(u.id, { accessToken: "ghu_x", accessTokenExpiresAt: null, refreshToken: null, refreshTokenExpiresAt: null });
      const token = await tokenFor(u);
      await deleteUserTokens(u.id);
      expect(await resolveSessionToken(token)).toBeNull();
    } finally {
      delete process.env.ENCRYPTION_KEY;
    }
  });
});

describe("POST /api/auth/logout", () => {
  it("revokes the signed-in user's sessions and clears the cookie", async () => {
    const u = await makeUser();
    const token = await tokenFor(u);
    const res = await logout(
      new NextRequest("http://localhost:3000/api/auth/logout", {
        method: "POST",
        headers: { "sec-fetch-site": "same-origin", cookie: `bd_session=${token}` },
      }),
    );
    expect(res.status).toBe(303);
    expect(res.headers.get("set-cookie")).toMatch(/bd_session=;.*Max-Age=0/i);
    expect(await resolveSessionToken(token)).toBeNull();
  });

  it("still clears the cookie when the database is down", async () => {
    const u = await makeUser();
    const token = await tokenFor(u);
    await t.client.exec("DROP TABLE users CASCADE");
    const res = await logout(
      new NextRequest("http://localhost:3000/api/auth/logout", {
        method: "POST",
        headers: { "sec-fetch-site": "same-origin", cookie: `bd_session=${token}` },
      }),
    );
    expect(res.status).toBe(303);
    expect(res.headers.get("set-cookie")).toMatch(/bd_session=;.*Max-Age=0/i);
  });
});

describe("isAdmin", () => {
  it("matches the numeric GitHub id, never the login", () => {
    process.env.ADMIN_GITHUB_IDS = "583231, 42";
    process.env.ADMIN_GITHUB_LOGINS = "octocat";
    resetEnvCache();
    expect(isAdmin({ githubId: 583231 })).toBe(true);
    expect(isAdmin({ githubId: 42 })).toBe(true);
    // Someone who registers a renamed admin's old login gets a new id.
    expect(isAdmin({ githubId: 99999999, login: "octocat" } as { githubId: number })).toBe(false);
    expect(isAdmin(null)).toBe(false);
  });

  it("is false for everyone when unset or malformed", () => {
    expect(isAdmin({ githubId: 583231 })).toBe(false);
    process.env.ADMIN_GITHUB_IDS = "octocat";
    resetEnvCache();
    expect(isAdmin({ githubId: 583231 })).toBe(false);
  });
});
