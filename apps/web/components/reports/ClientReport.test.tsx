// Rendered client report: white-label never names Breakdate; Care says "Prepared with Breakdate";
// dates carry their source and confidence; no em or en dashes in the copy.
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { resolveBranding } from "@/lib/reports/branding";
import type { ReportData, ReportRisk } from "@/lib/reports/data";
import { reportPeriod } from "@/lib/reports/period";
import { summarize } from "@/lib/reports/summary";
import { ClientReport } from "./ClientReport";

const TODAY = "2026-12-22";

const official: ReportRisk = {
  eventId: "openai-2027-01-14-gpt-4o",
  date: "2027-01-14",
  daysLeft: 23,
  title: "OpenAI shuts down gpt-4o",
  confidence: "official",
  sourceUrl: "https://developers.openai.com/api/docs/deprecations",
  severity: "breaks",
  lines: 2,
  apps: ["acme/shop"],
  replacement: "gpt-6-luna",
};

const tracker: ReportRisk = {
  ...official,
  eventId: "mistral-2026-12-31-mistral-code-fim-latest",
  date: "2026-12-31",
  daysLeft: 9,
  title: "Reported: Mistral retires mistral-code-fim-latest",
  confidence: "tracker",
  sourceUrl: "https://github.com/BerriAI/litellm",
  replacement: null,
  lines: 1,
};

function data(): ReportData {
  const base: Omit<ReportData, "summary"> = {
    today: TODAY,
    dataAsOf: TODAY,
    period: reportPeriod(TODAY),
    clientName: "Shop Co",
    projects: [
      { id: "1", repoFullName: "acme/shop", private: true, lastCheckedOn: "2026-12-20", status: "at-risk", earliestDate: "2026-12-31", lines: 3 },
      { id: "2", repoFullName: "acme/blog", private: false, lastCheckedOn: null, status: "not-checked", earliestDate: null, lines: 0 },
    ],
    projectsChecked: 1,
    scansRun: 4,
    risks: [tracker, official],
    fixesMerged: null,
    nextDates: [tracker, official],
  };
  return { ...base, summary: summarize(base) };
}

const stored = { agencyName: "Acme Dev", logoUrl: "https://acme.example/logo.png", accentColor: "#1f4e8c" };

describe("ClientReport", () => {
  it("white-label: agency name, logo and colour, and no Breakdate anywhere", () => {
    const html = renderToStaticMarkup(<ClientReport data={data()} branding={resolveBranding({ clientReports: "white-label" }, stored)} />);
    expect(html).toContain("Acme Dev");
    expect(html).toContain('src="https://acme.example/logo.png"');
    expect(html).toMatch(/referrerpolicy="no-referrer"/i);
    expect(html).toContain("--report-accent:#1f4e8c");
    expect(html).toContain("AI model check for Shop Co");
    expect(html.toLowerCase()).not.toContain("breakdate");
  });

  it("care: Prepared by the agency and Prepared with Breakdate, with no logo or colour", () => {
    const html = renderToStaticMarkup(<ClientReport data={data()} branding={resolveBranding({ clientReports: "branded" }, stored)} />);
    expect(html).toContain("Prepared by Acme Dev");
    expect(html).toMatch(/Prepared with <a href="[^"]+">Breakdate<\/a>/);
    expect(html).not.toContain("acme.example/logo.png");
    expect(html).not.toContain("--report-accent");
  });

  it("shows each date with its confidence label and source link", () => {
    const html = renderToStaticMarkup(<ClientReport data={data()} branding={resolveBranding({ clientReports: "branded" }, null)} />);
    expect(html).toContain("https://developers.openai.com/api/docs/deprecations");
    expect(html).toContain("Official");
    expect(html).toContain("Reported, check vendor");
    expect(html).toContain("14 Jan 2027");
    expect(html).toContain("23 days left");
    expect(html).toContain("Not tracked");
    expect(html).toContain("gpt-6-luna");
  });

  it("a preview for a plan without client reports carries a printed notice and no Print button (SEC-16)", () => {
    const notice = "Preview only. Client reports come with Care and Agency.";
    const html = renderToStaticMarkup(
      <ClientReport data={data()} branding={resolveBranding({ clientReports: "none" }, null)} latestHref="/x" previewNotice={notice} />,
    );
    // Twice: the box at the top and the watermark on every printed page.
    expect(html.split(notice)).toHaveLength(3);
    expect(html).not.toContain("Print or save as PDF");
    // Neither copy sits inside a no-print block.
    const before = html.slice(0, html.indexOf(notice));
    expect(before).not.toContain("no-print");
    const css = readFileSync(fileURLToPath(new URL("./ClientReport.module.css", import.meta.url)), "utf8");
    const print = css.slice(css.indexOf("@media print"));
    expect(print).toMatch(/\.watermark \{[^}]*display: grid;[^}]*position: fixed;/);

    const normal = renderToStaticMarkup(<ClientReport data={data()} branding={resolveBranding({ clientReports: "branded" }, null)} latestHref="/x" />);
    expect(normal).toContain("Print or save as PDF");
    expect(normal).not.toContain("Preview only");
  });

  it("uses no em or en dashes and no hype words", () => {
    const html = renderToStaticMarkup(<ClientReport data={data()} branding={resolveBranding({ clientReports: "white-label" }, stored)} />);
    expect(html).not.toMatch(/[\u2013\u2014]|&mdash;|&ndash;/);
    expect(html).not.toMatch(/revolutionary|seamless|supercharge|game-changer|unlock|effortless|blazing|cutting-edge|leverage/i);
  });
});
