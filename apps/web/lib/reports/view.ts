// Load everything a report page renders. Owner: web-billing-reports.
// Used by /r/[token] (shared link) and /app/reports/preview (the owner's own view).
import "server-only";
import { getPlan } from "@/lib/billing/limits";
import { PLANS, type Plan } from "@/lib/site";
import { resolveBranding, type ReportBranding } from "./branding";
import { buildReport, type ReportData } from "./data";
import { monthLabel, recentMonths, reportPeriod } from "./period";
import { getReportSettings } from "./settings";

/** Printed on a preview for plans without client reports, so it never passes as a finished report. */
export const PREVIEW_ONLY_NOTICE = `Preview only. Client reports come with ${PLANS.care.name} and ${PLANS.agency.name}.`;

export interface LoadedReport {
  plan: Plan;
  data: ReportData;
  branding: ReportBranding;
}

export async function loadReport(opts: {
  userId: string;
  clientId: string | null;
  clientName: string | null;
  month?: string | null;
  today: string;
}): Promise<LoadedReport> {
  const [plan, settings] = await Promise.all([getPlan(opts.userId), getReportSettings(opts.userId)]);
  const data = await buildReport({
    userId: opts.userId,
    clientId: opts.clientId,
    clientName: opts.clientName,
    period: reportPeriod(opts.today, opts.month),
    today: opts.today,
  });
  return { plan, data, branding: resolveBranding(plan, settings) };
}

/** Links to the last few calendar months of the same report. */
export function monthLinks(today: string, href: (month: string) => string, n = 3) {
  return recentMonths(today, n).map((month) => ({ month, label: monthLabel(month), href: href(month) }));
}
