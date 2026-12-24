// The full-list pages under /check/owner/name: every stored finding (50 a page, or one event's),
// every stored manual step, and the stored diff as text. They read the stored result only: no
// GitHub call, no new check. A real (in-memory) database, GitHub faked through fetch.
import { existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createElement, Suspense, type ComponentType, type ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { resetEnvCache } from "@/lib/env";
import { fakeGitHub, FAKE_SHA } from "@/lib/checker/fake-github";
import { useTestDb } from "@/test/helpers/db";
import { renderDone, renderStreamed } from "@/test/helpers/render";

const request = vi.hoisted(() => ({ headers: new Headers() }));
vi.mock("next/headers", () => ({ headers: async () => request.headers }));

const { default: ResultPage } = await import("./page");
const findings = await import("./findings/page");
const steps = await import("./steps/page");
const { GET: diffGet } = await import("./fix.diff/route");

useTestDb();
const NOW = new Date("2026-12-22T10:00:00Z");

// 60 safe fixes (Chat Completions calls) and 3 manual steps (env values), so the findings take two pages.
const CALLS = Array.from({ length: 60 }, (_, i) => `r${i} = client.chat.completions.create(model="gpt-4o", messages=[])`).join("\n");
const FILES = {
  "app.py": `${CALLS}\n`,
  ".env": "OPENAI_MODEL=gpt-4o-mini\nSUMMARY_MODEL=gpt-4o\nFALLBACK_MODEL=gpt-4.1\n",
};
const SAME_SITE = { "sec-fetch-site": "same-origin", "sec-fetch-mode": "navigate", "sec-fetch-dest": "document", "x-forwarded-for": "203.0.113.7" };

type Q = Record<string, string>;
const params = (owner = "acme", repo = "app") => Promise.resolve({ owner, repo });
const html = async (el: Promise<React.ReactElement> | React.ReactElement) => renderToStaticMarkup(await el);
const text = (m: string) => m.replace(/<[^>]+>/g, " ").replace(/&quot;/g, '"').replace(/&#x27;/g, "'").replace(/&amp;/g, "&").replace(/\s+/g, " ");

let gh: ReturnType<typeof fakeGitHub>;

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(NOW);
  process.env.SESSION_SECRET = "lists-test-secret-at-least-32-characters";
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

async function checkFirst() {
  request.headers = new Headers(SAME_SITE);
  // The first check streams (a Suspense boundary), so wait for it to finish.
  const m = await renderDone(await ResultPage({ params: params(), searchParams: Promise.resolve({}) }));
  expect(m).toContain("Breaks in 23 days");
  return gh.calls.length;
}

const findingsPage = (q: Q = {}, owner?: string, repo?: string) => html(findings.default({ params: params(owner, repo), searchParams: Promise.resolve(q) }));

describe("/check/[owner]/[repo]/findings", () => {
  it("lists every stored finding, 50 table rows a page, with plain links between pages and back to the result", async () => {
    const calls = await checkFirst();
    const one = await findingsPage();
    expect(one.match(/<h1[ >]/g)).toHaveLength(1);
    // 50 rows: a heading row for gpt-4.1 and its finding, then a heading row for gpt-4o and 46 findings.
    expect(one.match(/\/blob\//g)).toHaveLength(48);
    expect(one.match(/scope="rowgroup"/g)).toHaveLength(2);
    expect(text(one)).toContain("Showing 1 to 48 of 63.");
    expect(one).toContain('href="/check/Acme/App/findings?page=2"');
    expect(one).toContain('href="/check/Acme/App"');
    expect(one).toContain('href="/api/check?repo=Acme%2FApp"');
    // A labelled control picks one date and event.
    expect(one).toMatch(/<label[^>]*for="f-event"/);
    expect(one).toContain('<option value="openai-2027-01-14-gpt-4o">');
    const two = await findingsPage({ page: "2" });
    expect(two.match(/\/blob\//g)).toHaveLength(15);
    expect(text(two)).toContain("Page 2 of 2");
    expect(two).toContain('href="/check/Acme/App/findings"');
    // Nonsense page numbers fall back to a real page.
    expect((await findingsPage({ page: "999" })).match(/\/blob\//g)).toHaveLength(15);
    expect((await findingsPage({ page: "-1" })).match(/\/blob\//g)).toHaveLength(48);
    expect(gh.calls.length).toBe(calls);
  });

  it("shows one event's findings with what to do and its sources", async () => {
    await checkFirst();
    const m = await findingsPage({ event: "openai-2027-01-14-gpt-4o-mini" });
    const t = text(m);
    expect(t).toContain("OpenAI shuts down gpt-4o-mini");
    expect(t).toContain("What to do");
    expect(t).toContain("Replacement: gpt-6-luna");
    expect(t).toContain("23 days left");
    expect(m.match(/\/blob\//g)).toHaveLength(1);
    const unknown = text(await findingsPage({ event: "<script>" }));
    expect(unknown).toContain("This check has no findings for that event");
    expect(unknown).not.toContain("<script>");
  });

  it("has its own canonical URL, stays out of search indexes, and offers a check when there is no saved result", async () => {
    const meta = await findings.generateMetadata({ params: params(), searchParams: Promise.resolve({ page: "2" }) });
    expect(meta.robots).toEqual({ index: false, follow: true });
    expect(meta.alternates?.canonical).toBe("/check/acme/app/findings?page=2");
    expect(findings.dynamic).toBe("force-dynamic");
    const none = await findingsPage();
    expect(none).toContain("Not checked yet");
    expect(gh.calls).toHaveLength(0);
    expect(text(await findingsPage({}, "acme", ".."))).toContain("That is not a repo name");
  });
});

describe("/check/[owner]/[repo]/steps", () => {
  it("lists every stored manual step and links the diff", async () => {
    const calls = await checkFirst();
    const m = await html(steps.default({ params: params(), searchParams: Promise.resolve({}) }));
    expect(m.match(/<h1[ >]/g)).toHaveLength(1);
    const t = text(m);
    expect(t).toContain("Steps to do by hand");
    expect(m.match(/<li/g)?.length).toBeGreaterThanOrEqual(3);
    expect(m).toContain("github.com/Acme/App/blob/");
    expect(m).toContain('href="/check/Acme/App/fix.diff"');
    expect(gh.calls.length).toBe(calls);
    const meta = await steps.generateMetadata({ params: params("Acme", "App"), searchParams: Promise.resolve({}) });
    expect(meta.alternates?.canonical).toBe("/check/Acme/App/steps");
  });
});

describe("/check/[owner]/[repo]/fix.diff", () => {
  const get = (owner = "acme", repo = "app") => diffGet(new Request(`http://localhost/check/${owner}/${repo}/fix.diff`), { params: params(owner, repo) });

  it("serves the stored diff as plain text that git apply accepts", async () => {
    const calls = await checkFirst();
    const res = await get();
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe("text/plain; charset=utf-8");
    expect(res.headers.get("x-content-type-options")).toBe("nosniff");
    const body = await res.text();
    expect(body.startsWith(`Breakdate safe fixes for Acme/App at commit ${FAKE_SHA}`)).toBe(true);
    expect(body).toContain("--- a/app.py");
    expect(body).toContain('+r0 = client.chat.completions.create(model="gpt-6-luna"');
    expect(gh.calls.length).toBe(calls);
  });

  it("answers 404 without a saved check and 400 for a bad name, never calling GitHub", async () => {
    expect((await get()).status).toBe(404);
    expect((await get("acme", "..")).status).toBe(400);
    expect(gh.calls).toHaveLength(0);
  });
});

// What Next.js sends: a loading.tsx in a segment wraps its page in a Suspense boundary, and the
// fallback goes out first (and stays for anyone without JavaScript) whenever the page awaits anything.
describe("the full-list pages are sent without a loading screen", () => {
  const here = path.dirname(fileURLToPath(import.meta.url));

  async function served(segment: "findings" | "steps", page: Promise<ReactElement>) {
    const file = path.join(here, segment, "loading.tsx");
    if (!existsSync(file)) return renderStreamed(await page);
    const Loading = ((await import(/* @vite-ignore */ file)) as { default: ComponentType }).default;
    return renderStreamed(<Suspense fallback={createElement(Loading)}>{page}</Suspense>);
  }

  it("sends the saved findings and steps alone, with one h1 and no loading text", async () => {
    await checkFirst();
    for (const [segment, page] of [
      ["findings", findings.default({ params: params(), searchParams: Promise.resolve({}) })],
      ["steps", steps.default({ params: params(), searchParams: Promise.resolve({}) })],
    ] as const) {
      const m = await served(segment, page);
      expect(m.match(/<h1[ >]/g), segment).toHaveLength(1);
      expect(m, segment).not.toContain("Loading the saved result");
    }
  });
});
