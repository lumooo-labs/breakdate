import { describe, expect, it } from "vitest";
import { countdownTone, daysLeftText } from "@/components/ui/Countdown";
import { addDays, dayDiff, daysLeftWords, daysTone, longDate, monthKey, monthLabel, rfc822, utcToday } from "./dates";

describe("date helpers", () => {
  it("counts whole UTC days", () => {
    expect(dayDiff("2026-12-22", "2027-01-14")).toBe(23);
    expect(dayDiff("2027-01-14", "2027-01-14")).toBe(0);
    expect(dayDiff("2027-01-15", "2027-01-14")).toBe(-1);
    expect(dayDiff("2026-12-22", "not a date")).toBeNull();
    expect(dayDiff("2026-02-30", "2026-03-01")).toBeNull();
  });

  it("adds days across months and years", () => {
    expect(addDays("2026-12-31", 1)).toBe("2027-01-01");
    expect(addDays("2027-03-01", -1)).toBe("2027-02-28");
    expect(() => addDays("2027-13-01", 1)).toThrow();
  });

  it("names months and dates", () => {
    expect(monthKey("2027-01-14")).toBe("2027-01");
    expect(monthLabel("2027-01")).toBe("January 2027");
    expect(longDate("2027-01-14")).toBe("14 January 2027");
    expect(rfc822("2027-01-14")).toBe("Thu, 14 Jan 2027 00:00:00 GMT");
    expect(utcToday(new Date("2026-12-22T23:30:00-05:00"))).toBe("2026-12-23");
  });

  it("words and tones days exactly like the shared Countdown component", () => {
    for (let d = -400; d <= 400; d++) {
      expect(daysLeftWords(d)).toBe(daysLeftText(d));
      expect(daysTone(d)).toBe(countdownTone(d));
    }
  });
});
