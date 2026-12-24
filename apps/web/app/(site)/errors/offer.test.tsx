// /errors/*: every error page ends with the paid box, after the free steps, and shows it once.
import { renderToStaticMarkup } from "react-dom/server";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { ERROR_PAGES } from "@/lib/public/errors";
import ModelNotFoundPage from "./model-not-found/page";
import ErrorSlugPage from "./[slug]/page";

beforeAll(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-12-22T12:00:00Z"));
});
afterAll(() => vi.useRealTimers());

const text = (m: string) =>
  m.replace(/<[^>]+>/g, " ").replace(/&quot;/g, '"').replace(/&#x27;/g, "'").replace(/&amp;/g, "&").replace(/\s+/g, " ");
const count = (hay: string, needle: string) => hay.split(needle).length - 1;
const FIX = "No terminal, or a private repo?";
const CARE = "Look after private repos or client apps?";

describe("model-not-found (Breakdate can fix these OpenAI models)", () => {
  it("offers Fix-now once, after the steps and the free check", () => {
    const m = renderToStaticMarkup(ModelNotFoundPage());
    const t = text(m);
    expect(count(t, FIX)).toBe(1);
    const box = t.indexOf(FIX);
    expect(box).toBeGreaterThan(t.indexOf("Check in this order"));
    expect(box).toBeGreaterThan(t.indexOf("Find every line that uses a retired model"));
    expect(t).toContain("Fix-now is $19 once: a full scan of the repo and a fix pull request");
    expect(t).toContain("Care is $29 a month for 10 projects");
    expect(m).not.toMatch(/<dialog|role="dialog"|aria-modal/);
    expect(m).not.toMatch(/[\u2013\u2014]/);
  });
});

describe("other error pages", () => {
  it("each get one paid box after the free check: Fix-now only where Breakdate can fix the code", async () => {
    const others = ERROR_PAGES.filter((p) => p.slug !== "model-not-found");
    expect(others.length).toBeGreaterThan(0);
    for (const p of others) {
      const t = text(renderToStaticMarkup(await ErrorSlugPage({ params: Promise.resolve({ slug: p.slug }) })));
      const heading = p.fixNow ? FIX : CARE;
      expect(count(t, heading), p.slug).toBe(1);
      expect(count(t, p.fixNow ? CARE : FIX), p.slug).toBe(0);
      expect(t.indexOf(heading), p.slug).toBeGreaterThan(t.indexOf("Find every line that uses a retired model"));
      expect(t.includes("Fix-now"), p.slug).toBe(Boolean(p.fixNow));
      expect(t, p.slug).toContain("Care is $29 a month for 10 projects");
    }
  });
});
