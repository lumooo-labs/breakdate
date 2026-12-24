// The public example report (BIZ-12): real numbers from a scan of the made-up apps, both looks,
// and the white-label report itself never names Breakdate.
import { scan } from "@breakdate/core";
import { getEvent } from "@breakdate/data";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { EXAMPLE_APPS } from "@/lib/reports/example-files";
import { buildExampleReport, EXAMPLE_AGENCY_NAME, exampleBranding } from "@/lib/reports/example";
import { ExampleReport } from "./ExampleReport";

const TODAY = "2026-12-22";

describe("example report data", () => {
  it("takes every number from a real scan of the fixture apps", () => {
    const data = buildExampleReport(TODAY);
    expect(data.projects.map((p) => p.repoFullName)).toEqual(EXAMPLE_APPS.map((a) => a.repoFullName));
    const lines = EXAMPLE_APPS.map((a) => scan(a.files, { today: TODAY }).findings.filter((f) => f.severity !== "info").length);
    expect(data.projects.map((p) => p.lines)).toEqual(lines);
    expect(data.risks.reduce((n, r) => n + r.lines, 0)).toBe(lines.reduce((a, b) => a + b, 0));
    expect(data.projects.find((p) => p.repoFullName.endsWith("clean-app"))?.status).toBe("clear");
    expect(data).toMatchObject({ scansRun: 2, projectsChecked: 2, fixesMerged: 0, today: TODAY });
    // Dates and titles come from the dataset, not from the page.
    for (const r of data.risks) {
      const e = getEvent(r.eventId);
      if (e) expect([r.date, r.title, r.confidence]).toEqual([e.date, e.title, e.confidence]);
    }
    expect(data.risks.some((r) => r.date === "2027-01-14" && r.replacement === "gpt-6-luna")).toBe(true);
  });

  it("follows the date it is given", () => {
    const later = buildExampleReport("2027-01-10");
    const gpt4o = later.risks.find((r) => r.date === "2027-01-14");
    expect(gpt4o?.daysLeft).toBe(4);
  });
});

describe("example report page", () => {
  it("Care: says it is an example of made-up apps, and the report ends with Prepared with Breakdate", () => {
    const html = renderToStaticMarkup(<ExampleReport variant="care" today={TODAY} />);
    expect(html).toContain("Example report for made-up client apps.");
    expect(html).toContain(`Prepared by ${EXAMPLE_AGENCY_NAME}`);
    expect(html).toMatch(/Prepared with <a href="[^"]+">Breakdate<\/a>/);
    expect(html).toContain('href="/r/example/white-label"');
    expect(html).toContain("14 Jan 2027");
    expect(html).not.toMatch(/[\u2013\u2014]|&mdash;|&ndash;/);
    expect(html).not.toMatch(/revolutionary|seamless|supercharge|game-changer|unlock|effortless|blazing|cutting-edge|leverage/i);
  });

  it("Agency: the report itself is white-label", () => {
    const html = renderToStaticMarkup(<ExampleReport variant="agency" today={TODAY} />);
    const report = html.slice(html.indexOf("<article"));
    expect(report).toContain(EXAMPLE_AGENCY_NAME);
    expect(report).toContain("--report-accent:#1f4e8c");
    expect(report.toLowerCase()).not.toContain("breakdate");
    expect(exampleBranding("agency").preparedWithBreakdate).toBe(false);
  });

  it("Agency: shows a sample logo next to the agency name, and says the logo, name and blue are the agency's own", () => {
    const html = renderToStaticMarkup(<ExampleReport variant="agency" today={TODAY} />);
    const report = html.slice(html.indexOf("<article"));
    expect(report).toMatch(/<img[^>]*src="data:image\/svg\+xml,[^"]+"[^>]*alt="Example Studio logo"|<img[^>]*alt="Example Studio logo"[^>]*src="data:image\/svg\+xml,/);
    expect(html).toContain("Agency reports are white-label. The logo, the name and the blue are the agency&#x27;s own, and no Breakdate mark appears anywhere.");
    // The Care example shows no logo: logos are Agency only.
    const care = renderToStaticMarkup(<ExampleReport variant="care" today={TODAY} />);
    expect(care.slice(care.indexOf("<article"))).not.toContain("<img");
  });
});
