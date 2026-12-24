// Repo-level checks for the docs area: README dataset table, licences, links, issue forms and
// workflows. They catch drift between the docs and the code they describe.
import { createHash } from "node:crypto";
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { PLANS, FOUNDING, RESERVATION } from "../../apps/web/lib/site.ts";
import { RELEASE_FILES } from "../../packages/action/scripts/stage-release.mjs";
import { END, START, loadEvents, renderDataset } from "./readme-dataset.mjs";

const ROOT = fileURLToPath(new URL("../../", import.meta.url));
const read = (p) => readFileSync(join(ROOT, p), "utf8");
const exists = (p) => existsSync(join(ROOT, p));

function walk(dir, keep) {
  const out = [];
  for (const name of readdirSync(join(ROOT, dir))) {
    const rel = join(dir, name);
    if (statSync(join(ROOT, rel)).isDirectory()) out.push(...walk(rel, keep));
    else if (keep(rel)) out.push(rel);
  }
  return out;
}

/** Text files this area owns, minus tests (which name banned words on purpose) and legal texts. */
const OWNED = [
  "README.md",
  "CONTRIBUTING.md",
  "SECURITY.md",
  "CODE_OF_CONDUCT.md",
  "docs/faq.md",
  "docs/self-hosting.md",
  ...walk(".github", (p) => /\.(ya?ml|md|mjs)$/.test(p) && !p.endsWith(".test.mjs")),
];

const DASHES = /[\u2012\u2013\u2014\u2015\u2212]/u;
const HYPE = ["revolutionary", "seamless", "supercharge", "game-changer", "unlock", "effortless", "blazing", "cutting-edge", "leverage"];
const EMAIL = /[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}/g;
const ALLOWED_EMAIL = [/@(mail\.)?breakdate\.dev$/, /^build@lumooo-labs\.invalid$/, /@users\.noreply\.github\.com$/];

describe("public copy rules in docs files", () => {
  it.each(OWNED)("%s has no em or en dashes, hype words or personal email", (file) => {
    const text = read(file);
    const line = (i) => text.slice(0, i).split("\n").length;
    const dash = text.search(DASHES);
    expect(dash, `dash on line ${line(dash)}`).toBe(-1);
    for (const word of HYPE) {
      const re = new RegExp(`(^|[^a-z])${word}`, "i");
      expect(re.test(text), `hype word "${word}"`).toBe(false);
    }
    // Connection strings (scheme://user:password@host) are not email addresses.
    for (const email of text.replace(/[a-z][a-z0-9+.-]*:\/\/\S+/gi, "").match(EMAIL) ?? []) {
      expect(ALLOWED_EMAIL.some((re) => re.test(email)), `unexpected email ${email}`).toBe(true);
    }
  });
});

describe("README", () => {
  it("has an up-to-date dataset table", () => {
    const { events, asOf } = loadEvents();
    const readme = read("README.md");
    const block = readme.slice(readme.indexOf(START), readme.indexOf(END) + END.length);
    expect(block, "run: node .github/scripts/readme-dataset.mjs --write").toBe(renderDataset(events, asOf));
  });

  it("states the prices from apps/web/lib/site.ts", () => {
    const readme = read("README.md");
    const faq = read("docs/faq.md");
    for (const text of [readme, faq]) {
      expect(text).toContain(`$${PLANS.care.priceUsd}/month`);
      expect(text).toContain(`$${PLANS.agency.priceUsd}/month`);
      expect(text).toContain(`$${PLANS.fixnow.priceUsd} once`);
      // The docs never promise a founding price: the server decides whether it is on.
      expect(text).not.toContain(`$${FOUNDING.priceUsd}/month`);
      expect(text).not.toMatch(new RegExp(`first ${FOUNDING.seats}\\b`, "i"));
      expect(text).toContain(`up to ${PLANS.free.projects} public repos`);
    }
    expect(faq).toContain(`$${RESERVATION.priceUsd} licence-keys reservation`);
  });
});

describe("the Action's tag", () => {
  // The first release is v0. Third-party actions keep their own tags.
  const major = `v${JSON.parse(read("packages/action/package.json")).version.split(".")[0]}`;
  it.each(["README.md", "docs/faq.md", "packages/action/README.md", "packages/cli/README.md", "skill/SKILL.md"])("%s names no other version of our Action", (file) => {
    const text = read(file);
    const tags = [...text.matchAll(/breakdate-action@(v\d+)|`@(v\d+)`/g)].map((m) => m[1] ?? m[2]);
    expect(tags.length).toBeGreaterThan(0);
    expect(new Set(tags)).toEqual(new Set([major]));
  });
});

describe("relative links in Markdown", () => {
  const md = OWNED.filter((f) => f.endsWith(".md"));
  it.each(md)("%s links only to files that exist", (file) => {
    const text = read(file).replace(/```[\s\S]*?```/g, "");
    for (const m of text.matchAll(/\]\(([^)\s]+)\)/g)) {
      const target = m[1];
      if (/^(https?:|mailto:|#)/.test(target)) continue;
      const [path, anchor] = target.split("#");
      const resolved = relative(ROOT, join(ROOT, dirname(file), path));
      expect(exists(resolved), `${file} links to missing ${target}`).toBe(true);
      if (anchor && resolved.endsWith(".md")) {
        expect(headingSlugs(read(resolved)).has(anchor), `${file} links to missing heading ${target}`).toBe(true);
      }
    }
  });

  it.each(md)("%s links only to headings that exist in the same file", (file) => {
    const text = read(file);
    const slugs = headingSlugs(text);
    for (const m of text.replace(/```[\s\S]*?```/g, "").matchAll(/\]\(#([^)\s]+)\)/g)) {
      expect(slugs.has(m[1]), `${file} links to missing heading #${m[1]}`).toBe(true);
    }
  });
});

/** GitHub's heading anchors: lower case, punctuation dropped, spaces to hyphens. */
function headingSlugs(text) {
  const slugs = new Set();
  for (const m of text.replace(/```[\s\S]*?```/g, "").matchAll(/^#{1,6} (.+)$/gm)) {
    slugs.add(m[1].trim().toLowerCase().replace(/[^\p{L}\p{N} _-]/gu, "").replace(/ /g, "-"));
  }
  return slugs;
}

describe("licence files", () => {
  const MIT = ["packages/data", "packages/core", "packages/cli", "packages/action", "skill"];
  it.each(MIT)("%s/LICENSE is MIT, Lumooo Labs", (dir) => {
    const text = read(`${dir}/LICENSE`);
    expect(text.startsWith("MIT License\n\nCopyright (c) 2026 Lumooo Labs\n")).toBe(true);
    expect(text).toContain('THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND');
  });

  it("apps/web/LICENSE is the AGPL-3.0 text from gnu.org, unchanged", () => {
    const hash = createHash("sha256").update(readFileSync(join(ROOT, "apps/web/LICENSE"))).digest("hex");
    expect(hash).toBe("0d96a4ff68ad6d4b6f1f30f713b18d5184912ba8dd389f86aa7710db079abcb0");
  });

  it("lists/switchlist/LICENSE is the CC BY 4.0 legal code", () => {
    const text = read("lists/switchlist/LICENSE");
    expect(text.startsWith("Attribution 4.0 International")).toBe(true);
    expect(text).toContain("Creative Commons Attribution 4.0 International Public License");
    expect(text).toContain("Section 8 -- Interpretation.");
  });
});

describe("self-hosting guide matches the code", () => {
  const guide = read("docs/self-hosting.md");
  const vercel = JSON.parse(read("apps/web/vercel.json"));

  it("names routes that exist", () => {
    const routes = [...guide.matchAll(/`(\/api\/[a-z/]+)`/g)].map((m) => m[1]);
    expect(routes.length).toBeGreaterThanOrEqual(6);
    for (const route of routes) expect(exists(`apps/web/app${route}/route.ts`), route).toBe(true);
    for (const cron of vercel.crons) expect(guide).toContain(`\`${cron.path}\``);
  });

  it("names settings that are in .env.example", () => {
    const keys = new Set([...read("apps/web/.env.example").matchAll(/^#?\s*([A-Z][A-Z0-9_]+)=/gm)].map((m) => m[1]));
    const named = [...guide.matchAll(/`([A-Z][A-Z0-9]*_[A-Z0-9_]+)(?:=[^`]*)?`/g)].map((m) => m[1]);
    expect(named.length).toBeGreaterThan(10);
    for (const key of named) expect(keys.has(key), key).toBe(true);
  });

  it("lists exactly the Stripe webhook events the billing code handles", () => {
    const handled = [...read("apps/web/lib/billing/webhook.ts").matchAll(/case "([a-z_.]+)":/g)].map((m) => m[1]).sort();
    const section = guide.slice(guide.indexOf("## Payments"));
    expect([...section.matchAll(/^- `([a-z_.]+)`$/gm)].map((m) => m[1]).sort()).toEqual(handled);
  });

  it("both builds make data and core before the web app", () => {
    for (const cmd of [vercel.buildCommand, read("apps/web/Dockerfile")]) {
      const at = ["data", "core", "web"].map((p) => cmd.indexOf(`build -w @breakdate/${p}`));
      expect(at.every((x) => x > 0)).toBe(true);
      expect([...at].sort((a, b) => a - b)).toEqual(at);
    }
  });
});

describe("action claims", () => {
  it("README states the action's annotation and summary caps, not 'every line'", () => {
    const report = read("packages/action/src/report.ts");
    const rows = Number(/MAX_SUMMARY_ROWS = (\d+)/.exec(report)?.[1]);
    const cap = /ANNOTATION_CAP[^=]*= \{ error: (\d+), warning: (\d+), notice: (\d+) \}/.exec(report);
    expect(rows).toBeGreaterThan(0);
    expect(cap).not.toBeNull();
    const readme = read("README.md");
    expect(readme).not.toMatch(/every affected line gets an annotation/i);
    expect(readme).toContain(`up to ${rows} lines`);
    expect(readme).toContain(`up to ${Math.max(...cap.slice(1).map(Number))} of each kind`);
  });

  it("FAQ never says comments become manual steps (comments are never reported)", () => {
    const faq = read("docs/faq.md");
    expect(faq).toContain("A model name in a comment is never reported.");
    expect(faq).not.toMatch(/comments[^.\n]*become manual steps/i);
  });
});

describe("workflows", () => {
  it("CI is read-only, uses Node 22 and builds in dependency order", () => {
    const ci = read(".github/workflows/ci.yml");
    expect(ci).toMatch(/^permissions:\n {2}contents: read$/m);
    expect(ci).not.toMatch(/:\s*write\b/);
    expect(read(".nvmrc").trim()).toBe("22");
    expect(ci).toContain("node-version-file: .nvmrc");
    const order = ["@breakdate/data", "@breakdate/core", "-w breakdate", "@breakdate/action", "@breakdate/web"].map((s) =>
      ci.indexOf(`npm run build -w ${s.replace(/^-w /, "")}`),
    );
    expect(order.every((i) => i > 0)).toBe(true);
    expect([...order].sort((a, b) => a - b)).toEqual(order);
    expect(ci.indexOf("npm run typecheck")).toBeGreaterThan(order.at(-1));
    expect(ci.indexOf("npm test")).toBeGreaterThan(ci.indexOf("npm run typecheck"));
  });

  it("release-action.yml builds the action, stages it with stage-release.mjs and checks the LICENSE", () => {
    const text = read(".github/workflows/release-action.yml");
    const build = text.indexOf("npm run build -w @breakdate/action");
    const stage = text.indexOf("node packages/action/scripts/stage-release.mjs");
    expect(build).toBeGreaterThan(0);
    expect(stage).toBeGreaterThan(build);
    expect(text).toContain('grep -q \'Copyright (c) 2026 Lumooo Labs\' "$RUNNER_TEMP/release/LICENSE"');
    expect(RELEASE_FILES).toEqual(expect.arrayContaining(["action.yml", "README.md", "LICENSE", "dist/index.js"]));
  });

  it.each(["release-npm.yml", "release-action.yml"])("%s only runs when started by hand", (file) => {
    const text = read(`.github/workflows/${file}`);
    const on = /^on:\n((?: {2,}.*\n|\n)*)/m.exec(text)?.[1] ?? "";
    const triggers = [...on.matchAll(/^ {2}([a-z_]+):/gm)].map((m) => m[1]);
    expect(triggers).toEqual(["workflow_dispatch"]);
    expect(text).toMatch(/^permissions:\n {2}contents: read$/m);
  });
});

describe("issue forms", () => {
  const block = (text, id) => {
    const start = text.indexOf(`id: ${id}\n`);
    expect(start, `field ${id}`).toBeGreaterThan(0);
    const next = text.indexOf("- type:", start);
    return text.slice(start, next < 0 ? undefined : next);
  };

  it("new-event.yml requires the date, provider, models, source and confidence", () => {
    const text = read(".github/ISSUE_TEMPLATE/new-event.yml");
    for (const id of ["date", "provider", "models", "source", "confidence"]) {
      expect(block(text, id)).toContain("required: true");
    }
    expect(block(text, "confidence")).toMatch(/Official[\s\S]*Reported/);
  });

  it("blank issues are off and security goes to private reporting", () => {
    const text = read(".github/ISSUE_TEMPLATE/config.yml");
    expect(text).toContain("blank_issues_enabled: false");
    expect(text).toContain("https://github.com/lumooo-labs/breakdate/security/advisories/new");
  });
});
