// /check/owner/name: requests that another site started (an <img>, a link, a frame) never start a
// check or spend the shared GitHub budget. A real (in-memory) database, GitHub faked through fetch.
import { existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createElement, Suspense, type ComponentType } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { scans } from "@/lib/db/schema";
import { resetEnvCache } from "@/lib/env";
import { fakeGitHub } from "@/lib/checker/fake-github";
import { useTestDb } from "@/test/helpers/db";
import { renderDone, renderStreamed, stripComments } from "@/test/helpers/render";

const request = vi.hoisted(() => ({ headers: new Headers() }));
vi.mock("next/headers", () => ({ headers: async () => request.headers }));

const { default: Page } = await import("./page");

const t = useTestDb();
const NOW = new Date("2026-12-22T10:00:00Z");
const FILES = { "app.py": 'client.chat.completions.create(model="gpt-4o", messages=[])\n' };

const SAME_SITE = { "sec-fetch-site": "same-origin", "sec-fetch-mode": "navigate", "sec-fetch-dest": "document", "x-forwarded-for": "203.0.113.7" };
const IMG_ON_OTHER_SITE = { "sec-fetch-site": "cross-site", "sec-fetch-mode": "no-cors", "sec-fetch-dest": "image", "x-forwarded-for": "198.51.100.9" };
const LINK_ON_OTHER_SITE = { "sec-fetch-site": "cross-site", "sec-fetch-mode": "navigate", "sec-fetch-dest": "document", "sec-fetch-user": "?1" };

// The finished page. A fresh check streams (a Suspense boundary), so this waits for it to finish.
async function render(path: { owner: string; repo: string }, headers: Record<string, string>, query: Record<string, string> = {}) {
  request.headers = new Headers(headers);
  const el = await Page({ params: Promise.resolve(path), searchParams: Promise.resolve(query) });
  return renderDone(el);
}

// What Next.js sends: a loading.tsx in this segment would wrap the page in a Suspense boundary, and
// its fallback goes out first whenever the page awaits anything, even a 30 ms database read.
const LOADING_FILE = path.join(path.dirname(fileURLToPath(import.meta.url)), "loading.tsx");

async function served(headers: Record<string, string>, query: Record<string, string> = {}, repo = "app") {
  request.headers = new Headers(headers);
  const page = Page({ params: Promise.resolve({ owner: "acme", repo }), searchParams: Promise.resolve(query) });
  if (!existsSync(LOADING_FILE)) return renderStreamed(await page);
  const Loading = ((await import(/* @vite-ignore */ LOADING_FILE)) as { default: ComponentType }).default;
  return renderStreamed(<Suspense fallback={createElement(Loading)}>{page}</Suspense>);
}

let gh: ReturnType<typeof fakeGitHub>;

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(NOW);
  process.env.SESSION_SECRET = "page-test-secret-at-least-32-characters";
  resetEnvCache();
  gh = fakeGitHub([{ fullName: "Acme/App", files: FILES }]);
  vi.stubGlobal("fetch", gh.fetch);
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  delete process.env.SESSION_SECRET;
  resetEnvCache();
});

describe("/check/[owner]/[repo]", () => {
  it("runs a check for a person on this site", async () => {
    const html = await render({ owner: "acme", repo: "app" }, SAME_SITE);
    expect(html).toContain("Breaks in 23 days");
    expect(gh.downloads()).toHaveLength(1);
  });

  it("does not start a check for an <img> or a link on another site, and offers a button instead", async () => {
    for (const headers of [IMG_ON_OTHER_SITE, LINK_ON_OTHER_SITE]) {
      const html = await render({ owner: "acme", repo: "app" }, headers, { fresh: "1" });
      expect(html).toContain("Not checked yet");
      expect(html).toContain('action="/check/acme/app"');
    }
    expect(gh.calls).toHaveLength(0);
    expect(await t.db.select().from(scans)).toHaveLength(0);
  });

  it("shows the stored result to another site's visitors without asking GitHub, and says when it is from an earlier day", async () => {
    await render({ owner: "acme", repo: "app" }, SAME_SITE);
    const calls = gh.calls.length;
    const today = await render({ owner: "Acme", repo: "App" }, LINK_ON_OTHER_SITE, { fresh: "1" });
    expect(today).toContain("Breaks in 23 days");
    expect(today).not.toContain("saved result from");
    vi.setSystemTime(new Date("2026-12-25T10:00:00Z"));
    const later = await render({ owner: "acme", repo: "app" }, IMG_ON_OTHER_SITE, { fresh: "1" });
    expect(later).toContain("Breaks in 20 days");
    expect(later).toContain("This is the saved result from 22 Dec 2026.");
    expect(gh.calls.length).toBe(calls);
  });

  it("honours ?fresh=1 only for requests from this site, not for scripts and crawlers without Fetch Metadata", async () => {
    await render({ owner: "acme", repo: "app" }, SAME_SITE);
    const calls = gh.calls.length;
    await render({ owner: "acme", repo: "app" }, { "user-agent": "crawler" }, { fresh: "1" });
    expect(gh.calls.length).toBe(calls); // the lookup from a minute ago is reused
    await render({ owner: "acme", repo: "app" }, SAME_SITE, { fresh: "1" });
    expect(gh.calls.length).toBeGreaterThan(calls);
  });

  it("refuses names that are not valid", async () => {
    const html = await render({ owner: "acme", repo: ".." }, SAME_SITE);
    expect(html).toContain("That is not a repo name");
    expect(gh.calls).toHaveLength(0);
  });
});

describe("/check/[owner]/[repo] loading screen", () => {
  it("sends a cached result with one h1 and no loading text", async () => {
    await served(SAME_SITE);
    const downloads = gh.downloads().length;
    const html = await served(SAME_SITE);
    expect(gh.downloads()).toHaveLength(downloads);
    expect(stripComments(html)).toContain("Breaks in 23 days");
    expect(html.match(/<h1[ >]/g)).toHaveLength(1);
    expect(html).not.toContain("Checking the repo");
    expect(html).not.toContain("can take up to a minute");
  });

  it("sends a remembered failure (no such repo) at once too, without the loading screen", async () => {
    await served(SAME_SITE, {}, "gone");
    const calls = gh.calls.length;
    const html = await served(SAME_SITE, {}, "gone");
    expect(gh.calls.length).toBe(calls);
    expect(html).toContain("Repo not found");
    expect(html.match(/<h1[ >]/g)).toHaveLength(1);
    expect(html).not.toContain("Checking the repo");
  });

  it("streams the loading screen first while a fresh check runs, then the result", async () => {
    const html = stripComments(await served(SAME_SITE));
    expect(gh.downloads()).toHaveLength(1);
    expect(html).toContain("Checking the repo");
    expect(html).toContain("A large repo can take up to a minute.");
    expect(html.indexOf("Checking the repo")).toBeLessThan(html.indexOf("Breaks in 23 days"));
  });

  it("shows the loading screen for Check the latest commit (?fresh=1), which always asks GitHub", async () => {
    await served(SAME_SITE);
    const html = await served(SAME_SITE, { fresh: "1" });
    expect(html).toContain("Checking the repo");
  });
});
