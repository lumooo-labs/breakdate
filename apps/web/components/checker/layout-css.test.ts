// Layout guards for the checker CSS. No browser here, so these read the CSS as text. Owner: web-checker.
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const css = readFileSync(path.join(__dirname, "checker.module.css"), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");

/** The body of every "@media (...) { ... }" block with this condition, joined. */
function media(condition: string): string {
  const out: string[] = [];
  let at = css.indexOf(`@media ${condition}`);
  while (at >= 0) {
    let i = css.indexOf("{", at) + 1;
    const start = i;
    for (let depth = 1; depth > 0; i++) depth += css[i] === "{" ? 1 : css[i] === "}" ? -1 : 0;
    out.push(css.slice(start, i - 1));
    at = css.indexOf(`@media ${condition}`, i);
  }
  return out.join("\n");
}

/** Declarations of the rules whose selector list contains this selector. */
function decls(block: string, selector: string): string {
  return [...block.matchAll(/([^{}]+)\{([^{}]*)\}/g)]
    .filter((m) => m[1]!.split(",").some((s) => s.trim() === selector))
    .map((m) => m[2]!)
    .join(";");
}

describe("findings table on a phone", () => {
  const phone = media("(max-width: 40rem)");

  it("turns each finding into a block under 40rem, so nothing scrolls sideways", () => {
    for (const sel of [".findingTable", ".findingTable tbody", ".findingTable tr", ".findingTable td", ".findingTable th"]) {
      expect(decls(phone, sel), sel).toMatch(/display:\s*(block|grid)/);
    }
    expect(decls(phone, ".findingTable thead")).toMatch(/display:\s*none/);
    expect(decls(phone, ".findingTable tr")).toMatch(/overflow-wrap:\s*anywhere/);
    // The message column keeps a 16rem minimum in the table; a block must not.
    expect(decls(phone, ".findingTable .message")).toMatch(/min-width:\s*0/);
  });

  it("shows each finding's own date only in the stacked layout", () => {
    const outside = css.replace(/@media[^{]+\{(?:[^{}]*\{[^{}]*\})*[^{}]*\}/g, "");
    expect(decls(outside, ".rowDate")).toMatch(/display:\s*none/);
    expect(decls(phone, ".rowDate")).toMatch(/display:\s*block/);
  });
});

describe("result page order", () => {
  it("never reorders with CSS, so the reading order is the same on a phone, on a wide screen and for a screen reader", () => {
    expect(css).not.toMatch(/(?:^|[;{\s])order:\s*-?\d/);
  });
});
