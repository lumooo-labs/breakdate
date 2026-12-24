// Tokens for confirm and unsubscribe links. Owner: web-alerts.
// A token is 32 random bytes (base64url, 43 characters). Only its SHA-256 hash is stored, so a
// database leak cannot be turned into working links. No server secret is involved, so rotating
// SESSION_SECRET never breaks links in emails already sent.
import { randomToken, sha256 } from "@/lib/auth/crypto";

const TOKEN_SHAPE = /^[A-Za-z0-9_-]{43}$/;

export function isTokenShape(value: unknown): value is string {
  return typeof value === "string" && TOKEN_SHAPE.test(value);
}

export function hashToken(token: string): string {
  return sha256(`breakdate:alerts:${token}`);
}

export function newToken(): { token: string; hash: string } {
  const token = randomToken(32);
  return { token, hash: hashToken(token) };
}
