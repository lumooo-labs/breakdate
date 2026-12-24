// Report settings: agency name (Care and Agency), logo and accent colour (Agency only).
// Owner: web-billing-reports. The plan check happens here, on the server, not in the form.
import "server-only";
import { eq } from "drizzle-orm";
import { getPlan } from "@/lib/billing/limits";
import { getDb } from "@/lib/db";
import { reportSettings, type ReportSettings } from "@/lib/db/schema";
import { accentColorSchema, agencyNameSchema, logoUrlSchema } from "./branding";

export async function getReportSettings(userId: string): Promise<ReportSettings | null> {
  const [row] = await getDb().select().from(reportSettings).where(eq(reportSettings.userId, userId)).limit(1);
  return row ?? null;
}

export type SettingsField = "agencyName" | "logoUrl" | "accentColor";

export type SaveSettingsResult =
  | { ok: true; settings: ReportSettings; ignoredWhiteLabel: boolean }
  | { ok: false; reason?: string; errors: Partial<Record<SettingsField, string>> };

/**
 * Save the settings. On Care, logo and colour in the input are ignored (and the stored ones are
 * left alone, so they come back on Agency). Free and Fix-now cannot save report settings.
 */
export async function saveReportSettings(
  userId: string,
  input: { agencyName?: unknown; logoUrl?: unknown; accentColor?: unknown },
): Promise<SaveSettingsResult> {
  const plan = await getPlan(userId);
  if (plan.clientReports === "none") {
    return { ok: false, reason: "Client reports are on the Care and Agency plans.", errors: {} };
  }
  const whiteLabel = plan.clientReports === "white-label";
  const errors: Partial<Record<SettingsField, string>> = {};

  const name = agencyNameSchema.safeParse(input.agencyName ?? null);
  if (!name.success) errors.agencyName = name.error.issues[0]?.message ?? "Check this name.";

  let logo: string | null = null;
  let accent: string | null = null;
  if (whiteLabel) {
    const l = logoUrlSchema.safeParse(input.logoUrl ?? null);
    if (l.success) logo = l.data;
    else errors.logoUrl = l.error.issues[0]?.message ?? "Check this link.";
    const a = accentColorSchema.safeParse(input.accentColor ?? null);
    if (a.success) accent = a.data;
    else errors.accentColor = a.error.issues[0]?.message ?? "Check this colour.";
  }
  if (Object.keys(errors).length > 0) return { ok: false, errors };

  const agencyName = name.success ? name.data : null;
  const set = whiteLabel ? { agencyName, logoUrl: logo, accentColor: accent, updatedAt: new Date() } : { agencyName, updatedAt: new Date() };
  const [row] = await getDb()
    .insert(reportSettings)
    .values({ userId, ...set })
    .onConflictDoUpdate({ target: reportSettings.userId, set })
    .returning();
  const ignoredWhiteLabel = !whiteLabel && Boolean(input.logoUrl || input.accentColor);
  return { ok: true, settings: row!, ignoredWhiteLabel };
}
