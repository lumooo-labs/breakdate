import { SignJWT } from "jose";
import { describe, expect, it } from "vitest";
import { createSessionToken, SESSION_MAX_AGE_SECONDS, sessionCookieName, sessionCookieOptions, verifySessionToken } from "./session";

const secret = "test-secret-that-is-at-least-32-characters-long";
const user = { userId: "7d0c2d4e-0000-4000-8000-000000000001", login: "octocat" };

describe("session cookie signing", () => {
  it("round-trips the user id and login", async () => {
    const token = await createSessionToken(user, secret);
    const s = await verifySessionToken(token, secret);
    expect(s?.userId).toBe(user.userId);
    expect(s?.login).toBe("octocat");
    expect(s!.expiresAt - s!.issuedAt).toBe(SESSION_MAX_AGE_SECONDS);
  });

  it("carries the session version, and reads tokens without one as version 0", async () => {
    const v3 = await verifySessionToken(await createSessionToken({ ...user, version: 3 }, secret), secret);
    expect(v3?.version).toBe(3);
    expect((await verifySessionToken(await createSessionToken(user, secret), secret))?.version).toBe(0);
    const key = new TextEncoder().encode(secret);
    const sign = (claims: Record<string, unknown>) =>
      new SignJWT(claims)
        .setProtectedHeader({ alg: "HS256" })
        .setSubject(user.userId)
        .setIssuer("breakdate")
        .setAudience("breakdate:session")
        .setIssuedAt()
        .setExpirationTime("1h")
        .sign(key);
    expect((await verifySessionToken(await sign({ login: "x" }), secret))?.version).toBe(0);
    for (const sv of ["1", -1, 1.5, null]) {
      expect(await verifySessionToken(await sign({ login: "x", sv }), secret)).toBeNull();
    }
  });

  it("rejects a token signed with another secret", async () => {
    const token = await createSessionToken(user, secret);
    expect(await verifySessionToken(token, "another-secret-that-is-also-32-characters!")).toBeNull();
  });

  it("rejects a tampered token", async () => {
    const token = await createSessionToken(user, secret);
    const [h, p, s] = token.split(".");
    const payload = JSON.parse(Buffer.from(p!, "base64url").toString());
    payload.sub = "someone-else";
    const forged = [h, Buffer.from(JSON.stringify(payload)).toString("base64url"), s].join(".");
    expect(await verifySessionToken(forged, secret)).toBeNull();
    expect(await verifySessionToken(token.slice(0, -2) + "xx", secret)).toBeNull();
  });

  it("rejects an expired token and accepts it just before expiry", async () => {
    const now = Date.UTC(2026, 11, 22);
    const token = await createSessionToken(user, secret, now);
    const justBefore = now + (SESSION_MAX_AGE_SECONDS - 60) * 1000;
    const after = now + (SESSION_MAX_AGE_SECONDS + 60) * 1000;
    expect(await verifySessionToken(token, secret, justBefore)).not.toBeNull();
    expect(await verifySessionToken(token, secret, after)).toBeNull();
  });

  it("rejects tokens for another purpose, alg none and junk", async () => {
    const key = new TextEncoder().encode(secret);
    const otherAudience = await new SignJWT({ login: "x" })
      .setProtectedHeader({ alg: "HS256" })
      .setSubject("u")
      .setIssuer("breakdate")
      .setAudience("breakdate:oauth-state")
      .setIssuedAt()
      .setExpirationTime("1h")
      .sign(key);
    expect(await verifySessionToken(otherAudience, secret)).toBeNull();
    const none =
      Buffer.from(JSON.stringify({ alg: "none", typ: "JWT" })).toString("base64url") +
      "." +
      Buffer.from(JSON.stringify({ sub: "u", login: "x", iss: "breakdate", aud: "breakdate:session" })).toString("base64url") +
      ".";
    expect(await verifySessionToken(none, secret)).toBeNull();
    for (const junk of [null, undefined, "", "a.b.c", "x".repeat(5000)]) {
      expect(await verifySessionToken(junk, secret)).toBeNull();
    }
  });

  it("uses safe cookie settings", () => {
    const opts = sessionCookieOptions();
    expect(opts).toMatchObject({ httpOnly: true, sameSite: "lax", path: "/", maxAge: SESSION_MAX_AGE_SECONDS });
    // Tests do not run in production, so no __Host- prefix and no Secure flag here.
    expect(sessionCookieName()).toBe("bd_session");
    expect(opts.secure).toBe(false);
  });
});
