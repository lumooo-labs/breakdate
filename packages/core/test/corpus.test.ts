import { describe, expect, test } from "vitest";
import { applyEdits, planFixes, scan, type Finding } from "../src/index.js";
import { type CorpusCase, type Expect, corpus, negatives, positives } from "./fixtures/corpus.js";
import { TODAY, fixtureEvents } from "./fixtures/events.js";

const PRIMARY = new Set(["model-id", "fine-tune-id", "endpoint"]);

function run(c: CorpusCase) {
  const files = [{ path: c.path, content: c.content }];
  const events = c.events ?? fixtureEvents;
  const result = scan(files, { today: TODAY, events, includeDocs: c.includeDocs });
  return { files, events, result };
}

const toExpect = (f: Finding): Expect => [f.ruleId, f.line, f.fixable];
const sortE = (a: Expect[]) => [...a].sort((x, y) => (x[1] - y[1]) || x[0].localeCompare(y[0]) || Number(x[2]) - Number(y[2]));

describe("corpus", () => {
  test("is big enough", () => {
    expect(corpus.length).toBeGreaterThanOrEqual(70);
    expect(negatives.length).toBeGreaterThanOrEqual(25);
    const langs = new Set(corpus.map((c) => c.path.split(".").pop()));
    for (const ext of ["py", "ts", "js", "tsx", "env", "yaml", "yml", "json", "toml", "ipynb", "md"]) {
      expect(langs.has(ext) || corpus.some((c) => c.path.endsWith(ext))).toBe(true);
    }
  });

  test("precision and recall are at least 95%", () => {
    let tp = 0;
    let fp = 0;
    let fn = 0;
    for (const c of corpus) {
      const got = run(c).result.findings.filter((f) => PRIMARY.has(f.ruleId)).map((f) => `${f.ruleId}:${f.line}`);
      const want = c.findings.map(([r, l]) => `${r}:${l}`);
      const left = [...want];
      for (const g of got) {
        const i = left.indexOf(g);
        if (i >= 0) {
          tp++;
          left.splice(i, 1);
        } else fp++;
      }
      fn += left.length;
    }
    const precision = tp / (tp + fp);
    const recall = tp / (tp + fn);
    expect(precision).toBeGreaterThanOrEqual(0.95);
    expect(recall).toBeGreaterThanOrEqual(0.95);
  });

  for (const c of positives) {
    test(`finds: ${c.name}`, () => {
      const { result } = run(c);
      const primary = result.findings.filter((f) => PRIMARY.has(f.ruleId)).map(toExpect);
      expect(sortE(primary)).toEqual(sortE(c.findings));
      if (c.extra) {
        const extra = result.findings.filter((f) => !PRIMARY.has(f.ruleId)).map(toExpect);
        expect(sortE(extra)).toEqual(sortE(c.extra));
      }
    });

    test(`fixes: ${c.name}`, () => {
      const { files, events, result } = run(c);
      const plan = planFixes(files, result, { today: TODAY, events });
      const fixable = result.findings.some((f) => f.fixable && PRIMARY.has(f.ruleId));
      if (!fixable) {
        expect(c.after).toBeUndefined();
        expect(plan.edits).toEqual([]);
        return;
      }
      expect(c.after, "fixable case needs a golden").toBeDefined();
      const after = applyEdits(files, plan.edits);
      expect(after[0]!.content).toBe(c.after);
      // idempotent: the fixed file has nothing left to fix, and planning again yields no edits
      const again = scan(after, { today: TODAY, events, includeDocs: c.includeDocs });
      expect(again.findings.filter((f) => f.fixable)).toEqual([]);
      expect(planFixes(after, again, { today: TODAY, events }).edits).toEqual([]);
    });
  }

  for (const c of positives.filter((x) => x.swapAfter !== undefined)) {
    test(`swapModelOnly fixes: ${c.name}`, () => {
      const { files, events, result } = run(c);
      // By default nothing is edited: Breakdate cannot set reasoning effort where this value is used.
      expect(planFixes(files, result, { today: TODAY, events }).edits).toEqual([]);
      const plan = planFixes(files, result, { today: TODAY, events, swapModelOnly: true });
      const after = applyEdits(files, plan.edits);
      expect(after[0]!.content).toBe(c.swapAfter);
      // Either effort is left to set by hand, or the value can come from the environment, which must change too.
      expect(plan.manual.some((m) => m.ruleId === "set-effort-none" || m.ruleId === "env-model-value")).toBe(true);
      const again = scan(after, { today: TODAY, events, includeDocs: c.includeDocs });
      expect(planFixes(after, again, { today: TODAY, events, swapModelOnly: true }).edits).toEqual([]);
    });
  }

  for (const c of negatives) {
    test(`ignores: ${c.name}`, () => {
      const { result } = run(c);
      expect(result.findings).toEqual([]);
    });
  }
});
