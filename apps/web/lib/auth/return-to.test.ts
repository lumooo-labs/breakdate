import { describe, expect, it } from "vitest";
import { DEFAULT_RETURN_TO, safeReturnTo } from "./return-to";

describe("safeReturnTo", () => {
  it("keeps same-site relative paths with query and hash", () => {
    expect(safeReturnTo("/app")).toBe("/app");
    expect(safeReturnTo("/app/projects/42?tab=findings#top")).toBe("/app/projects/42?tab=findings#top");
    expect(safeReturnTo("/check?repo=owner/name")).toBe("/check?repo=owner/name");
    expect(safeReturnTo("/")).toBe("/");
  });

  it("rejects open redirects", () => {
    const attacks = [
      "https://evil.example",
      "http://evil.example/app",
      "//evil.example",
      "//evil.example/app",
      "///evil.example",
      "/\\evil.example",
      "\\\\evil.example",
      "/\t/evil.example",
      "/\n/evil.example",
      "/.//evil.example",
      "/./..//evil.example",
      "javascript:alert(1)",
      "data:text/html,hi",
      " /app",
      "app",
      "evil.example",
      "/%0d%0aSet-Cookie:x",
    ];
    for (const a of attacks) {
      const out = safeReturnTo(a);
      expect(out.startsWith("/") && !out.startsWith("//") && !out.startsWith("/\\"), a).toBe(true);
      expect(new URL(out, "https://breakdate.dev").origin, a).toBe("https://breakdate.dev");
    }
    expect(safeReturnTo("https://evil.example")).toBe(DEFAULT_RETURN_TO);
    expect(safeReturnTo("//evil.example")).toBe(DEFAULT_RETURN_TO);
    expect(safeReturnTo("/.//evil.example")).toBe(DEFAULT_RETURN_TO);
    expect(safeReturnTo("/\t/evil.example")).toBe(DEFAULT_RETURN_TO);
  });

  it("rejects sign-in routes, empty, non-strings and very long input", () => {
    expect(safeReturnTo("/api/auth/login")).toBe(DEFAULT_RETURN_TO);
    expect(safeReturnTo("/api/auth/logout")).toBe(DEFAULT_RETURN_TO);
    expect(safeReturnTo("")).toBe(DEFAULT_RETURN_TO);
    expect(safeReturnTo(null)).toBe(DEFAULT_RETURN_TO);
    expect(safeReturnTo(undefined)).toBe(DEFAULT_RETURN_TO);
    expect(safeReturnTo("/" + "a".repeat(3000))).toBe(DEFAULT_RETURN_TO);
  });

  it("uses the given fallback", () => {
    expect(safeReturnTo("//evil", "/")).toBe("/");
  });
});
