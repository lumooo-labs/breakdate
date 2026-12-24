// The Docker build reads the values that static pages bake in. No Docker here, so this reads the files.
// /terms, /privacy and /faq are static: LEGAL_ENTITY_NAME and LEGAL_COUNTRY only reach them when they
// are in the environment of `next build`, so they have to be build arguments, like NEXT_PUBLIC_SITE_URL.
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const read = (name: string) => readFileSync(path.join(__dirname, name), "utf8");
const BUILD_TIME = ["NEXT_PUBLIC_SITE_URL", "LEGAL_ENTITY_NAME", "LEGAL_COUNTRY"];

/** The instructions of one stage, from its FROM line to the next. */
function stage(dockerfile: string, name: string): string {
  const parts = dockerfile.split(/^FROM /m);
  const found = parts.find((p) => new RegExp(`\\bAS ${name}\\s*$`, "m").test(p.split("\n")[0] ?? ""));
  if (!found) throw new Error(`no stage ${name}`);
  return found;
}

describe("Dockerfile", () => {
  it("passes every build-time value to `next build` as a build argument", () => {
    const build = stage(read("Dockerfile"), "build");
    const buildAt = build.indexOf("npm run build -w @breakdate/web");
    expect(buildAt).toBeGreaterThan(0);
    for (const name of BUILD_TIME) {
      const arg = build.search(new RegExp(`^ARG ${name}(=|\\s*$)`, "m"));
      expect(arg, name).toBeGreaterThanOrEqual(0);
      expect(arg, name).toBeLessThan(buildAt);
    }
  });
});

describe("docker-compose.yml", () => {
  it("hands the same values to the build from the shell", () => {
    const compose = read("docker-compose.yml");
    for (const name of BUILD_TIME) expect(compose).toContain(`${name}: \${${name}:-}`);
  });
});
