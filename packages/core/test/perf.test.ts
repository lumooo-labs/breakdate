import { expect, test } from "vitest";
import { type VirtualFile, scan } from "../src/index.js";
import { TODAY, fixtureEvents } from "./fixtures/events.js";

/** Speed limits are for a developer machine running nothing else. CI machines are slower and shared, so they get 4 times as long. */
const SLOW = (globalThis as { process?: { env: Record<string, string | undefined> } }).process?.env.CI ? 4 : 1;

function makeFiles(count: number, lines: number): VirtualFile[] {
  const files: VirtualFile[] = [];
  for (let i = 0; i < count; i++) {
    const py = i % 2 === 0;
    const out: string[] = [];
    for (let j = 0; j < lines; j++) {
      if (i % 10 === 0 && j === 100) {
        out.push(py ? `    r = client.chat.completions.create(model="gpt-4o", messages=m, temperature=0.${j % 9})` : `  const r = await client.responses.create({ model: "gpt-4.1-mini", input });`);
      } else if (py) {
        out.push(`    value_${j} = compute(data[${j}], factor=${j % 7}, label="item-${j}")  # step`);
      } else {
        out.push(`  const value${j} = compute(data[${j}], { factor: ${j % 7}, label: "item-${j}" });`);
      }
    }
    files.push({ path: `src/mod${i}/file${i}.${py ? "py" : "ts"}`, content: out.join("\n") + "\n" });
  }
  return files;
}

test("5,000 files of 200 lines scan in under 3 seconds", () => {
  const files = makeFiles(5000, 200);
  expect(files.every((f) => f.content.split("\n").length === 201)).toBe(true);
  const t0 = performance.now();
  const r = scan(files, { today: TODAY, events: fixtureEvents });
  const ms = performance.now() - t0;
  expect(r.filesScanned).toBe(5000);
  expect(r.findings.filter((f) => f.ruleId === "model-id")).toHaveLength(500);
  expect(ms).toBeLessThan(3000 * SLOW);
});
