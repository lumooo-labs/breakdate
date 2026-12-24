// Signed session cookie (JWT, HS256, jose). Owner: web-scaffold.
// The cookie holds only the user id, login and session version. It is HttpOnly, SameSite=Lax,
// Secure in production, and lasts 30 days. The signature alone does not make a session valid:
// lib/auth/user.ts also checks the version against users.session_version, which sign out raises,
// so a copied cookie stops working everywhere once the user signs out.
import { SignJWT, jwtVerify } from "jose";
import { isProduction } from "@/lib/env";

export const SESSION_MAX_AGE_SECONDS = 60 * 60 * 24 * 30;
const ISSUER = "breakdate";
const AUDIENCE = "breakdate:session";

export interface Session {
  userId: string;
  login: string;
  /** users.session_version when the cookie was issued. Tokens from before versions count as 0. */
  version: number;
  /** Unix seconds */
  issuedAt: number;
  /** Unix seconds */
  expiresAt: number;
}

/** "__Host-" in production: the browser then insists on Secure, Path=/ and no Domain. */
export function sessionCookieName(): string {
  return isProduction() ? "__Host-bd_session" : "bd_session";
}

export function sessionCookieOptions(maxAge: number = SESSION_MAX_AGE_SECONDS) {
  return {
    httpOnly: true,
    secure: isProduction(),
    sameSite: "lax" as const,
    path: "/",
    maxAge,
  };
}

const keyOf = (secret: string) => new TextEncoder().encode(secret);

export async function createSessionToken(
  input: { userId: string; login: string; version?: number },
  secret: string,
  now: number = Date.now(),
): Promise<string> {
  const iat = Math.floor(now / 1000);
  return new SignJWT({ login: input.login, sv: input.version ?? 0 })
    .setProtectedHeader({ alg: "HS256", typ: "JWT" })
    .setSubject(input.userId)
    .setIssuer(ISSUER)
    .setAudience(AUDIENCE)
    .setIssuedAt(iat)
    .setExpirationTime(iat + SESSION_MAX_AGE_SECONDS)
    .sign(keyOf(secret));
}

/**
 * The session in a token, or null if it is missing, tampered with, expired or signed with another key.
 * This checks the token only. Use getSessionUser() in lib/auth/user.ts to also check it was not revoked.
 */
export async function verifySessionToken(
  token: string | null | undefined,
  secret: string,
  now: number = Date.now(),
): Promise<Session | null> {
  if (!token || token.length > 4096) return null;
  try {
    const { payload } = await jwtVerify(token, keyOf(secret), {
      algorithms: ["HS256"],
      issuer: ISSUER,
      audience: AUDIENCE,
      currentDate: new Date(now),
    });
    if (typeof payload.sub !== "string" || typeof payload.login !== "string") return null;
    if (typeof payload.iat !== "number" || typeof payload.exp !== "number") return null;
    const sv = payload.sv === undefined ? 0 : payload.sv;
    if (typeof sv !== "number" || !Number.isSafeInteger(sv) || sv < 0) return null;
    return { userId: payload.sub, login: payload.login, version: sv, issuedAt: payload.iat, expiresAt: payload.exp };
  } catch {
    return null;
  }
}
