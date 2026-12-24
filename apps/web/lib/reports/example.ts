// The example client report on /r/example. Owner: web-billing-reports. Pure: no database.
//
// The apps are made up: two small demo projects from Breakdate's own CLI test fixtures, copied by
// scripts/build-report-example.ts. The check is real: @breakdate/core scans their files with the
// date passed in, and dates, titles, sources and confidence labels come from @breakdate/data, the
// same way as on a customer's report. Nothing on the example is typed in by hand.
import { scan, type Finding } from "@breakdate/core";
import { DATA_AS_OF } from "@breakdate/data";
import { resolveBranding, type ReportBranding } from "./branding";
import { eventInfo, groupRisks, type ReportData, type ReportProject } from "./data";
import { EXAMPLE_APPS } from "./example-files";
import { reportPeriod } from "./period";
import { summarize } from "./summary";

export const EXAMPLE_CLIENT_NAME = "Example Client";
export const EXAMPLE_AGENCY_NAME = "Example Studio";
/** Accent colour of the white-label example. */
export const EXAMPLE_ACCENT = "#1f4e8c";

/**
 * A made-up logo for the white-label example: a blue square with a white arc and bar, inline as a
 * data URL (the CSP allows data: images), so the example needs no file and no other host. A real
 * agency's logo is an https link checked by logoUrlSchema.
 */
const EXAMPLE_LOGO_SVG =
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 48 48" width="48" height="48">` +
  `<rect width="48" height="48" rx="10" fill="${EXAMPLE_ACCENT}"/>` +
  `<path d="M14 30a10 10 0 0 1 20 0" fill="none" stroke="#ffffff" stroke-width="4" stroke-linecap="round"/>` +
  `<rect x="14" y="33" width="20" height="4" rx="2" fill="#ffffff"/>` +
  `</svg>`;
export const EXAMPLE_LOGO_URL = `data:image/svg+xml,${encodeURIComponent(EXAMPLE_LOGO_SVG)}`;

export type ExampleVariant = "care" | "agency";

/**
 * The report a freelancer would send for the made-up apps, checked on `today` (ISO date). Each app
 * gets one check today, so "checks run" equals the number of apps. No fix pull request was merged
 * for these apps, so "fixes merged" is 0.
 */
export function buildExampleReport(today: string): ReportData {
  const latest: { repoFullName: string; findings: Finding[] }[] = [];
  const projects: ReportProject[] = EXAMPLE_APPS.map((app) => {
    const findings = scan(app.files, { today }).findings.filter((f) => f.severity === "breaks" || f.severity === "changes");
    latest.push({ repoFullName: app.repoFullName, findings });
    const breakingDates = findings.filter((f) => f.severity === "breaks").map((f) => eventInfo(f).date).sort();
    return {
      id: app.repoFullName,
      repoFullName: app.repoFullName,
      private: false,
      lastCheckedOn: today,
      status: findings.length > 0 ? "at-risk" : "clear",
      earliestDate: breakingDates[0] ?? null,
      lines: findings.length,
    };
  });
  const risks = groupRisks(latest, today);
  const data: Omit<ReportData, "summary"> = {
    today,
    dataAsOf: DATA_AS_OF,
    period: reportPeriod(today),
    clientName: EXAMPLE_CLIENT_NAME,
    projects,
    projectsChecked: projects.length,
    scansRun: projects.length,
    risks,
    fixesMerged: 0,
    nextDates: risks.filter((r) => r.daysLeft >= 0).slice(0, 3),
  };
  return { ...data, summary: summarize(data) };
}

/** Care: the studio's name and "Prepared with Breakdate". Agency: white-label, with a logo and a colour. */
export function exampleBranding(variant: ExampleVariant): ReportBranding {
  if (variant === "agency") {
    const b = resolveBranding({ clientReports: "white-label" }, { agencyName: EXAMPLE_AGENCY_NAME, logoUrl: null, accentColor: EXAMPLE_ACCENT });
    // Set after resolveBranding: stored logos must be https links, and this sample is our own inline image.
    return { ...b, logoUrl: EXAMPLE_LOGO_URL };
  }
  return resolveBranding({ clientReports: "branded" }, { agencyName: EXAMPLE_AGENCY_NAME, logoUrl: null, accentColor: null });
}
