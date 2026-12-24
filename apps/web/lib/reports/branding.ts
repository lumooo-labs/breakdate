// How a client report is branded, decided on the server from the owner's current plan.
// Owner: web-billing-reports. Pure: no database, safe to unit test.
//
// - Agency (white-label): the agency's name, logo and accent colour. No Breakdate name anywhere.
// - Care (branded): the agency's name if set, Breakdate's look, and "Prepared with Breakdate".
//   A logo or colour saved while on Agency is kept but not shown.
// - Free and Fix-now: no client reports.
import { z } from "zod";
import type { Plan } from "@/lib/site";

export const AGENCY_NAME_MAX = 80;
export const LOGO_URL_MAX = 500;

// Letters, numbers, spaces and common punctuation. No control characters, no angle brackets.
const NAME_OK = /^[^\u0000-\u001f\u007f<>]*$/;
const HEX = /^#[0-9a-fA-F]{6}$/;

const blankToNull = (v: unknown) => (typeof v === "string" && v.trim() === "" ? null : v);

export const agencyNameSchema = z.preprocess(
  blankToNull,
  z
    .string()
    .trim()
    .max(AGENCY_NAME_MAX, `Use ${AGENCY_NAME_MAX} characters or fewer.`)
    .regex(NAME_OK, "Use letters, numbers and simple punctuation.")
    .nullable(),
);

export const logoUrlSchema = z.preprocess(
  blankToNull,
  z
    .string()
    .trim()
    .max(LOGO_URL_MAX, `Use a link of ${LOGO_URL_MAX} characters or fewer.`)
    .refine((v) => {
      try {
        const u = new URL(v);
        return u.protocol === "https:" && Boolean(u.hostname) && !u.username && !u.password;
      } catch {
        return false;
      }
    }, "Use a full https:// link to an image, for example https://example.com/logo.png.")
    .nullable(),
);

export const accentColorSchema = z.preprocess(
  blankToNull,
  z
    .string()
    .trim()
    .regex(HEX, "Use a hex colour like #1f4e8c.")
    .transform((v) => v.toLowerCase())
    .nullable(),
);

export interface ReportBranding {
  whiteLabel: boolean;
  agencyName: string | null;
  logoUrl: string | null;
  accentColor: string | null;
  /** Text colour that reads on the accent colour (black or white), when there is one. */
  onAccentColor: string | null;
  /** Care reports say "Prepared with Breakdate". White-label reports never mention Breakdate. */
  preparedWithBreakdate: boolean;
}

export interface StoredBranding {
  agencyName: string | null;
  logoUrl: string | null;
  accentColor: string | null;
}

function clean<T>(schema: z.ZodType<T>, value: unknown): T | null {
  const parsed = schema.safeParse(value);
  return parsed.success ? parsed.data : null;
}

/** Relative luminance of "#rrggbb" (WCAG 2). */
export function luminance(hex: string): number {
  const n = (i: number) => {
    const c = parseInt(hex.slice(i, i + 2), 16) / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * n(1) + 0.7152 * n(3) + 0.0722 * n(5);
}

/** "#000000" or "#ffffff", whichever has more contrast on the colour. */
export function textColorOn(hex: string): "#000000" | "#ffffff" {
  const l = luminance(hex);
  const onBlack = (l + 0.05) / 0.05;
  const onWhite = 1.05 / (l + 0.05);
  return onBlack >= onWhite ? "#000000" : "#ffffff";
}

/**
 * Branding for a report. Stored values are checked again here, so a bad value saved by older
 * code or by hand never reaches the page.
 */
export function resolveBranding(plan: Pick<Plan, "clientReports">, stored: StoredBranding | null): ReportBranding {
  const whiteLabel = plan.clientReports === "white-label";
  const agencyName = clean(agencyNameSchema, stored?.agencyName ?? null);
  const logoUrl = whiteLabel ? clean(logoUrlSchema, stored?.logoUrl ?? null) : null;
  const accentColor = whiteLabel ? clean(accentColorSchema, stored?.accentColor ?? null) : null;
  return {
    whiteLabel,
    agencyName,
    logoUrl,
    accentColor,
    onAccentColor: accentColor ? textColorOn(accentColor) : null,
    preparedWithBreakdate: !whiteLabel,
  };
}
