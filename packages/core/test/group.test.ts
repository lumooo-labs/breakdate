import { describe, expect, test } from "vitest";
import { type Finding, groupFindings, scan } from "../src/index.js";
import { TODAY, fixtureEvents } from "./fixtures/events.js";

function f(p: Partial<Finding> & Pick<Finding, "eventId" | "date" | "file" | "line">): Finding {
  return {
    ruleId: "model-id",
    column: 1,
    match: "gpt-4o",
    model: "gpt-4o",
    daysLeft: 0,
    severity: "breaks",
    context: "code",
    message: "x",
    fixable: false,
    confidence: "official",
    ...p,
  };
}

describe("groupFindings", () => {
  test("no findings, no groups", () => {
    expect(groupFindings([])).toEqual([]);
  });

  test("one group per event, date first then event id, with counts", () => {
    const a1 = f({ eventId: "openai-2027-01-14-gpt-4o", date: "2027-01-14", daysLeft: 23, file: "b.py", line: 9, fixable: true });
    const a2 = f({ eventId: "openai-2027-01-14-gpt-4o", date: "2027-01-14", daysLeft: 23, file: "a.py", line: 3 });
    const risk = f({
      eventId: "openai-2027-01-14-gpt-4o",
      date: "2027-01-14",
      daysLeft: 23,
      file: "a.py",
      line: 4,
      ruleId: "param-temperature",
      severity: "changes",
      fixable: true,
    });
    const b = f({ eventId: "openai-2027-01-14-gpt-4.1", date: "2027-01-14", daysLeft: 23, file: "c.ts", line: 1, fixable: true });
    const early = f({ eventId: "openai-2027-01-06-tts-1", date: "2027-01-06", daysLeft: 15, file: "z.py", line: 2, confidence: "tracker" });
    const price = f({ eventId: "example-2027-02-01-example-priced-model", date: "2027-02-01", daysLeft: 41, file: "p.py", line: 1, severity: "changes" });
    const input = [price, a1, b, risk, early, a2];
    const copy = [...input];
    const groups = groupFindings(input);
    expect(input).toEqual(copy);
    expect(groups.map((g) => [g.date, g.eventId, g.total, g.breaking, g.fixable])).toEqual([
      ["2027-01-06", "openai-2027-01-06-tts-1", 1, 1, 0],
      ["2027-01-14", "openai-2027-01-14-gpt-4.1", 1, 1, 1],
      ["2027-01-14", "openai-2027-01-14-gpt-4o", 3, 2, 2],
      ["2027-02-01", "example-2027-02-01-example-priced-model", 1, 0, 0],
    ]);
    expect(groups[0]!.daysLeft).toBe(15);
    expect(groups[0]!.confidence).toBe("tracker");
    // findings inside a group are in file, line, column order
    expect(groups[2]!.findings).toEqual([a2, risk, a1]);
  });

  test("the result does not depend on input order", () => {
    const xs = [
      f({ eventId: "e-b", date: "2027-03-01", file: "a", line: 1 }),
      f({ eventId: "e-a", date: "2027-03-01", file: "a", line: 2 }),
      f({ eventId: "e-c", date: "2027-01-01", file: "a", line: 3 }),
    ];
    const one = groupFindings(xs);
    const two = groupFindings([...xs].reverse());
    expect(two).toEqual(one);
    expect(one.map((g) => g.eventId)).toEqual(["e-c", "e-a", "e-b"]);
  });

  test("works on a real scan result", () => {
    const files = [
      { path: "a.py", content: 'client.chat.completions.create(model="gpt-4o", messages=m, temperature=0)\n' },
      { path: "b.py", content: 'client.audio.speech.create(model="tts-1", voice="alloy", input="x")\n' },
    ];
    const r = scan(files, { today: TODAY, events: fixtureEvents });
    const groups = groupFindings(r.findings);
    expect(groups.reduce((n, g) => n + g.total, 0)).toBe(r.findings.length);
    expect(groups.map((g) => [g.eventId, g.breaking, g.fixable])).toEqual([
      ["openai-2027-01-06-tts-1", 1, 0],
      ["openai-2027-01-14-gpt-4o", 1, 2],
    ]);
  });
});
