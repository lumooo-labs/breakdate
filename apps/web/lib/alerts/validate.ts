// Input checks for the sign-up form. Owner: web-alerts. Pure, safe in tests and on the server.

/** The hidden field bots fill in. People never see it. */
export const HONEYPOT_FIELD = "website";
export const EMAIL_MAX_LENGTH = 254;

const EMAIL = /^[a-z0-9.!#$%&'*+/=?^_`{|}~-]{1,64}@(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/;
const OWNER = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,37}[A-Za-z0-9])?$/;
const NAME = /^[A-Za-z0-9._-]{1,100}$/;

/** Trimmed, lowercased address, or null when it does not look like one. */
export function normalizeEmail(input: unknown): string | null {
  if (typeof input !== "string") return null;
  const email = input.trim().toLowerCase();
  if (email.length === 0 || email.length > EMAIL_MAX_LENGTH) return null;
  if (email.includes("..") || email.startsWith(".") || email.includes(".@")) return null;
  return EMAIL.test(email) ? email : null;
}

/**
 * "owner/name" from "owner/name", "github.com/owner/name" or "https://github.com/owner/name(.git)(/...)".
 * Returns undefined for an empty value and null when it is not a GitHub repo.
 */
export function normalizeRepo(input: unknown): string | null | undefined {
  if (input === undefined || input === null) return undefined;
  if (typeof input !== "string") return null;
  let s = input.trim();
  if (s === "") return undefined;
  if (s.length > 300) return null;
  s = s.replace(/^https?:\/\//i, "").replace(/^(www\.)?github\.com\//i, "");
  s = s.replace(/[?#].*$/, "");
  const parts = s.split("/").filter(Boolean);
  if (parts.length < 2) return null;
  const owner = parts[0]!;
  const name = parts[1]!.replace(/\.git$/i, "");
  if (!OWNER.test(owner) || owner.includes("--") || !NAME.test(name) || name === "." || name === "..") return null;
  return `${owner}/${name}`;
}

export interface SubscribeFields {
  email: string;
  /** "owner/name", or null for the weekly Switch List only. */
  repo: string | null;
  /** Also send the weekly Switch List. Always true when there is no repo. */
  weekly: boolean;
}

export type FieldErrors = Partial<Record<"email" | "repo", string>>;

export const FIELD_MESSAGES = {
  email: "Enter an email address like name@example.com.",
  repo: "Enter a public GitHub repo as owner/name, or leave it empty.",
} as const;

function truthy(v: unknown): boolean {
  return v === true || v === "1" || v === "on" || v === "true" || v === "yes";
}

/** True when the honeypot field has anything in it. */
export function isBot(data: Record<string, unknown>): boolean {
  const v = data[HONEYPOT_FIELD];
  return typeof v === "string" ? v.trim() !== "" : v !== undefined && v !== null && v !== false;
}

export function parseSubscribeFields(
  data: Record<string, unknown>,
): { ok: true; value: SubscribeFields } | { ok: false; errors: FieldErrors } {
  const errors: FieldErrors = {};
  const email = normalizeEmail(data.email);
  if (!email) errors.email = FIELD_MESSAGES.email;
  const repo = normalizeRepo(data.repo);
  if (repo === null) errors.repo = FIELD_MESSAGES.repo;
  if (!email || repo === null) return { ok: false, errors };
  return { ok: true, value: { email, repo: repo ?? null, weekly: !repo || truthy(data.weekly) } };
}
