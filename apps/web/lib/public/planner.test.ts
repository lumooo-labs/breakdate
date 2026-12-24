import { describe, expect, it } from "vitest";
import { plannerWeeks } from "./planner";

const flat = (p: ReturnType<typeof plannerWeeks>) => p.weeks.flat();

describe("plannerWeeks", () => {
  it("runs from this week to the week after the break, Monday first", () => {
    const p = plannerWeeks("2026-12-22", "2027-01-14");
    expect(p.weeks).toHaveLength(5);
    expect(p.weeks[0]![0]).toMatchObject({ date: "2026-12-21", month: "Dec", state: "past" });
    expect(p.weeks[0]![1]).toMatchObject({ date: "2026-12-22", state: "today" });
    expect(p.weeks[p.row]![p.column]).toMatchObject({ date: "2027-01-14", day: 14, state: "target" });
    expect(flat(p).find((d) => d.date === "2027-01-01")!.month).toBe("Jan");
    expect(flat(p).filter((d) => d.state === "run")).toHaveLength(22);
  });

  it("stays between four and five weeks, however near or far the date is", () => {
    expect(plannerWeeks("2027-01-13", "2027-01-14").weeks).toHaveLength(4);
    expect(plannerWeeks("2027-01-14", "2027-01-14").weeks).toHaveLength(4);
    const far = plannerWeeks("2026-12-22", "2027-08-31");
    expect(far.weeks).toHaveLength(5);
    expect(far.weeks[far.row]![far.column]!.date).toBe("2027-08-31");
    expect(flat(far).some((d) => d.state === "today")).toBe(false);
  });

  it("puts a Sunday in the last column", () => {
    const p = plannerWeeks("2027-01-05", "2027-01-31");
    expect(p.column).toBe(6);
    expect(p.weeks[p.row]![6]).toMatchObject({ day: 31, state: "target" });
  });
});
