// The download path and GitHub lookups, with fetch mocked. No network.
import { describe, expect, it, vi } from "vitest";
import { CHECK_LIMITS } from "./config";
import { codeloadUrl, downloadRepo, limitsText, resolveRepo, waitText, type FetchLike } from "./github";
import { endlessStream, FAKE_SHA, fakeGitHub } from "./fake-github";
import { parseRepoInput } from "./repo-name";
import { githubTarball } from "@/test/helpers/tar";

const REF = parseRepoInput("acme/app")!;
const NOW = Date.UTC(2026, 11, 22, 12, 0, 0);
const tarball = () => new Uint8Array(githubTarball({ "src/chat.py": 'client.chat.completions.create(model="gpt-4o")\n' }, { sha: FAKE_SHA }));
const headerOf = (init: RequestInit | undefined, name: string) => (init?.headers as Record<string, string> | undefined)?.[name];

describe("codeloadUrl", () => {
  it("builds the one fixed download URL", () => {
    expect(codeloadUrl("acme", "app", FAKE_SHA)).toBe(`https://codeload.github.com/acme/app/tar.gz/${FAKE_SHA}`);
  });

  it("refuses anything that could change the host or path", () => {
    expect(() => codeloadUrl("acme", "..", FAKE_SHA)).toThrow();
    expect(() => codeloadUrl("evil.example", "app", FAKE_SHA)).toThrow();
    expect(() => codeloadUrl("acme@evil.example", "app", FAKE_SHA)).toThrow();
    expect(() => codeloadUrl("acme", "app/../../x", FAKE_SHA)).toThrow();
    expect(() => codeloadUrl("acme", "app", "main")).toThrow();
    expect(() => codeloadUrl("acme", "app", FAKE_SHA + "/../x")).toThrow();
  });
});

describe("downloadRepo", () => {
  it("downloads from codeload without a token or automatic redirects, and unpacks text files", async () => {
    const fetch = vi.fn<FetchLike>(async () => new Response(tarball()));
    const r = await downloadRepo(REF, FAKE_SHA, { fetch });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.archive.files.map((f) => f.path)).toEqual(["src/chat.py"]);
    expect(r.archive.commitSha).toBe(FAKE_SHA);
    expect(fetch).toHaveBeenCalledTimes(1);
    const [url, init] = fetch.mock.calls[0]!;
    expect(url).toBe(`https://codeload.github.com/acme/app/tar.gz/${FAKE_SHA}`);
    expect(init?.redirect).toBe("manual");
    expect(init?.signal).toBeInstanceOf(AbortSignal);
    expect(headerOf(init, "Authorization")).toBeUndefined();
  });

  it("refuses a redirect to another host and does not follow it", async () => {
    const fetch = vi.fn<FetchLike>(async () => new Response(null, { status: 302, headers: { location: "https://evil.example/x.tar.gz" } }));
    const r = await downloadRepo(REF, FAKE_SHA, { fetch });
    expect(r).toMatchObject({ ok: false, reason: "error" });
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it("refuses a protocol-relative redirect to another host", async () => {
    const fetch = vi.fn<FetchLike>(async () => new Response(null, { status: 301, headers: { location: "//evil.example/x" } }));
    expect(await downloadRepo(REF, FAKE_SHA, { fetch })).toMatchObject({ ok: false, reason: "error" });
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it("follows a redirect that stays on codeload.github.com", async () => {
    const fetch = vi.fn<FetchLike>(async (url) =>
      url.endsWith(FAKE_SHA)
        ? new Response(null, { status: 302, headers: { location: `/acme/app/tar.gz/refs/x` } })
        : new Response(tarball()),
    );
    const r = await downloadRepo(REF, FAKE_SHA, { fetch });
    expect(r.ok).toBe(true);
    expect(fetch.mock.calls.map((c) => c[0])).toEqual([
      `https://codeload.github.com/acme/app/tar.gz/${FAKE_SHA}`,
      "https://codeload.github.com/acme/app/tar.gz/refs/x",
    ]);
  });

  it("stops after too many same-host redirects", async () => {
    const fetch = vi.fn<FetchLike>(async () => new Response(null, { status: 302, headers: { location: "/loop" } }));
    expect(await downloadRepo(REF, FAKE_SHA, { fetch })).toMatchObject({ ok: false, reason: "error" });
    expect(fetch.mock.calls.length).toBeLessThanOrEqual(3);
  });

  it("refuses a response that a fetch implementation took from another host", async () => {
    const fetch = vi.fn<FetchLike>(async () => {
      const res = new Response(tarball());
      Object.defineProperty(res, "url", { value: "https://evil.example/x.tar.gz" });
      return res;
    });
    expect(await downloadRepo(REF, FAKE_SHA, { fetch })).toMatchObject({ ok: false, reason: "error" });
  });

  it("says too large from Content-Length without reading the body", async () => {
    const { stream, state } = endlessStream(new Uint8Array(1024));
    const fetch = vi.fn<FetchLike>(async () => new Response(stream, { headers: { "content-length": String(60 * 1024 * 1024) } }));
    const r = await downloadRepo(REF, FAKE_SHA, { fetch });
    expect(r).toMatchObject({ ok: false, reason: "too-large" });
    expect(r.ok === false && r.message).toContain("50 MB");
    expect(state.pulled).toBeLessThanOrEqual(1);
  });

  it("cuts off a stream with no Content-Length at the byte cap and cancels it", async () => {
    const { stream, state } = endlessStream(new Uint8Array(64 * 1024));
    const fetch = vi.fn<FetchLike>(async () => new Response(stream));
    const r = await downloadRepo(REF, FAKE_SHA, { fetch, maxBytes: 1024 * 1024 });
    expect(r).toMatchObject({ ok: false, reason: "too-large" });
    expect(state.cancelled).toBe(true);
    // 1 MB cap / 64 KB chunks: it stops right after the cap, not at the end of an endless stream.
    expect(state.pulled).toBeLessThan(20);
  });

  it("says not found for a 404 (repo deleted or turned private)", async () => {
    const fetch = vi.fn<FetchLike>(async () => new Response("Not Found", { status: 404 }));
    expect(await downloadRepo(REF, FAKE_SHA, { fetch })).toMatchObject({ ok: false, reason: "not-found" });
  });

  it("refuses a tarball for a different commit", async () => {
    const other = new Uint8Array(githubTarball({ "a.py": "x" }, { sha: "f".repeat(40) }));
    const fetch = vi.fn<FetchLike>(async () => new Response(other));
    expect(await downloadRepo(REF, FAKE_SHA, { fetch })).toMatchObject({ ok: false, reason: "error" });
  });

  it("gives up after the timeout", async () => {
    const fetch: FetchLike = (_url, init) =>
      new Promise((_resolve, reject) => {
        init?.signal?.addEventListener("abort", () => reject(init.signal!.reason));
      });
    const r = await downloadRepo(REF, FAKE_SHA, { fetch, timeoutMs: 20 });
    expect(r).toMatchObject({ ok: false, reason: "error" });
    expect(r.ok === false && r.message).toContain("too long");
  });

  it("says too large when the archive has too many files or a gzip bomb", async () => {
    const big = new Uint8Array(210 * 1024 * 1024); // zeros compress to a few hundred KB
    const { gzipSync } = await import("node:zlib");
    const bomb = new Uint8Array(gzipSync(big));
    const fetch = vi.fn<FetchLike>(async () => new Response(bomb));
    expect(await downloadRepo(REF, FAKE_SHA, { fetch })).toMatchObject({ ok: false, reason: "too-large" });
  });

  it("stops unpacking at the checker's own unpacked cap, below the shared 200 MB default", async () => {
    const { gzipSync } = await import("node:zlib");
    const bomb = new Uint8Array(gzipSync(new Uint8Array(CHECK_LIMITS.unpackedBytes + 1024 * 1024)));
    const fetch = vi.fn<FetchLike>(async () => new Response(bomb));
    const r = await downloadRepo(REF, FAKE_SHA, { fetch });
    expect(r).toMatchObject({ ok: false, reason: "too-large" });
    expect(r.ok === false && r.message).toContain(limitsText());
  });

  it("says too large when the repo holds more text than the checker scans", async () => {
    const files = { "a.py": "x = 1\n".repeat(2000), "b.py": "y = 2\n".repeat(2000) };
    const fetch = vi.fn<FetchLike>(async () => new Response(new Uint8Array(githubTarball(files, { sha: FAKE_SHA }))));
    expect(await downloadRepo(REF, FAKE_SHA, { fetch, maxTextBytes: 20_000 })).toMatchObject({ ok: false, reason: "too-large" });
    expect(await downloadRepo(REF, FAKE_SHA, { fetch, maxTextBytes: 30_000 })).toMatchObject({ ok: true });
  });
});

describe("limitsText", () => {
  it("names every web limit", () => {
    expect(limitsText()).toBe("50 MB download, 150 MB unpacked, 64 MB of text and 20,000 files");
  });
});

describe("resolveRepo", () => {
  it("returns the canonical name, default branch and head commit", async () => {
    const gh = fakeGitHub([{ fullName: "Acme/App", defaultBranch: "trunk" }]);
    const r = await resolveRepo(REF, { fetch: gh.fetch, nowMs: NOW });
    expect(r).toMatchObject({ ok: true, defaultBranch: "trunk", sha: FAKE_SHA });
    expect(r.ok && r.ref.fullName).toBe("Acme/App");
    expect(gh.calls.map((c) => c.url)).toEqual([
      "https://api.github.com/repos/acme/app",
      "https://api.github.com/repos/Acme/App/commits?sha=trunk&per_page=1",
    ]);
    expect(headerOf(gh.calls[0]!.init, "Authorization")).toBeUndefined();
    expect(headerOf(gh.calls[0]!.init, "User-Agent")).toBeTruthy();
  });

  it("sends the token to api.github.com when one is set", async () => {
    const gh = fakeGitHub([{ fullName: "acme/app" }]);
    await resolveRepo(REF, { fetch: gh.fetch, token: "test-token-value", nowMs: NOW });
    expect(headerOf(gh.calls[0]!.init, "Authorization")).toBe("Bearer test-token-value");
  });

  it("encodes branch names in the query", async () => {
    const gh = fakeGitHub([{ fullName: "acme/app", defaultBranch: "release/2026 & co" }]);
    await resolveRepo(REF, { fetch: gh.fetch, nowMs: NOW });
    expect(gh.calls[1]!.url).toBe("https://api.github.com/repos/acme/app/commits?sha=release%2F2026%20%26%20co&per_page=1");
  });

  it("says not found for a missing repo, and for a private one without a token", async () => {
    const gh = fakeGitHub([{ fullName: "acme/secret", private: true }]);
    expect(await resolveRepo(parseRepoInput("acme/nope")!, { fetch: gh.fetch, nowMs: NOW })).toMatchObject({ ok: false, reason: "not-found" });
    expect(await resolveRepo(parseRepoInput("acme/secret")!, { fetch: gh.fetch, nowMs: NOW })).toMatchObject({ ok: false, reason: "not-found" });
  });

  it("says private when the token can see a private repo, and never asks for its commits", async () => {
    const gh = fakeGitHub([{ fullName: "acme/secret", private: true }]);
    const r = await resolveRepo(parseRepoInput("acme/secret")!, { fetch: gh.fetch, token: "t", nowMs: NOW });
    expect(r).toMatchObject({ ok: false, reason: "private" });
    expect(gh.calls).toHaveLength(1);
  });

  it("says when a repo has no commits", async () => {
    const gh = fakeGitHub([{ fullName: "acme/app", empty: true }]);
    const r = await resolveRepo(REF, { fetch: gh.fetch, nowMs: NOW });
    expect(r).toMatchObject({ ok: false, reason: "not-found" });
    expect(r.ok === false && r.message).toContain("no commits");
  });

  it("reports GitHub's rate limit honestly, with the wait", async () => {
    const reset = Math.floor(NOW / 1000) + 600;
    const fetch = vi.fn<FetchLike>(async () =>
      Response.json({ message: "API rate limit exceeded" }, { status: 403, headers: { "x-ratelimit-remaining": "0", "x-ratelimit-reset": String(reset) } }),
    );
    const r = await resolveRepo(REF, { fetch, nowMs: NOW });
    expect(r).toMatchObject({ ok: false, reason: "rate-limited", retryAfterSeconds: 600 });
    expect(r.ok === false && r.message).toContain("in 10 minutes");
  });

  it("reports secondary rate limits from Retry-After", async () => {
    const fetch = vi.fn<FetchLike>(async () => new Response("slow down", { status: 429, headers: { "retry-after": "30" } }));
    expect(await resolveRepo(REF, { fetch, nowMs: NOW })).toMatchObject({ ok: false, reason: "rate-limited", retryAfterSeconds: 30 });
  });

  it("retries without the token when GitHub rejects it", async () => {
    const gh = fakeGitHub([{ fullName: "acme/app" }]);
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const fetch = vi.fn<FetchLike>(async (url, init) =>
      headerOf(init, "Authorization") ? Response.json({ message: "Bad credentials" }, { status: 401 }) : gh.fetch(url, init),
    );
    const r = await resolveRepo(REF, { fetch, token: "expired", nowMs: NOW });
    expect(r.ok).toBe(true);
    expect(warn.mock.calls.flat().join(" ")).not.toContain("expired");
    warn.mockRestore();
  });

  it("refuses an API redirect to another host", async () => {
    const fetch = vi.fn<FetchLike>(async () => new Response(null, { status: 301, headers: { location: "https://evil.example/repos/1" } }));
    expect(await resolveRepo(REF, { fetch, nowMs: NOW })).toMatchObject({ ok: false, reason: "error" });
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it("follows a same-host API redirect (renamed repo)", async () => {
    const gh = fakeGitHub([{ fullName: "acme/new-name" }]);
    const fetch = vi.fn<FetchLike>(async (url, init) =>
      url === "https://api.github.com/repos/acme/app"
        ? new Response(null, { status: 301, headers: { location: "https://api.github.com/repos/acme/new-name" } })
        : gh.fetch(url, init),
    );
    const r = await resolveRepo(REF, { fetch, nowMs: NOW });
    expect(r.ok && r.ref.fullName).toBe("acme/new-name");
  });

  it("handles network errors and odd answers without throwing", async () => {
    const down = vi.fn<FetchLike>(async () => {
      throw new TypeError("fetch failed");
    });
    expect(await resolveRepo(REF, { fetch: down, nowMs: NOW })).toMatchObject({ ok: false, reason: "error" });
    const junk = vi.fn<FetchLike>(async () => new Response("<html>", { status: 200 }));
    expect(await resolveRepo(REF, { fetch: junk, nowMs: NOW })).toMatchObject({ ok: false, reason: "error" });
    const badName = vi.fn<FetchLike>(async () => Response.json({ full_name: "../../x", default_branch: "main" }));
    expect(await resolveRepo(REF, { fetch: badName, nowMs: NOW })).toMatchObject({ ok: false, reason: "error" });
  });
});

describe("waitText", () => {
  it("words waits plainly", () => {
    expect(waitText(1)).toBe("in 1 second");
    expect(waitText(45)).toBe("in 45 seconds");
    expect(waitText(60)).toBe("in 1 minute");
    expect(waitText(61)).toBe("in 2 minutes");
    expect(waitText(7200)).toBe("in 2 hours");
  });
});
