import { describe, expect, it } from "vitest";
import { DATA_AS_OF } from "@breakdate/data";
import { BADGE_COLORS, badgeCacheControl, badgeContent, badgeState, escapeXml, renderBadgeSvg, type BadgeScan } from "./badge";

const NOW = new Date("2026-12-22T12:00:00Z");
const TODAY = "2026-12-22";
const scan = (over: Partial<BadgeScan> = {}): BadgeScan => ({
  status: "done",
  earliestDate: null,
  createdAt: new Date("2026-12-22T08:00:00Z"),
  dataAsOf: DATA_AS_OF,
  ...over,
});

function svgFor(s: BadgeScan | null) {
  return renderBadgeSvg(badgeContent(badgeState(s, TODAY, NOW)));
}

describe("badgeState and badgeContent", () => {
  it("says not checked when there is no scan, and asks for a refresh", () => {
    const st = badgeState(null, TODAY, NOW);
    expect(st).toEqual({ kind: "not-checked", refresh: true });
    expect(badgeContent(st)).toEqual({ label: "AI models", message: "not checked", color: BADGE_COLORS.unknown });
  });

  it("says safe in green when the scan found nothing that breaks", () => {
    const st = badgeState(scan(), TODAY, NOW);
    expect(st).toEqual({ kind: "safe", refresh: false });
    expect(badgeContent(st)).toMatchObject({ message: "safe", color: BADGE_COLORS.safe });
  });

  it("counts days from today, not from the scan day", () => {
    const st = badgeState(scan({ earliestDate: "2027-01-14", createdAt: new Date("2026-12-21T23:00:00Z") }), TODAY, NOW);
    expect(st).toMatchObject({ kind: "breaks", days: 23 });
  });

  it("is red at 30 days or fewer and after the date, amber up to 90, blue later", () => {
    const at = (date: string) => badgeContent(badgeState(scan({ earliestDate: date }), TODAY, NOW));
    expect(at("2027-01-14")).toMatchObject({ message: "breaks in 23 days", color: BADGE_COLORS.soon });
    expect(at("2027-01-21")).toMatchObject({ message: "breaks in 30 days", color: BADGE_COLORS.soon });
    expect(at("2027-01-22")).toMatchObject({ message: "breaks in 31 days", color: BADGE_COLORS.near });
    expect(at("2027-03-22")).toMatchObject({ message: "breaks in 90 days", color: BADGE_COLORS.near });
    expect(at("2027-03-23")).toMatchObject({ message: "breaks in 91 days", color: BADGE_COLORS.later });
    expect(at("2026-12-23")).toMatchObject({ message: "breaks in 1 day", color: BADGE_COLORS.soon });
    expect(at("2026-12-22")).toMatchObject({ message: "breaks today", color: BADGE_COLORS.soon });
    expect(at("2026-12-21")).toMatchObject({ message: "broke 1 day ago", color: BADGE_COLORS.soon });
    expect(at("2026-11-22")).toMatchObject({ message: "broke 30 days ago", color: BADGE_COLORS.soon });
  });

  it("asks for a refresh when the scan is older than a day or used older data", () => {
    expect(badgeState(scan({ createdAt: new Date("2026-12-21T11:00:00Z") }), TODAY, NOW).refresh).toBe(true);
    expect(badgeState(scan({ dataAsOf: "2026-01-01" }), TODAY, NOW).refresh).toBe(true);
  });

  it("treats a scan older than 30 days, or one that is not done, as not checked", () => {
    expect(badgeState(scan({ createdAt: new Date("2026-11-01T00:00:00Z") }), TODAY, NOW).kind).toBe("not-checked");
    expect(badgeState(scan({ status: "error" }), TODAY, NOW).kind).toBe("not-checked");
  });
});

describe("renderBadgeSvg", () => {
  it("renders each state as a valid, labelled SVG", () => {
    for (const s of [null, scan(), scan({ earliestDate: "2027-01-14" }), scan({ earliestDate: "2027-02-20" }), scan({ earliestDate: "2028-01-01" })]) {
      const svg = svgFor(s);
      expect(svg.startsWith('<svg xmlns="http://www.w3.org/2000/svg"')).toBe(true);
      expect(svg.endsWith("</svg>")).toBe(true);
      expect(svg).toMatch(/role="img" aria-label="AI models: [a-z0-9 ]+"/);
      expect(svg).toMatch(/<title>AI models: [a-z0-9 ]+<\/title>/);
      const width = Number(/width="(\d+)"/.exec(svg)?.[1]);
      expect(width).toBeGreaterThan(80);
      expect(width).toBeLessThan(220);
    }
    expect(svgFor(null)).toContain(">not checked</text>");
    expect(svgFor(null)).toContain(BADGE_COLORS.unknown);
    expect(svgFor(scan())).toContain(">safe</text>");
    expect(svgFor(scan())).toContain(BADGE_COLORS.safe);
    expect(svgFor(scan({ earliestDate: "2027-01-14" }))).toContain(">breaks in 23 days</text>");
    expect(svgFor(scan({ earliestDate: "2027-01-14" }))).toContain(BADGE_COLORS.soon);
    expect(svgFor(scan({ earliestDate: "2027-02-20" }))).toContain(BADGE_COLORS.near);
  });

  it("escapes text and refuses odd colours", () => {
    const svg = renderBadgeSvg({ label: `<a href="x">&`, message: "it's", color: "red;}<script>" });
    expect(svg).not.toContain("<script");
    expect(svg).not.toContain('<a href="x">');
    expect(svg).toContain("&lt;a href=&quot;x&quot;&gt;&amp;");
    expect(svg).toContain("it&apos;s");
    expect(svg).toContain(BADGE_COLORS.unknown);
    expect(escapeXml(`&<>"'`)).toBe("&amp;&lt;&gt;&quot;&apos;");
  });

  it("caches results for an hour and 'not checked' for five minutes", () => {
    expect(badgeCacheControl({ kind: "safe", refresh: false })).toContain("max-age=3600");
    expect(badgeCacheControl({ kind: "not-checked", refresh: true })).toBe("public, max-age=300, s-maxage=300");
    expect(badgeCacheControl("invalid")).toContain("max-age=86400");
  });
});
