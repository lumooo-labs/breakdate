import { describe, expect, it } from "vitest";
import { ERROR_PAGES, getErrorPage } from "./errors";

describe("error pages", () => {
  it("have unique slugs, cited sources and three steps that check the ID before the date", () => {
    const slugs = ERROR_PAGES.map((p) => p.slug);
    expect(new Set(slugs).size).toBe(slugs.length);
    expect(slugs).toContain("model-not-found");
    for (const p of ERROR_PAGES) {
      expect(p.slug).toMatch(/^[a-z0-9-]+$/);
      expect(p.sources.length).toBeGreaterThan(0);
      for (const s of p.sources) {
        expect(s.url).toMatch(/^https:\/\//);
        expect(s.checkedOn).toMatch(/^\d{4}-\d{2}-\d{2}$/);
      }
      expect(p.shows.length).toBeGreaterThan(0);
      expect(p.steps.length).toBe(3);
      expect(p.description.length).toBeLessThanOrEqual(200);
    }
  });

  it("say plainly that model_not_found alone does not prove a shutdown", () => {
    const p = getErrorPage("model-not-found");
    expect(p?.meaning.join(" ")).toMatch(/does not confirm retirement/);
    expect(p?.steps[0]?.title).toMatch(/model ID/);
    expect(p?.steps[1]?.title).toMatch(/shut down/);
    expect(p?.steps[2]?.title).toBe("Fix it");
  });
});
