// The sample output in the READMEs is what the CLI prints for the demo project, so it cannot go out of date.
import { afterAll, expect, test } from "vitest";
import * as fs from "node:fs";
import { cleanup, copyFixture, runCli, TODAY } from "./helpers.js";

afterAll(cleanup);

const sample = (url: URL): string => /```text\n([\s\S]*?)```/.exec(fs.readFileSync(url, "utf8"))?.[1] ?? "";
/** The last line holds the date of the data, which moves with every data update. */
const withoutDataLine = (s: string): string => s.trimEnd().split("\n").filter((l) => !l.startsWith("Breakdate ")).join("\n").trimEnd();

test.each([
  ["README.md", new URL("../../../README.md", import.meta.url)],
  ["packages/cli/README.md", new URL("../README.md", import.meta.url)],
])("the sample output in %s is the real output", async (_name, url) => {
  const r = await runCli(["check", "--today", TODAY], { cwd: copyFixture("basic"), env: { BREAKDATE_NO_TIPS: "1" } });
  expect(r.code).toBe(0);
  const block = sample(url);
  expect(withoutDataLine(block)).toBe(withoutDataLine(r.stdout));
  expect(block).toMatch(/Breakdate \d+\.\d+\.\d+\. Data as of \d{1,2} [A-Z][a-z]{2} \d{4}\. Today is 22 Dec 2026\.\n$/);
});
