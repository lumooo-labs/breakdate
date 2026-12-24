// Private report link tokens. Owner: web-billing-reports.
// A token is 32 random bytes in base64url (43 characters). Only its SHA-256 hash is stored, so a
// database leak does not reveal working links, and a lost link cannot be shown again (make a new one).
import { createHash, randomBytes } from "node:crypto";

export const TOKEN_BYTES = 32;
const TOKEN_PATTERN = /^[A-Za-z0-9_-]{43}$/;

/** True if the string has the shape of a report token. Checked before any hashing or lookup. */
export function isReportTokenFormat(token: unknown): token is string {
  return typeof token === "string" && TOKEN_PATTERN.test(token);
}

/** base64url SHA-256 of the token. This is what the database stores and looks up. */
export function hashReportToken(token: string): string {
  return createHash("sha256").update(token, "utf8").digest("base64url");
}

/** A new random token and its hash. Show the token once; store only the hash. */
export function newReportToken(): { token: string; hash: string } {
  const token = randomBytes(TOKEN_BYTES).toString("base64url");
  return { token, hash: hashReportToken(token) };
}
