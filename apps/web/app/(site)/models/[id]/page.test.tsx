// /models/[id]: the paid box comes after the free steps, once, on every model page.
import { renderToStaticMarkup } from "react-dom/server";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import ModelPage from "./page";

beforeAll(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-12-22T12:00:00Z"));
});
afterAll(() => vi.useRealTimers());

const text = (m: string) =>
  m.replace(/<[^>]+>/g, " ").replace(/&quot;/g, '"').replace(/&#x27;/g, "'").replace(/&amp;/g, "&").replace(/\s+/g, " ");
const render = async (id: string) => renderToStaticMarkup(await ModelPage({ params: Promise.resolve({ id }) }));
const count = (hay: string, needle: string) => hay.split(needle).length - 1;

describe("paid box on a model Breakdate can fix (gpt-4o)", () => {
  it("sits after the safe fix, the fine-tune note and the free check, and shows once", async () => {
    const t = text(await render("gpt-4o"));
    const box = t.indexOf("No terminal, or a private repo?");
    expect(box).toBeGreaterThan(0);
    expect(count(t, "No terminal, or a private repo?")).toBe(1);
    expect(box).toBeGreaterThan(t.indexOf("The safe fix"));
    expect(box).toBeGreaterThan(t.indexOf("Fine-tunes of gpt-4o"));
    expect(box).toBeGreaterThan(t.indexOf("Check your repo for gpt-4o"));
    expect(box).toBeGreaterThan(t.indexOf("npx breakdate check"));
    expect(box).toBeLessThan(t.indexOf("Sources"));
  });

  it("offers Fix-now and Care with prices from lib/site.ts", async () => {
    const m = await render("gpt-4o");
    const t = text(m);
    expect(t).toContain("Fix-now is $19 once: a full scan of the repo and a fix pull request for the lines Breakdate can change safely");
    expect(t).toContain("Care is $29 a month for 10 projects");
    expect(m).toContain('href="/pricing#plan-fixnow"');
    expect(m).not.toMatch(/<dialog|role="dialog"|aria-modal/);
  });

  it("does not promise the founding price before billing confirms it", async () => {
    expect(text(await render("gpt-4o"))).not.toContain("Founding price");
  });
});

describe("paid box on a model Breakdate cannot change", () => {
  it("Azure (phi-4): Care only, after the free check", async () => {
    const t = text(await render("phi-4"));
    expect(t).not.toContain("Fix-now");
    const lower = t.toLowerCase();
    const check = lower.indexOf("check your repo for phi-4");
    expect(check).toBeGreaterThan(0);
    expect(lower.indexOf("look after private repos or client apps?")).toBeGreaterThan(check);
    expect(t).toMatch(/lists every line that uses phi-4 with a written step/i);
  });

  it("a model already shut down still gets the box", async () => {
    const t = text(await render("o3"));
    expect(t).toContain("o3 was shut down");
    expect(t.includes("No terminal, or a private repo?") || t.includes("Look after private repos or client apps?")).toBe(true);
  });
});
