// Tests for the Switch List generator. Run: npx vitest run lists/switchlist
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve, dirname } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  DEFAULT_CONFIG,
  DEFAULT_CONFIG_PATH,
  DEFAULT_DATA_PATH,
  LIST_DIR,
  OUTPUT_FILES,
  addMonths,
  cleanText,
  daysBetween,
  daysLeftText,
  foldIcsLine,
  formatDate,
  generate,
  githubSlug,
  icsEscape,
  loadConfig,
  loadData,
  mdEscape,
  modelPageFinder,
  modelPageIndex,
  modelSlug,
  prepareData,
  readGeneratedFor,
  selectHeadline,
  selectWindows,
} from "./generate.mjs";

const SCRIPT = resolve(dirname(fileURLToPath(import.meta.url)), "generate.mjs");
const TODAY = "2026-12-22";
const HYPE = ["revolutionary", "seamless", "supercharge", "game-changer", "unlock", "effortless", "blazing", "cutting-edge", "leverage"];

/** Run the CLI like a person would, into a fresh temp folder. */
function runCli(args) {
  const out = mkdtempSync(join(tmpdir(), "switchlist-"));
  const stdout = execFileSync(process.execPath, [SCRIPT, "--today", TODAY, "--out", out, ...args], {
    encoding: "utf8",
    env: { ...process.env, BREAKDATE_SITE_URL: "" },
  });
  const files = Object.fromEntries(OUTPUT_FILES.map((rel) => [rel, readFileSync(join(out, rel), "utf8")]));
  return { out, stdout, files };
}

/** Undo RFC 5545 line folding. */
function unfold(ics) {
  return ics.replace(/\r\n[ \t]/g, "");
}

/** Parse VEVENTs into property maps (first value wins, which is enough here). */
function vevents(ics) {
  const lines = unfold(ics).split("\r\n");
  /** @type {Record<string, string>[]} */
  const events = [];
  /** @type {Record<string, string> | null} */
  let cur = null;
  for (const line of lines) {
    if (line === "BEGIN:VEVENT") cur = {};
    else if (line === "END:VEVENT" && cur) {
      events.push(cur);
      cur = null;
    } else if (cur) {
      const i = line.indexOf(":");
      const name = line.slice(0, i);
      if (!(name in cur)) cur[name] = line.slice(i + 1);
    }
  }
  return events;
}

describe("generator on the real dataset, --today 2026-12-22", () => {
  let run;
  beforeAll(() => {
    if (!existsSync(DEFAULT_DATA_PATH)) {
      throw new Error(`Build the dataset first (npm run build -w @breakdate/data). Missing: ${DEFAULT_DATA_PATH}`);
    }
    run = runCli([]);
  });
  afterAll(() => {
    if (run) rmSync(run.out, { recursive: true, force: true });
  });

  it("writes every output file", () => {
    for (const rel of OUTPUT_FILES) expect(run.files[rel].length).toBeGreaterThan(100);
    expect(run.stdout).toMatch(/wrote 5 files/);
  });

  it("README lists the 14 Jan 2027 OpenAI shutdown with days left, replacement, source and confidence", () => {
    const md = run.files["README.md"];
    expect(md).toMatch(/^# The Switch List$/m);
    expect(md).toContain("### 14 Jan 2027, 23 days left");
    for (const model of ["gpt-4o", "gpt-4o-mini", "gpt-4.1", "gpt-4.1-mini"]) {
      expect(md).toContain(`**OpenAI shuts down ${model}.** Model shutdown. Confidence: official.`);
    }
    const entry = md.slice(md.indexOf('<a id="openai-2027-01-14-gpt-4o"></a>'));
    const block = entry.slice(0, entry.indexOf("\n- "));
    expect(block).toContain("`gpt-4o-2024-11-20`");
    expect(block).toContain("and fine-tunes built on them");
    expect(block).toContain("Where to move: `gpt-6-luna`");
    expect(block).toContain("[Deprecations (OpenAI API docs)](https://developers.openai.com/api/docs/deprecations), checked 22 Dec 2026");
  });

  it("README entries for model shutdowns link to the Breakdate model page, after the source", () => {
    const md = run.files["README.md"];
    const entry = md.slice(md.indexOf('<a id="openai-2027-01-14-gpt-4o"></a>'));
    const block = entry.slice(0, entry.indexOf("\n- "));
    expect(block).toContain("\n  - What to change: [breakdate.dev/models/gpt-4o](https://breakdate.dev/models/gpt-4o)");
    expect(block.indexOf("\n  - Source: ")).toBeLessThan(block.indexOf("\n  - What to change: "));
    // A service shutdown has no model page.
    const svc = md.slice(md.indexOf('<a id="val-town-'));
    expect(svc.slice(0, svc.indexOf("\n- "))).not.toContain("What to change");
    // The headline links each model it names.
    expect(md).toContain(
      "What to change: [gpt-4.1](https://breakdate.dev/models/gpt-4.1), [gpt-4.1-mini](https://breakdate.dev/models/gpt-4.1-mini), [gpt-4o](https://breakdate.dev/models/gpt-4o) and [gpt-4o-mini](https://breakdate.dev/models/gpt-4o-mini)",
    );
    const feed = JSON.parse(run.files["feed.json"]);
    expect(feed.items.find((i) => i.id === "openai-2027-01-14-gpt-4o")._breakdate.modelPage).toBe("https://breakdate.dev/models/gpt-4o");
    const ics = unfold(run.files["switchlist.ics"]);
    expect(ics).toContain("\\nWhat to change: https://breakdate.dev/models/gpt-4o\\n");
  });

  it("README has the headline, weekly links, contents by month, recent section and footer", () => {
    const md = run.files["README.md"];
    expect(md).toContain("**Next big date: 14 Jan 2027, 23 days left.** OpenAI switches off `gpt-4.1`, `gpt-4.1-mini`, `gpt-4o` and `gpt-4o-mini`");
    expect(md).toContain("Move to `gpt-6-luna`.");
    expect(md).toContain("[breakdate.dev/alerts](https://breakdate.dev/alerts)");
    expect(md).toContain("- [January 2027](#january-2027):");
    expect(md).toContain("## January 2027");
    expect(md).toContain("## Recently switched off");
    expect(md).toContain("OpenAI shut down gpt-5.");
    expect(md).toContain("Confidence: reported, check vendor.");
    expect(md).toContain("**Data as of:** 22 Dec 2026.");
    expect(md).toContain("[Open an issue](https://github.com/lumooo-labs/breakdate/issues/new)");
    expect(md).toContain("[CC BY 4.0](https://creativecommons.org/licenses/by/4.0/)");
    expect(md).toContain("**Credit line:** The Switch List by Breakdate (Lumooo Labs)");
    // No entry on or before today in the upcoming months, none after the window.
    expect(md).not.toMatch(/### \d+ \w+ 2026, \d+ days ago/);
    expect(md).not.toContain("### 22 Dec 2027");
  });

  it("every upcoming README entry has who, where, source and a confidence label", () => {
    const md = run.files["README.md"];
    const entries = md.split("\n- <a id=").slice(1).filter((e) => e.includes("\n  - Source: "));
    expect(entries.length).toBe(selectWindows(prepareData(JSON.parse(readFileSync(DEFAULT_DATA_PATH, "utf8"))).events, TODAY, DEFAULT_CONFIG).upcoming.length);
    for (const e of entries) {
      expect(e).toMatch(/Confidence: (official|reported, check vendor)\./);
      expect(e).toContain("\n  - Who is affected: ");
      expect(e).toContain("\n  - Where to move: ");
      expect(e).toMatch(/\n {2}- Source: \[(?:\\.|[^\]\\])+\]\(https?:\/\//);
    }
  });

  it("switchlist.ics passes basic RFC 5545 checks", () => {
    const ics = run.files["switchlist.ics"];
    expect(ics.startsWith("BEGIN:VCALENDAR\r\nVERSION:2.0\r\nPRODID:")).toBe(true);
    expect(ics.endsWith("END:VCALENDAR\r\n")).toBe(true);
    expect(ics.replace(/\r\n/g, "")).not.toMatch(/[\r\n]/); // CRLF only
    for (const line of ics.split("\r\n")) expect(Buffer.byteLength(line, "utf8")).toBeLessThanOrEqual(75);
    const begins = ics.match(/^BEGIN:VEVENT$/gm) ?? [];
    const ends = ics.match(/^END:VEVENT$/gm) ?? [];
    expect(begins.length).toBe(ends.length);
    const evs = vevents(ics);
    expect(evs.length).toBe(begins.length);
    const uids = new Set();
    for (const e of evs) {
      expect(e.UID).toMatch(/^[a-z0-9._-]+@breakdate\.dev$/);
      expect(uids.has(e.UID)).toBe(false);
      uids.add(e.UID);
      expect(e.DTSTAMP).toMatch(/^\d{8}T\d{6}Z$/);
      expect(e["DTSTART;VALUE=DATE"]).toMatch(/^\d{8}$/);
      expect(e["DTEND;VALUE=DATE"]).toMatch(/^\d{8}$/);
      expect(Number(e["DTEND;VALUE=DATE"])).toBeGreaterThan(Number(e["DTSTART;VALUE=DATE"]));
      expect(e.SUMMARY.length).toBeGreaterThan(0);
      expect(e.URL).toMatch(/^https?:\/\//);
      expect(["CONFIRMED", "TENTATIVE"]).toContain(e.STATUS);
    }
    const gpt4o = /** @type {Record<string, string>} */ (evs.find((e) => e.UID === "openai-2027-01-14-gpt-4o@breakdate.dev"));
    expect(gpt4o).toBeDefined();
    expect(gpt4o["DTSTART;VALUE=DATE"]).toBe("20270114");
    expect(gpt4o["DTEND;VALUE=DATE"]).toBe("20270115");
    expect(gpt4o.SUMMARY).toBe("OpenAI shuts down gpt-4o");
    expect(gpt4o.DESCRIPTION).toContain("Where to move: gpt-6-luna");
    expect(gpt4o.STATUS).toBe("CONFIRMED");
    const tracker = /** @type {Record<string, string>} */ (evs.find((e) => e.SUMMARY.startsWith("Reported: ")));
    expect(tracker).toBeDefined();
    expect(tracker.STATUS).toBe("TENTATIVE");
    expect(tracker.DESCRIPTION).toContain("Confidence: reported\\, check vendor.");
  });

  it("feed.json is a JSON Feed 1.1 with the fields readers need", () => {
    const feed = JSON.parse(run.files["feed.json"]);
    expect(feed.version).toBe("https://jsonfeed.org/version/1.1");
    expect(typeof feed.title).toBe("string");
    expect(feed.home_page_url).toMatch(/^https:\/\//);
    expect(feed.feed_url).toMatch(/^https:\/\/.+\/feed\.json$/);
    expect(feed.authors).toEqual([{ name: "Lumooo Labs", url: "https://breakdate.dev" }]);
    expect(Array.isArray(feed.items)).toBe(true);
    const ids = new Set();
    for (const item of feed.items) {
      expect(typeof item.id).toBe("string");
      expect(ids.has(item.id)).toBe(false);
      ids.add(item.id);
      expect(typeof item.content_text === "string" || typeof item.content_html === "string").toBe(true);
      expect(item.url).toMatch(/^https:\/\//);
      expect(item.date_published).toMatch(/^\d{4}-\d{2}-\d{2}T00:00:00Z$/);
      expect(item._breakdate.sources.length).toBeGreaterThan(0);
      expect(["official", "reported, check vendor"]).toContain(item._breakdate.confidenceLabel);
      for (const key of Object.keys(item)) expect(key).toMatch(/^(_[a-z]+|[a-z_]+)$/);
    }
    const item = feed.items.find((i) => i.id === "openai-2027-01-14-gpt-4o");
    expect(item._breakdate.date).toBe("2027-01-14");
    expect(item._breakdate.replacements).toEqual(["gpt-6-luna"]);
    expect(item.title).toBe("OpenAI shuts down gpt-4o (14 Jan 2027)");
    expect(item.external_url).toBe("https://developers.openai.com/api/docs/deprecations");
    expect(item.url).toBe("https://github.com/lumooo-labs/breakdate/blob/main/lists/switchlist/README.md#openai-2027-01-14-gpt-4o");
  });

  it("weekly email has the 7, 30 and 90 day sections, a headline and the unsubscribe placeholder", () => {
    const md = run.files["email/weekly.md"];
    const html = run.files["email/weekly.html"];
    expect(md).toMatch(/^---\nsubject: "The Switch List, week of 22 Dec 2026: \d+ changes in the next 30 days"/);
    expect(md).toContain("## Headline");
    expect(md).toContain("**14 Jan 2027, 23 days left.** OpenAI switches off");
    expect(md).toMatch(/## Next 7 days: \d+ entr/);
    expect(md).toMatch(/## In 8 to 30 days: \d+ entr/);
    expect(md).toMatch(/## In 31 to 90 days: \d+ entr/);
    expect(md).toContain("[Unsubscribe]({{unsubscribe_url}})");
    expect(html).toContain('<meta name="viewport" content="width=device-width, initial-scale=1">');
    expect(html).toContain('href="{{unsubscribe_url}}"');
    expect(html).toContain("<h2");
    expect(html).toContain("gpt-6-luna");
    expect(html.match(/<li /g)?.length ?? 0).toBeGreaterThan(5);
  });

  it("no em dashes, en dashes or hype words in any output", () => {
    for (const [rel, content] of Object.entries(run.files)) {
      expect(content, rel).not.toMatch(/[\u2012\u2013\u2014\u2015]/);
      for (const word of HYPE) expect(content.toLowerCase(), `${rel}: ${word}`).not.toContain(word);
    }
  });

  it("is deterministic: a second run gives the same bytes, and --check agrees", () => {
    const again = runCli([]);
    try {
      expect(again.files).toEqual(run.files);
      const check = execFileSync(process.execPath, [SCRIPT, "--today", TODAY, "--out", run.out, "--check"], {
        encoding: "utf8",
        env: { ...process.env, BREAKDATE_SITE_URL: "" },
      });
      expect(check).toMatch(/up to date/);
    } finally {
      rmSync(again.out, { recursive: true, force: true });
    }
  });

  it("--check without --today checks the day the files were generated for", () => {
    expect(readGeneratedFor(run.out)).toBe(TODAY);
    const check = execFileSync(process.execPath, [SCRIPT, "--out", run.out, "--check"], {
      encoding: "utf8",
      env: { ...process.env, BREAKDATE_SITE_URL: "" },
    });
    expect(check).toContain(`up to date for ${TODAY}`);
  });

  it("--check fails for another day", () => {
    expect(() =>
      execFileSync(process.execPath, [SCRIPT, "--today", "2026-12-23", "--out", run.out, "--check"], {
        encoding: "utf8",
        stdio: "pipe",
        env: { ...process.env, BREAKDATE_SITE_URL: "" },
      }),
    ).toThrow();
  });
});

describe("committed files in lists/switchlist", () => {
  // CI runs this suite, so a data change that is not regenerated fails here.
  it("match packages/data for the day they were generated for", () => {
    const today = readGeneratedFor(LIST_DIR);
    expect(today, "README.md has no 'Generated for YYYY-MM-DD' line").toMatch(/^\d{4}-\d{2}-\d{2}$/);
    const files = generate({ data: loadData(DEFAULT_DATA_PATH), today: /** @type {string} */ (today), config: loadConfig({}, DEFAULT_CONFIG_PATH) });
    const stale = Object.entries(files)
      .filter(([rel, content]) => !existsSync(join(LIST_DIR, rel)) || readFileSync(join(LIST_DIR, rel), "utf8") !== content)
      .map(([rel]) => rel);
    expect(stale, `Out of date. Run: node lists/switchlist/scripts/generate.mjs --today ${today}`).toEqual([]);
  });

  it("include the 12 Jan 2027 Azure gpt-chat-latest date, the earliest for the plain name", () => {
    const md = readFileSync(join(LIST_DIR, "README.md"), "utf8");
    const data = loadData(DEFAULT_DATA_PATH);
    const chat = data.events.filter((e) => e.provider === "azure-openai" && e.models?.includes("gpt-chat-latest") && e.date >= TODAY);
    expect(chat.length).toBeGreaterThan(0);
    const earliest = chat.map((e) => e.date).sort()[0];
    const first = chat.find((e) => e.date === earliest);
    expect(md).toContain(`<a id="${first?.id}"></a>`);
    expect(md.indexOf(`<a id="${first?.id}"></a>`)).toBeGreaterThan(md.indexOf(`### ${formatDate(earliest)}, `));
  });
});

describe("model page links", () => {
  it("modelSlug follows the site's rule", () => {
    expect(modelSlug("gpt-4o")).toBe("gpt-4o");
    expect(modelSlug("gpt-4.1-mini")).toBe("gpt-4.1-mini");
    expect(modelSlug("Phi-4")).toBe("phi-4");
    expect(modelSlug("amazon.nova-reel-v1:0")).toBe("amazon.nova-reel-v1-0");
    expect(modelSlug("imagegeneration@006")).toBe("imagegeneration-006");
    expect(modelSlug("a::b")).toBe("a-b");
    expect(modelSlug("-x.")).toBe("x");
  });

  it("modelPageIndex covers model shutdowns from the cut-off on and gives clashing slugs a suffix", () => {
    const src = [{ url: "https://vendor.example", title: "v", checkedOn: "2026-12-20" }];
    const base = { kind: "model-retirement", provider: "acme", title: "t", confidence: "official", sources: src, summary: "s" };
    const data = prepareData({
      asOf: "2026-12-20",
      events: [
        { ...base, id: "a", date: "2027-01-01", models: ["Foo:1", "foo-1"] },
        { ...base, id: "b", date: "2026-05-31", models: ["old"] },
        { ...base, id: "c", date: "2027-02-01", models: ["foo-1"] },
        { ...base, id: "d", kind: "service-shutdown", date: "2027-02-01" },
      ],
    });
    const index = modelPageIndex(data.events, "2026-06-01");
    expect([...index.entries()]).toEqual([["Foo:1", "foo-1"], ["foo-1", "foo-1-2"]]);
    const pageFor = modelPageFinder(data, { ...DEFAULT_CONFIG });
    expect(data.events.map(pageFor)).toEqual(["https://breakdate.dev/models/foo-1", null, "https://breakdate.dev/models/foo-1-2", null]);
    expect(data.events.map(modelPageFinder(data, { ...DEFAULT_CONFIG, modelsPath: "" }))).toEqual([null, null, null, null]);
  });

  it("an empty modelsPath turns the links off", () => {
    const data = loadData(DEFAULT_DATA_PATH);
    const files = generate({ data, today: TODAY, config: loadConfig({}, DEFAULT_CONFIG_PATH) });
    const off = generate({ data, today: TODAY, config: { ...loadConfig({}, DEFAULT_CONFIG_PATH), modelsPath: "" } });
    expect(files["README.md"]).toContain("What to change: ");
    for (const content of Object.values(off)) expect(content).not.toContain("What to change");
  });

  // Every link must land on a page the site serves. Skipped if apps/web is not next to this folder.
  const webSlugs = resolve(LIST_DIR, "../../apps/web/lib/public/slugs.ts");
  it.skipIf(!existsSync(webSlugs))("every link matches a model page in apps/web", async () => {
    const web = await import(pathToFileURL(webSlugs).href);
    const data = loadData(DEFAULT_DATA_PATH);
    const cfg = loadConfig({}, DEFAULT_CONFIG_PATH);
    const index = modelPageIndex(data.events, cfg.modelPagesSince);
    const sitePages = web.modelPages();
    expect(index.size).toBe(sitePages.length);
    for (const p of sitePages) expect(`${cfg.modelsPath}/${index.get(p.id)}`).toBe(`/models/${p.slug}`);
    const pageFor = modelPageFinder(data, cfg);
    let linked = 0;
    for (const e of data.events) {
      const url = pageFor(e);
      if (!url) continue;
      linked++;
      expect(url.slice(cfg.siteUrl.length)).toBe(web.modelHref(e.models?.[0]));
    }
    expect(linked).toBeGreaterThan(100);
  });
});

describe("readGeneratedFor", () => {
  it("reads README.md, falls back to email/weekly.md, and is null for an empty folder", () => {
    const dir = mkdtempSync(join(tmpdir(), "switchlist-gen-"));
    try {
      expect(readGeneratedFor(dir)).toBeNull();
      const r = spawnSync(process.execPath, [SCRIPT, "--out", dir, "--check"], { encoding: "utf8", env: { ...process.env, BREAKDATE_SITE_URL: "" } });
      expect(r.status).toBe(1);
      expect(r.stderr).toContain("Pass --today");
      execFileSync(process.execPath, [SCRIPT, "--today", "2027-01-05", "--out", dir], { env: { ...process.env, BREAKDATE_SITE_URL: "" } });
      expect(readGeneratedFor(dir)).toBe("2027-01-05");
      writeFileSync(join(dir, "README.md"), "# hand edited\n");
      expect(readGeneratedFor(dir)).toBe("2027-01-05");
      const stale = spawnSync(process.execPath, [SCRIPT, "--out", dir, "--check"], { encoding: "utf8", env: { ...process.env, BREAKDATE_SITE_URL: "" } });
      expect(stale.status).toBe(1);
      expect(stale.stderr).toContain("out of date for 2027-01-05: README.md");
      expect(stale.stderr).toContain("--today 2027-01-05");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("helpers", () => {
  it("date maths", () => {
    expect(daysBetween("2026-12-22", "2027-01-14")).toBe(23);
    expect(daysBetween("2027-01-14", "2026-12-22")).toBe(-23);
    expect(formatDate("2027-01-14")).toBe("14 Jan 2027");
    expect(addMonths("2026-12-22", 12)).toBe("2027-12-22");
    expect(addMonths("2028-02-29", 12)).toBe("2029-03-01");
    expect(daysLeftText(0)).toBe("today");
    expect(daysLeftText(1)).toBe("1 day left");
    expect(daysLeftText(2)).toBe("2 days left");
    expect(() => formatDate("2027-02-30")).toThrow();
  });

  it("cleanText removes em and en dashes", () => {
    expect(cleanText("Pages 3\u20135 \u2014 see notes")).toBe("Pages 3 to 5, see notes");
    expect(cleanText("file, .railway/railway.ts")).toBe("file, .railway/railway.ts");
  });

  it("mdEscape keeps intraword underscores and escapes the rest", () => {
    expect(mdEscape("set cache_control")).toBe("set cache_control");
    expect(mdEscape("_x_ [a] $5 `b` <c>")).toBe("\\_x\\_ \\[a\\] \\$5 \\`b\\` \\<c>");
  });

  it("githubSlug matches GitHub heading anchors", () => {
    expect(githubSlug("January 2027")).toBe("january-2027");
    expect(githubSlug("Recently switched off")).toBe("recently-switched-off");
  });

  it("icsEscape and foldIcsLine follow RFC 5545", () => {
    expect(icsEscape("a,b;c\\d\ne")).toBe("a\\,b\\;c\\\\d\\ne");
    const long = "DESCRIPTION:" + "é".repeat(100);
    const folded = foldIcsLine(long);
    for (const line of folded.split("\r\n")) expect(Buffer.byteLength(line, "utf8")).toBeLessThanOrEqual(75);
    expect(folded.replace(/\r\n /g, "")).toBe(long);
    expect(foldIcsLine("SHORT:x")).toBe("SHORT:x");
  });

  it("loadConfig reads overrides and rejects non-https URLs", () => {
    const cfg = loadConfig({ siteUrl: "https://example.test/" }, "/nonexistent/config.json");
    expect(cfg.siteUrl).toBe("https://example.test");
    expect(() => loadConfig({ siteUrl: "http://example.test" }, "/nonexistent/config.json")).toThrow();
  });
});

describe("small fixture", () => {
  const src = (checkedOn = "2026-12-20") => [{ url: "https://vendor.example/deprecations", title: "Deprecations \u2014 Vendor", checkedOn }];
  const raw = {
    asOf: "2026-12-20",
    events: [
      { id: "acme-2027-01-01-m1", kind: "model-retirement", provider: "acme", title: "Acme retires m1", date: "2027-01-01", models: ["m1"], replacements: ["m2"], migrationRules: ["x"], confidence: "official", sources: src(), summary: "Calls to m1 stop on 1 Jan 2027." },
      { id: "acme-2026-12-22-today", kind: "service-shutdown", provider: "acme", title: "Acme Box shuts down", date: "2026-12-22", confidence: "official", sources: src(), summary: "Acme Box closes today." },
      { id: "rumor-2026-12-23-m9", kind: "model-retirement", provider: "rumor", title: "Reported: Rumor retires m9", date: "2026-12-23", models: ["m9"], confidence: "tracker", sources: src("2026-12-21"), summary: "A community list says m9 stops." },
      { id: "acme-2026-12-01-old", kind: "price-change", provider: "acme", title: "Acme prices rose", date: "2026-12-01", confidence: "official", sources: src(), summary: "Prices went up." },
      { id: "acme-2025-01-01-ancient", kind: "service-shutdown", provider: "acme", title: "Ancient thing", date: "2025-01-01", confidence: "official", sources: src(), summary: "Long gone." },
    ],
  };
  const data = prepareData(raw);
  const files = generate({ data, today: TODAY, config: { ...DEFAULT_CONFIG } });

  it("handles today, tomorrow, recent and old entries", () => {
    const md = files["README.md"];
    expect(md).toContain("### 22 Dec 2026, today");
    expect(md).toContain("### 23 Dec 2026, 1 day left");
    expect(md).toContain("21 days ago: Acme prices rose.");
    expect(md).not.toContain("Ancient thing");
    expect(md).toContain("Deprecations, Vendor");
    expect(md).toContain("Confidence: reported, check vendor.");
  });

  it("links model shutdowns to their Breakdate page and leaves other entries alone", () => {
    const md = files["README.md"];
    expect(md).toContain("  - What to change: [breakdate.dev/models/m1](https://breakdate.dev/models/m1)");
    expect(md).toContain("**Next big date: 1 Jan 2027, 10 days left.** Acme retires m1.");
    expect(md).toContain("[Source](https://vendor.example/deprecations). What to change: [breakdate.dev/models/m1](https://breakdate.dev/models/m1)");
    expect(md.match(/What to change/g)?.length).toBe(3); // m1 entry, m9 entry, headline
    expect(files["email/weekly.md"]).toContain("Reported, check vendor. [Source](https://vendor.example/deprecations). What to change: [breakdate.dev/models/m9](https://breakdate.dev/models/m9)");
  });

  it("headline prefers a fixable official date", () => {
    expect(selectHeadline(data.events, TODAY)?.events.map((e) => e.id)).toEqual(["acme-2027-01-01-m1"]);
    expect(files["email/weekly.md"]).toContain("**1 Jan 2027, 10 days left.** Acme retires m1.");
  });

  it("rejects entries without a source or with a duplicate id", () => {
    expect(() => prepareData({ asOf: "2026-12-20", events: [{ ...raw.events[0], sources: [] }] })).toThrow(/source/);
    expect(() => prepareData({ asOf: "2026-12-20", events: [raw.events[0], raw.events[0]] })).toThrow(/duplicate/);
  });

  it("output has no dashes even when the data does", () => {
    for (const content of Object.values(files)) expect(content).not.toMatch(/[\u2013\u2014]/);
  });
});
