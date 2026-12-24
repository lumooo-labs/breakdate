// Behind a proxy (Railway, Docker) req.url starts with the server's own address, so a redirect built
// from it sends people to https://localhost:3000. Redirects must use a path (localPath) or siteUrl().
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { localPath } from "./site";

const ROOT = path.join(__dirname, "..");
function sources(dir: string): string[] {
  return readdirSync(path.join(ROOT, dir), { recursive: true, withFileTypes: true })
    .filter((f) => f.isFile() && /\.tsx?$/.test(f.name) && !/\.test\.tsx?$/.test(f.name))
    .map((f) => path.join(f.parentPath, f.name));
}

describe("redirects", () => {
  it("are never built from req.url", () => {
    const bad = [...sources("app"), ...sources("lib")].filter((f) => /new URL\([^;\n]+,\s*(req|request)\.url\)/.test(readFileSync(f, "utf8")));
    expect(bad.map((f) => path.relative(ROOT, f))).toEqual([]);
  });

  it("localPath keeps paths and refuses anything that leaves the site", () => {
    expect(localPath("/app/billing?error=x&plan=care#top")).toBe("/app/billing?error=x&plan=care#top");
    expect(localPath("/signin?returnTo=%2Fapp")).toBe("/signin?returnTo=%2Fapp");
    for (const evil of ["https://evil.example/", "//evil.example/x", "/\\evil.example", "javascript:alert(1)"]) expect(localPath(evil), evil).toBe("/");
    expect(localPath("/.//evil.example")).toBe("/evil.example");
  });
});
