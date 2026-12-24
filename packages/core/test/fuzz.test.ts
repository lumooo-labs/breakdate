import { expect, test } from "vitest";
import { applyEdits, planFixes, scan } from "../src/index.js";
import { corpus } from "./fixtures/corpus.js";
import { TODAY, fixtureEvents } from "./fixtures/events.js";

// Small deterministic PRNG so failures are reproducible.
function rng(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 2 ** 32;
  };
}

test("broken and spliced snippets never throw, never plan overlapping edits, and fix in one run", () => {
  const rand = rng(42);
  const pick = <T,>(a: T[]): T => a[Math.floor(rand() * a.length)]!;
  const sources = corpus.filter((c) => c.content.length < 5000);
  for (let i = 0; i < 1500; i++) {
    const a = pick(sources);
    const b = pick(sources);
    const cut = Math.floor(rand() * a.content.length);
    const cut2 = Math.floor(rand() * b.content.length);
    const mode = i % 3;
    const content =
      mode === 0 ? a.content.slice(0, cut) : mode === 1 ? a.content.slice(cut) + b.content.slice(0, cut2) : a.content.slice(0, cut) + "\n" + b.content;
    const files = [{ path: a.path, content }];
    const result = scan(files, { today: TODAY, events: fixtureEvents, includeDocs: true });
    const plan = planFixes(files, result, { today: TODAY, events: fixtureEvents });
    const after = applyEdits(files, plan.edits);
    const again = scan(after, { today: TODAY, events: fixtureEvents, includeDocs: true });
    const plan2 = planFixes(after, again, { today: TODAY, events: fixtureEvents });
    expect(plan2.edits, `second run changed more in a mix of ${a.name} / ${b.name}`).toEqual([]);
  }
});
