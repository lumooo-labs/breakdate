// The "Not scanned" line: files that may hold code are named to check by hand; large recorded test data is only counted.
import { describe, expect, test } from "vitest";
import type { SkipReason } from "../src/files.js";
import { notScannedLine } from "../src/report/human.js";
import { buildReport } from "../src/report/model.js";

function report(paths: string[], root = ".", reason: SkipReason = "too-large") {
  return buildReport(
    { findings: [], filesScanned: 1, filesSkipped: 0, byEvent: {} },
    {
      today: "2026-12-22",
      root,
      rootDir: "/tmp/app",
      prefix: root === "." ? "" : `${root}/`,
      includeDocs: false,
      ignore: [],
      filesSkippedBeforeScan: paths.length,
      skippedBy: { [reason]: paths.length },
      notScanned: paths.map((path) => ({ path, reason })),
    },
  );
}

describe("not scanned line", () => {
  test("cassettes and fixtures over the size limit are counted, never listed to check by hand", () => {
    const r = report(["tests/cassettes/test_image.yaml", "tests/cassettes/test_audio.yaml", "tests/fixtures/released_api_contract.json"]);
    expect(notScannedLine(r)).toBe("Not scanned: 3 large test data files (recordings or fixtures).");
  });

  test("a file that may hold code is still named, next to the count of test data", () => {
    const r = report(["src/generated.py", "tests/cassettes/test_image.yaml"]);
    expect(notScannedLine(r)).toBe("Not scanned, check by hand: src/generated.py (over 1 MB of text). Also not scanned: 1 large test data file (recordings or fixtures).");
  });

  test("large test code and large data outside test folders are still named", () => {
    const r = report(["tests/test_everything.py", "data/prompts.json"]);
    expect(notScannedLine(r)).toBe("Not scanned, check by hand: tests/test_everything.py (over 1 MB of text), data/prompts.json (over 1 MB of text).");
  });

  test("a scan root inside a folder named tests does not turn its files into test data", () => {
    expect(notScannedLine(report(["data/prompts.json"], "tests/app"))).toBe("Not scanned, check by hand: tests/app/data/prompts.json (over 1 MB of text).");
  });

  test("a test data file that could not be read is named", () => {
    expect(notScannedLine(report(["tests/fixtures/a.json"], ".", "unreadable"))).toBe("Not scanned, check by hand: tests/fixtures/a.json (could not be read).");
  });
});
