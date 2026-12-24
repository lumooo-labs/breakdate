import { describe, expect, it } from "vitest";
import { dueThreshold, markThresholdSent, thresholdFor } from "./thresholds";

describe("thresholdFor", () => {
  it("picks the smallest threshold that has been reached", () => {
    expect(thresholdFor(45)).toBeNull();
    expect(thresholdFor(31)).toBeNull();
    expect(thresholdFor(30)).toBe(30);
    expect(thresholdFor(23)).toBe(30);
    expect(thresholdFor(8)).toBe(30);
    expect(thresholdFor(7)).toBe(7);
    expect(thresholdFor(2)).toBe(7);
    expect(thresholdFor(1)).toBe(1);
    expect(thresholdFor(0)).toBe(1);
    expect(thresholdFor(-1)).toBeNull();
  });
});

describe("dueThreshold and markThresholdSent", () => {
  it("sends each threshold once per date, and never a larger one late", () => {
    let sent: string[] = [];
    const due30 = dueThreshold("2027-01-14", 23, sent);
    expect(due30).toEqual({ threshold: 30, key: "2027-01-14:30" });
    sent = markThresholdSent(sent, "2027-01-14", 30, "2026-12-22");
    expect(dueThreshold("2027-01-14", 22, sent)).toBeNull();

    const due7 = dueThreshold("2027-01-14", 7, sent);
    expect(due7?.threshold).toBe(7);
    sent = markThresholdSent(sent, "2027-01-14", 7, "2027-01-07");
    expect(dueThreshold("2027-01-14", 3, sent)).toBeNull();

    // Skipping straight to 1 day marks 7 and 30 too.
    const fresh = markThresholdSent([], "2027-02-26", 1, "2027-02-25");
    expect(fresh).toEqual(["2027-02-26:1", "2027-02-26:30", "2027-02-26:7"]);
  });

  it("starts over for a new date and drops keys for past dates", () => {
    const sent = markThresholdSent(["2027-01-14:30", "2027-01-14:7"], "2027-02-26", 30, "2027-01-20");
    expect(sent).toEqual(["2027-02-26:30"]);
    expect(dueThreshold("2027-01-14", 5, ["2027-02-26:30"])?.key).toBe("2027-01-14:7");
  });
});
