// /check: the form, and /check?repo=... redirects to the canonical /check/owner/name.
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import Page from "./page";

const sp = (o: Record<string, string | string[] | undefined>) => ({ searchParams: Promise.resolve(o) });

async function redirectTarget(p: Promise<unknown>): Promise<string | null> {
  try {
    await p;
    return null;
  } catch (err) {
    const digest = String((err as { digest?: string }).digest ?? "");
    // "NEXT_REDIRECT;replace;/check/acme/app;307;"
    return digest.startsWith("NEXT_REDIRECT") ? digest.split(";")[2]! : `error: ${String(err)}`;
  }
}

describe("/check", () => {
  it.each([
    ["acme/app", "/check/acme/app"],
    ["https://github.com/Acme/App/tree/main", "/check/Acme/App"],
    ["git@github.com:acme/app.git", "/check/acme/app"],
  ])("redirects ?repo=%s to %s", async (repo, target) => {
    expect(await redirectTarget(Page(sp({ repo })))).toBe(target);
  });

  it("shows the form with an inline error for a bad name, escaped", async () => {
    const el = await Page(sp({ repo: '"><script>alert(1)</script>' }));
    const html = renderToStaticMarkup(el);
    expect(html).not.toContain("<script>");
    expect(html).toContain("That is not a GitHub repo name");
    expect(html).toContain('aria-invalid="true"');
  });

  it("shows the form and what the checker does when there is no repo", async () => {
    const html = renderToStaticMarkup(await Page(sp({})));
    expect(html).toContain("Check a public repo");
    expect(html).toContain('name="repo"');
    expect(html).toContain("Data as of");
    expect(html).toContain("50 MB download");
    expect(html).not.toMatch(/[\u2013\u2014]/);
  });
});
