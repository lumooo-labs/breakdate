import { describe, expect, it } from "vitest";
import { DEFAULT_SITE_URL, parseBool, parseDays, parseIgnore, readInputs, siteUrl, tipsAllowedByEnv, todayUtc } from "../src/inputs.js";

describe("parseDays", () => {
  it("reads days, weeks and bare numbers", () => {
    expect(parseDays("30d", "x")).toBe(30);
    expect(parseDays("30", "x")).toBe(30);
    expect(parseDays(" 90 days ", "x")).toBe(90);
    expect(parseDays("4w", "x")).toBe(28);
    expect(parseDays("1 week", "x")).toBe(7);
    expect(parseDays("0d", "x")).toBe(0);
    expect(parseDays("30D", "x")).toBe(30);
  });
  it("treats empty as unset", () => {
    expect(parseDays("", "x")).toBeUndefined();
    expect(parseDays("   ", "x")).toBeUndefined();
  });
  it("rejects anything else with the input name", () => {
    expect(() => parseDays("-3d", "fail-within")).toThrow('Input "fail-within" must look like 30d, 4w or 30. Got "-3d".');
    expect(() => parseDays("3m", "within")).toThrow(/within/);
    expect(() => parseDays("1.5d", "x")).toThrow();
    expect(() => parseDays("soon", "x")).toThrow();
  });
});

describe("parseBool", () => {
  it("reads the usual spellings", () => {
    for (const t of ["true", "TRUE", "True", "yes", "on", "1"]) expect(parseBool(t, "x", false)).toBe(true);
    for (const f of ["false", "FALSE", "no", "off", "0"]) expect(parseBool(f, "x", true)).toBe(false);
  });
  it("uses the default when empty and throws on junk", () => {
    expect(parseBool("", "x", true)).toBe(true);
    expect(parseBool("", "x", false)).toBe(false);
    expect(() => parseBool("maybe", "summary", true)).toThrow('Input "summary" must be true or false. Got "maybe".');
  });
});

describe("readInputs", () => {
  it("applies the action.yml defaults when inputs are empty", () => {
    expect(readInputs(() => "")).toEqual({ path: ".", includeDocs: false, summary: true, ignore: [], tips: true });
  });
  it("reads every input", () => {
    const values: Record<string, string> = {
      path: "apps/api",
      "fail-within": "30d",
      within: "90d",
      "include-docs": "true",
      sarif: "breakdate.sarif",
      summary: "false",
      ignore: "tests/fixtures\nexamples/**",
      tips: "false",
    };
    expect(readInputs((n) => values[n] ?? "")).toEqual({
      path: "apps/api",
      failWithin: 30,
      within: 90,
      includeDocs: true,
      sarif: "breakdate.sarif",
      summary: false,
      ignore: ["tests/fixtures", "examples/**"],
      tips: false,
    });
  });
});

describe("todayUtc", () => {
  it("uses the UTC date of the clock", () => {
    expect(todayUtc({}, new Date("2026-12-22T23:30:00-05:00"))).toBe("2026-12-23");
    expect(todayUtc({}, new Date("2026-12-22T00:10:00Z"))).toBe("2026-12-22");
  });
  it("lets BREAKDATE_TODAY override, and checks its format", () => {
    expect(todayUtc({ BREAKDATE_TODAY: "2027-01-10" })).toBe("2027-01-10");
    expect(() => todayUtc({ BREAKDATE_TODAY: "10 Jan" })).toThrow(/BREAKDATE_TODAY/);
  });
});

describe("parseIgnore", () => {
  it("reads lines and commas, skips blanks and comments, drops repeats", () => {
    expect(parseIgnore("")).toEqual([]);
    expect(parseIgnore("tests/fixtures\n\n# old examples\nexamples/**, *_test.py\r\ntests/fixtures\n")).toEqual([
      "tests/fixtures",
      "examples/**",
      "*_test.py",
    ]);
    expect(parseIgnore(" fixtures ,, docs ")).toEqual(["fixtures", "docs"]);
  });
  it("refuses negation", () => {
    expect(() => parseIgnore("tests\n!tests/keep.py")).toThrow('Input "ignore" does not support patterns that start with "!". Got "!tests/keep.py".');
  });
});

describe("siteUrl and tips", () => {
  it("defaults to breakdate.dev and reads BREAKDATE_SITE_URL", () => {
    expect(siteUrl({})).toEqual({ url: DEFAULT_SITE_URL });
    expect(DEFAULT_SITE_URL).toBe("https://breakdate.dev");
    expect(siteUrl({ BREAKDATE_SITE_URL: " https://staging.example.com/ " })).toEqual({ url: "https://staging.example.com" });
    expect(siteUrl({ BREAKDATE_SITE_URL: "https://example.com/base/?x=1#y" })).toEqual({ url: "https://example.com/base" });
  });
  it("falls back to the default on a bad value, with a note", () => {
    for (const bad of ["breakdate.dev", "javascript:alert(1)", "ftp://example.com", "https://user:pw@example.com"]) {
      const r = siteUrl({ BREAKDATE_SITE_URL: bad });
      expect(r.url).toBe(DEFAULT_SITE_URL);
      expect(r.note).toMatch(/BREAKDATE_SITE_URL/);
      expect(r.note).not.toContain("pw");
    }
  });
  it("BREAKDATE_NO_TIPS turns tips off, as in the CLI", () => {
    expect(tipsAllowedByEnv({})).toBe(true);
    for (const v of ["", "0", "false", "FALSE"]) expect(tipsAllowedByEnv({ BREAKDATE_NO_TIPS: v })).toBe(true);
    for (const v of ["1", "true", "yes"]) expect(tipsAllowedByEnv({ BREAKDATE_NO_TIPS: v })).toBe(false);
  });
});
