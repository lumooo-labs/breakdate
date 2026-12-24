import { describe, expect, test } from "vitest";
import { flag, list, parseArgs, str } from "../src/args.js";
import { UsageError } from "../src/config.js";
import { CHECK_OPTS } from "../src/commands/check.js";
import { localIsoDate, parseDays, parseIsoDate } from "../src/util.js";
import { colorEnabled } from "../src/color.js";

describe("parseArgs", () => {
  test("flags, values, = form, repeats and positionals", () => {
    const p = parseArgs(
      ["src", "--json", "--within", "90d", "--fail-within=30", "--ignore", "a/**", "--ignore=b", "--no-color", "-q"],
      CHECK_OPTS,
      "check",
    );
    expect(p.positionals).toEqual(["src"]);
    expect(flag(p, "json")).toBe(true);
    expect(str(p, "within")).toBe("90d");
    expect(str(p, "fail-within")).toBe("30");
    expect(list(p, "ignore")).toEqual(["a/**", "b"]);
    expect(flag(p, "no-color")).toBe(true);
    expect(flag(p, "quiet")).toBe(true);
  });

  test("-- ends options", () => {
    const p = parseArgs(["--json", "--", "--weird-folder"], CHECK_OPTS, "check");
    expect(p.positionals).toEqual(["--weird-folder"]);
  });

  test("unknown option suggests the closest one", () => {
    expect(() => parseArgs(["--withn", "9"], CHECK_OPTS, "check")).toThrow(/Unknown option --withn for breakdate check\. Did you mean --within\?/);
  });

  test("missing value is a usage error with an example", () => {
    expect(() => parseArgs(["--within"], CHECK_OPTS, "check")).toThrow(UsageError);
    expect(() => parseArgs(["--within", "--json"], CHECK_OPTS, "check")).toThrow(/--within needs a value, like --within 90d/);
  });

  test("boolean flags refuse a value", () => {
    expect(() => parseArgs(["--json=yes"], CHECK_OPTS, "check")).toThrow(/does not take a value/);
  });

  test("a single-value option given twice with different values is refused", () => {
    expect(() => parseArgs(["--within", "1", "--within", "2"], CHECK_OPTS, "check")).toThrow(/more than once/);
  });

  test("unknown short flag", () => {
    expect(() => parseArgs(["-z"], CHECK_OPTS, "check")).toThrow(/Unknown option -z/);
  });
});

describe("parseDays", () => {
  test.each([
    ["90d", 90],
    ["90", 90],
    ["0", 0],
    ["2w", 14],
    ["30 days", 30],
    ["1day", 1],
  ])("%s -> %d", (raw, n) => {
    expect(parseDays(raw, "--within")).toBe(n);
  });

  test.each(["", "abc", "-5", "3m", "1.5d", "99999999"])("rejects %j", (raw) => {
    expect(() => parseDays(raw, "--within")).toThrow(UsageError);
  });
});

describe("dates", () => {
  test("parseIsoDate accepts real dates only", () => {
    expect(parseIsoDate("2027-01-14", "--today")).toBe("2027-01-14");
    expect(() => parseIsoDate("2027-02-30", "--today")).toThrow(/YYYY-MM-DD/);
    expect(() => parseIsoDate("14/01/2027", "--today")).toThrow(UsageError);
  });

  test("localIsoDate uses local calendar fields", () => {
    expect(localIsoDate(new Date(2027, 0, 5, 23, 59))).toBe("2027-01-05");
  });
});

describe("colorEnabled", () => {
  test("respects --no-color, NO_COLOR, FORCE_COLOR, TERM=dumb and TTY", () => {
    expect(colorEnabled({ env: {}, isTTY: true })).toBe(true);
    expect(colorEnabled({ env: {}, isTTY: false })).toBe(false);
    expect(colorEnabled({ env: {}, isTTY: true, noColor: true })).toBe(false);
    expect(colorEnabled({ env: { NO_COLOR: "1" }, isTTY: true })).toBe(false);
    expect(colorEnabled({ env: { NO_COLOR: "" }, isTTY: true })).toBe(true);
    expect(colorEnabled({ env: { TERM: "dumb" }, isTTY: true })).toBe(false);
    expect(colorEnabled({ env: { FORCE_COLOR: "1" }, isTTY: false })).toBe(true);
    expect(colorEnabled({ env: { FORCE_COLOR: "0" }, isTTY: true })).toBe(true);
    expect(colorEnabled({ env: { FORCE_COLOR: "1", NO_COLOR: "1" }, isTTY: true })).toBe(false);
  });
});
