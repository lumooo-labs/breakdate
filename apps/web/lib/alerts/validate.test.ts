import { describe, expect, it } from "vitest";
import { isBot, normalizeEmail, normalizeRepo, parseSubscribeFields } from "./validate";

describe("normalizeEmail", () => {
  it("trims and lowercases good addresses", () => {
    expect(normalizeEmail("  Dev.Team+alerts@Example.COM ")).toBe("dev.team+alerts@example.com");
    expect(normalizeEmail("a@b.io")).toBe("a@b.io");
  });

  it("refuses things that are not addresses", () => {
    for (const bad of ["", "dev", "dev@", "@example.com", "dev@example", "dev@@example.com", "dev @example.com", "dev@exa mple.com", ".dev@example.com", "dev.@example.com", "de..v@example.com", "a@b.c", "dev@example.com\nBcc: x@y.z", `${"a".repeat(250)}@example.com`, 42, null]) {
      expect(normalizeEmail(bad), String(bad)).toBeNull();
    }
  });
});

describe("normalizeRepo", () => {
  it("accepts owner/name and github.com links", () => {
    expect(normalizeRepo("lumooo-labs/breakdate")).toBe("lumooo-labs/breakdate");
    expect(normalizeRepo(" https://github.com/openai/openai-python ")).toBe("openai/openai-python");
    expect(normalizeRepo("github.com/openai/openai-python.git")).toBe("openai/openai-python");
    expect(normalizeRepo("https://www.github.com/vercel/next.js/tree/canary/docs?x=1")).toBe("vercel/next.js");
  });

  it("returns undefined for empty and null for junk", () => {
    expect(normalizeRepo("")).toBeUndefined();
    expect(normalizeRepo("   ")).toBeUndefined();
    expect(normalizeRepo(undefined)).toBeUndefined();
    for (const bad of ["breakdate", "-bad/name", "bad-/name", "a--b/name", "owner/..", "owner/.", "owner/na me", "own<er/x", "x".repeat(40) + "/y", 5]) {
      expect(normalizeRepo(bad), String(bad)).toBeNull();
    }
  });
});

describe("parseSubscribeFields", () => {
  it("implies the weekly Switch List when there is no repo", () => {
    expect(parseSubscribeFields({ email: "a@example.com" })).toEqual({ ok: true, value: { email: "a@example.com", repo: null, weekly: true } });
    expect(parseSubscribeFields({ email: "a@example.com", repo: "a/b" })).toEqual({ ok: true, value: { email: "a@example.com", repo: "a/b", weekly: false } });
    expect(parseSubscribeFields({ email: "a@example.com", repo: "a/b", weekly: "1" })).toEqual({ ok: true, value: { email: "a@example.com", repo: "a/b", weekly: true } });
  });

  it("reports each bad field", () => {
    expect(parseSubscribeFields({ email: "nope", repo: "x" })).toEqual({
      ok: false,
      errors: { email: expect.any(String), repo: expect.any(String) },
    });
  });

  it("spots the honeypot", () => {
    expect(isBot({ website: "" })).toBe(false);
    expect(isBot({})).toBe(false);
    expect(isBot({ website: "http://spam.example" })).toBe(true);
  });
});
