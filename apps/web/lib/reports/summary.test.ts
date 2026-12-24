// The one sentence on top of a client report.
import { describe, expect, it } from "vitest";
import { headline } from "./summary";

type Data = Parameters<typeof headline>[0];
const apps = (n: number, status = "checked") => Array.from({ length: n }, (_, i) => ({ name: `app-${i + 1}`, status }));
const risk = (date: string, daysLeft: number, names: string[], severity = "breaks") => ({ date, daysLeft, apps: names, severity });
const data = (projects: unknown[], risks: unknown[] = []) => ({ projects, risks }) as unknown as Data;

describe("headline", () => {
  it("says when there is nothing to report", () => {
    expect(headline(data([]))).toBe("No apps in this report yet");
    expect(headline(data(apps(2, "not-checked")))).toBe("Not checked yet");
    expect(headline(data(apps(2)))).toBe("Nothing needs a change");
    expect(headline(data(apps(2), [risk("2027-01-14", 23, ["app-1"], "price")]))).toBe("Nothing stops working");
  });

  it("names the first date and counts each app once", () => {
    const risks = [risk("2027-01-14", 23, ["app-1", "app-2"]), risk("2027-01-14", 23, ["app-1"]), risk("2027-02-26", 66, ["app-3"])];
    expect(headline(data(apps(3), risks))).toBe("2 of 3 apps need a change by 14 Jan 2027");
    expect(headline(data(apps(1), [risk("2027-01-14", 23, ["app-1"])]))).toBe("1 of 1 app needs a change by 14 Jan 2027");
  });

  it("puts a date that has passed first", () => {
    const risks = [risk("2027-01-14", 23, ["app-1", "app-2"]), risk("2026-12-01", -21, ["app-3"])];
    expect(headline(data(apps(3), risks))).toBe("1 of 3 apps needs a change now");
  });
});
