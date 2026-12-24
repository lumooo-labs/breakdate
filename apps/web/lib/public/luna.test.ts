import { describe, expect, it } from "vitest";
import { events } from "@breakdate/data";
import { applyEdits, LUNA_RULE, planFixes, scan } from "@breakdate/core";
import { lunaExamples, lunaMode } from "./luna";

const TODAY = "2026-12-22";
const lunaModels = [...new Set(events.filter((e) => (e.migrationRules ?? []).includes(LUNA_RULE)).flatMap((e) => e.models ?? []))];

describe("gpt-6-luna examples", () => {
  it("cover the models with the migration rule", () => {
    expect(lunaModels).toEqual(expect.arrayContaining(["gpt-4o", "gpt-4o-mini", "gpt-4.1", "gpt-4.1-mini"]));
  });

  it("use effort none only for models that never reasoned", () => {
    expect(lunaMode("gpt-4o")).toBe("effort-none");
    expect(lunaMode("gpt-4o-2024-11-20")).toBe("effort-none");
    expect(lunaMode("gpt-4.1-mini")).toBe("effort-none");
    expect(lunaMode("gpt-5.4-nano")).toBe("keep-effort");
    expect(lunaMode("gpt-5.4-nano-2026-03-17")).toBe("keep-effort");
  });

  it.each(lunaModels)("show exactly what breakdate fix writes for %s", (model) => {
    const examples = lunaExamples(model);
    expect(examples.map((e) => `${e.lang}/${e.api}`)).toEqual(["python/chat", "python/responses", "javascript/chat", "javascript/responses"]);
    const files = examples.map((e) => ({ path: e.file, content: e.before }));
    const result = scan(files, { today: TODAY });
    expect(result.findings.filter((f) => f.ruleId === "model-id")).toHaveLength(4);
    const plan = planFixes(files, result, { today: TODAY });
    const fixed = applyEdits(files, plan.edits);
    const effort = lunaMode(model) === "effort-none" ? "none" : "low";
    for (const [i, ex] of examples.entries()) {
      expect(fixed[i]?.content).toBe(ex.after);
      expect(ex.after).toContain('"gpt-6-luna"');
      expect(ex.after).toContain(`"${effort}"`);
      expect(ex.before).not.toContain("gpt-6-luna");
    }
    // Running the fix again changes nothing.
    const again = scan(fixed, { today: TODAY });
    expect(planFixes(fixed, again, { today: TODAY }).edits).toHaveLength(0);
  });
});
