// Who the terms and privacy policy are with, which law applies, and where the text comes from.
// Owner: web-offers-legal.
//
// The contracting party and the governing law come only from LEGAL_ENTITY_NAME and LEGAL_COUNTRY,
// set by the owner. Never write a company name or a country here. While either is empty, /terms and
// /privacy show LEGAL_NOT_SET in their place and DraftNotice shows its banner; with both set, it goes.
// Neither value is a secret. They are read straight from process.env (lib/env.ts lists them too, so
// .env.example stays complete), trimmed, and a value over 200 characters or with a line break counts as not set.

/** Shown in place of the party and the law while either variable is empty. */
export const LEGAL_NOT_SET = "Legal details not set yet.";

/** When the terms and privacy text last changed (ISO date). Change it with the text. */
export const LEGAL_UPDATED = "2026-12-22";

/**
 * The open-licensed policy set both pages are adapted from. Its licence (CC BY 4.0, LICENSE.md in
 * the repo, read 22 Dec 2026) asks for credit, a link to the licence and a note that the text was
 * changed: the "Adapted from" line at the end of each page does all three.
 */
export const POLICY_SOURCE = {
  name: "Basecamp open-source policies",
  url: "https://github.com/basecamp/policies",
  licence: "CC BY 4.0",
  licenceUrl: "https://creativecommons.org/licenses/by/4.0/",
} as const;

export interface LegalDetails {
  /** The registered company you contract with. */
  entity: string;
  /** The country whose law governs the terms. */
  country: string;
}

const MAX_LENGTH = 200;

function clean(raw: string | undefined): string | null {
  if (typeof raw !== "string") return null;
  const value = raw.trim();
  if (!value || value.length > MAX_LENGTH) return null;
  // eslint-disable-next-line no-control-regex
  if (/[\u0000-\u001f\u007f]/.test(value)) return null;
  return value;
}

/** Both legal details, or null while either is missing. Never throws. */
export function legalDetails(source: Record<string, string | undefined> = process.env): LegalDetails | null {
  const entity = clean(source.LEGAL_ENTITY_NAME);
  const country = clean(source.LEGAL_COUNTRY);
  return entity && country ? { entity, country } : null;
}
