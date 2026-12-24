// Layout guards for the shared CSS (components/ui, components/site). Owner: web-scaffold.
// These read the CSS as text: no browser here, so they check the rules that caused real bugs.
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const root = path.resolve(__dirname, "..");
const files = ["ui", "site"].flatMap((dir) =>
  readdirSync(path.join(root, dir))
    .filter((f) => f.endsWith(".module.css"))
    .map((f) => path.join(root, dir, f)),
);

/** Innermost "selector { declarations }" blocks, with comments removed. */
function rules(css: string): { selector: string; body: string }[] {
  const clean = css.replace(/\/\*[\s\S]*?\*\//g, "");
  return [...clean.matchAll(/([^{}]+)\{([^{}]*)\}/g)].map((m) => ({ selector: m[1]!.trim(), body: m[2]! }));
}

describe("shared CSS", () => {
  it("finds the CSS modules", () => {
    expect(files.some((f) => f.endsWith("Table.module.css"))).toBe(true);
    expect(files.some((f) => f.endsWith("Footer.module.css"))).toBe(true);
  });

  // A scroll box without position lets absolutely positioned children (.visually-hidden text)
  // escape it and widen the whole page: /models was 672px wide on a 375px phone.
  it("gives every scroll box a position, so hidden text cannot widen the page", () => {
    const offenders: string[] = [];
    for (const file of files) {
      for (const r of rules(readFileSync(file, "utf8"))) {
        const scrolls = /(^|;|\s)overflow(-x)?\s*:\s*(auto|scroll)/.test(r.body);
        const positioned = /(^|;|\s)position\s*:\s*(relative|absolute|sticky|fixed)/.test(r.body);
        if (scrolls && !positioned) offenders.push(`${path.basename(file)} ${r.selector}`);
      }
    }
    expect(offenders).toEqual([]);
  });

  it("keeps the table wrapper positioned", () => {
    const wrap = rules(readFileSync(path.join(root, "ui/Table.module.css"), "utf8")).find((r) => r.selector === ".wrap");
    expect(wrap?.body).toMatch(/position:\s*relative/);
    expect(wrap?.body).toMatch(/overflow-x:\s*auto/);
  });

  // The footer grid used minmax(14rem, ...) + 3 x minmax(9rem, ...): at 769 to 790px wide it
  // needed more room than the page had.
  it("lets footer columns shrink below their content minimum on mid widths", () => {
    const grid = rules(readFileSync(path.join(root, "site/Footer.module.css"), "utf8")).find((r) => r.selector === ".grid");
    const columns = /grid-template-columns:\s*([^;]+);/.exec(grid?.body ?? "")?.[1] ?? "";
    expect(columns).toContain("minmax(0,");
    expect(columns).not.toMatch(/minmax\(\s*\d+(\.\d+)?rem/);
  });
});
