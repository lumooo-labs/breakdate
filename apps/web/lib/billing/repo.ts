// "owner/name" parsing for Fix-now passes. Owner: web-billing-reports.

const OWNER = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})$/;
const NAME = /^[A-Za-z0-9._-]{1,100}$/;

/**
 * "owner/name" from "owner/name" or a github.com link, or null if it is not a valid repo name.
 * Keeps the case as typed (GitHub names are case-insensitive; compare with sameRepo()).
 */
export function parseRepoFullName(input: unknown): string | null {
  if (typeof input !== "string") return null;
  let s = input.trim();
  if (!s || s.length > 200) return null;
  s = s.replace(/^https?:\/\/(www\.)?github\.com\//i, "").replace(/\/+$/, "").replace(/\.git$/i, "");
  const parts = s.split("/");
  if (parts.length !== 2) return null;
  const [owner, name] = parts as [string, string];
  if (!OWNER.test(owner) || !NAME.test(name) || name === "." || name === "..") return null;
  return `${owner}/${name}`;
}
