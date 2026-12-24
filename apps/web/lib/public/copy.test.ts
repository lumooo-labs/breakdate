// Copy rules for every file web-public owns: no em or en dashes, no hype words.
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const root = fileURLToPath(new URL("../..", import.meta.url));
const OWNED = [
  "app/(site)/page.tsx",
  "app/(site)/calendar",
  "app/(site)/models",
  "app/(site)/errors",
  "app/(site)/pricing",
  "app/(site)/licence-keys",
  "app/(site)/for-freelancers",
  "app/(site)/faq",
  "app/(site)/privacy",
  "app/(site)/terms",
  "app/sitemap.ts",
  "app/robots.ts",
  "app/feed.xml",
  "app/calendar.ics",
  "app/opengraph-image.tsx",
  "components/public",
  "lib/public",
];

function files(path: string): string[] {
  const abs = join(root, path);
  if (statSync(abs).isFile()) return [abs];
  return readdirSync(abs).flatMap((name) => files(join(path, name)));
}

const all = OWNED.flatMap(files).filter((f) => /\.(tsx?|css)$/.test(f) && !f.endsWith("copy.test.ts"));
const HYPE = /\b(revolutionary|seamless(ly)?|supercharge|game-?changer|unlock|effortless(ly)?|blazing|cutting-edge|leverage)\b/i;

describe("public copy rules", () => {
  it("finds the files", () => {
    expect(all.length).toBeGreaterThan(20);
  });

  it.each(all.map((f) => [relative(root, f), f]))("%s has no em or en dashes or hype words", (_name, file) => {
    const text = readFileSync(file, "utf8");
    expect(text).not.toMatch(/[\u2013\u2014]/);
    expect(text).not.toMatch(HYPE);
  });
});
