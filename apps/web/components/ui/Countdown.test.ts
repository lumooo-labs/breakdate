import { describe, expect, it } from "vitest";
import { countdownTone, daysLeftText, todayUtc } from "./Countdown";

describe("Countdown helpers", () => {
  it("words the count plainly", () => {
    expect(daysLeftText(23)).toBe("23 days left");
    expect(daysLeftText(1)).toBe("1 day left");
    expect(daysLeftText(0)).toBe("Today");
    expect(daysLeftText(-1)).toBe("1 day ago");
    expect(daysLeftText(-40)).toBe("40 days ago");
  });

  it("uses red within 30 days or after, amber within 90, grey later", () => {
    expect(countdownTone(-5)).toBe("breaks");
    expect(countdownTone(30)).toBe("breaks");
    expect(countdownTone(31)).toBe("changes");
    expect(countdownTone(90)).toBe("changes");
    expect(countdownTone(91)).toBe("info");
  });

  it("takes today in UTC", () => {
    expect(todayUtc(new Date("2026-12-22T23:30:00-05:00"))).toBe("2026-12-23");
  });
});
