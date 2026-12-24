import { describe, expect, it } from "vitest";
import type { Scan } from "@/lib/db/schema";
import { describeCheck } from "./describe";

const base: Scan = {
  id: "00000000-0000-4000-8000-000000000000",
  projectId: null,
  repoFullName: "Acme/App",
  commitSha: "0123456789abcdef0123456789abcdef01234567",
  status: "done",
  filesScanned: 1234,
  earliestDate: null,
  breakingCount: 0,
  fixableCount: 0,
  result: null,
  dataAsOf: "2026-12-22",
  error: null,
  createdAt: new Date("2026-12-22T10:00:00Z"),
};

describe("describeCheck", () => {
  it("summarises a result with breakages", () => {
    expect(describeCheck({ ...base, earliestDate: "2027-01-14", breakingCount: 3 }, "Acme/App")).toBe(
      "3 lines in Acme/App break. The first date is 14 Jan 2027. Checked 22 Dec 2026 at commit 0123456.",
    );
    expect(describeCheck({ ...base, earliestDate: "2027-01-14", breakingCount: 1 }, "Acme/App")).toContain("1 line in Acme/App breaks.");
  });

  it("summarises an empty result and a repo never checked", () => {
    expect(describeCheck(base, "Acme/App")).toBe("No dated breakages found in 1,234 files of Acme/App. Checked 22 Dec 2026 at commit 0123456.");
    expect(describeCheck(null, "Acme/App")).toContain("See which lines in Acme/App break");
  });
});
