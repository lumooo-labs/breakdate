#!/usr/bin/env node
// Freshness check for the dataset. Reads every source page cited by an official event (read-only GET), finds the
// dates on each page, and compares them with sources.lock.json, which holds only a hash and the ISO dates per page.
// No page text is stored. Meant to run weekly in CI; the workflow opens one issue when a page changed.
//
//   node scripts/check-sources.mjs [--out report.md] [--update] [--today YYYY-MM-DD] [--only <text>] [--fail-on-change]
//
// --update          accept what the pages say now: rewrite sources.lock.json (run after updating the events)
// --out FILE        write the markdown report to FILE instead of stdout
// --today DATE      the date to report (default: today in UTC)
// --only TEXT       check only URLs that contain TEXT
// --fail-on-change  exit 2 when a page changed or is gone
// Needs dist/ (npm run build -w @breakdate/data). When $GITHUB_OUTPUT is set it gets changed=true|false and pages=N.
import { createHash } from "node:crypto";
import { appendFileSync, existsSync, readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import {
  comparePage,
  contentText,
  dateLines,
  findDates,
  markdownAlternate,
  pageText,
  pickRepresentation,
  renderReport,
  serializeLock,
  sourcePages,
  usedDates,
} from "./freshness.mjs";

/** Sources that are not vendor pages: the community list behind tracker rows (a 1 MB+ JSON file). */
const SKIP = ["https://github.com/BerriAI/litellm/blob/main/model_prices_and_context_window.json"];
const UA = "breakdate-source-check/1.0 (read-only; weekly check of cited deprecation pages)";
const TIMEOUT_MS = 30_000;
const CONCURRENCY = 4;
const RETRY_DELAY_MS = 5_000;
const LOCK_PATH = fileURLToPath(new URL("../sources.lock.json", import.meta.url));
const DIST = new URL("../dist/index.js", import.meta.url);
const ABOUT =
  "Written by scripts/check-sources.mjs. Per cited source page: which answer was read, sha256 of its dated lines, and the ISO dates it shows. No page text. Update with --update after changing the events.";
const ACCEPT_HTML = "text/html,application/xhtml+xml,text/plain;q=0.9,*/*;q=0.8";
const ACCEPT_MARKDOWN = "text/markdown,text/plain;q=0.9,text/html;q=0.5";

function parseArgs(argv) {
  const a = { update: false, failOnChange: false, out: null, today: null, only: null };
  for (let i = 0; i < argv.length; i++) {
    const k = argv[i];
    if (k === "--update") a.update = true;
    else if (k === "--fail-on-change") a.failOnChange = true;
    else if (k === "--out") a.out = argv[++i];
    else if (k === "--today") a.today = argv[++i];
    else if (k === "--only") a.only = argv[++i];
    else if (k === "--help" || k === "-h") {
      const lines = readFileSync(fileURLToPath(import.meta.url), "utf8").split("\n").slice(1, 13);
      process.stdout.write(lines.map((l) => l.replace(/^\/\/ ?/, "")).join("\n") + "\n");
      process.exit(0);
    } else throw new Error(`Unknown argument: ${k}`);
  }
  if (a.today && !/^\d{4}-\d{2}-\d{2}$/.test(a.today)) throw new Error("--today needs a date like 2027-01-05");
  return a;
}

async function get(url, accept) {
  const res = await fetch(url, { headers: { "user-agent": UA, accept }, redirect: "follow", signal: AbortSignal.timeout(TIMEOUT_MS) });
  return { ok: res.ok, status: res.status, type: res.headers.get("content-type") ?? "", body: res.ok ? await res.text() : "" };
}

function reason(err) {
  const name = err && typeof err === "object" && "name" in err ? err.name : "";
  return name === "TimeoutError" ? `no answer in ${TIMEOUT_MS / 1000} seconds` : String(err?.message ?? err);
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** How many of the dates in `used` the text shows, then how many dates it shows in all. */
function coverage(text, used) {
  const dates = findDates(text);
  return [dates.filter((d) => used.has(d)).length, dates.length];
}

/**
 * Every readable answer for a page. Hosts with a ".md" copy are read from it alone. Other pages are asked for as HTML
 * and as markdown: some docs sites send an empty app shell as HTML but the full page as markdown, others a short
 * summary as markdown but the full page as HTML. Some sites also hand out an incomplete HTML copy from some servers,
 * so when the HTML misses a date the events use, it is asked for once more and the fuller copy is kept.
 */
async function fetchCandidates(url, used) {
  const alt = markdownAlternate(url);
  if (alt) {
    try {
      const r = await get(alt, ACCEPT_MARKDOWN);
      if (r.ok && !/html/i.test(r.type)) return { ok: true, candidates: [{ via: "md-file", text: contentText(pageText(r.body, r.type)) }] };
    } catch {
      // fall back to the page itself
    }
  }
  let html;
  try {
    html = await get(url, ACCEPT_HTML);
  } catch (err) {
    return { ok: false, reason: reason(err) };
  }
  if (!html.ok) return { ok: false, status: html.status };
  let htmlText = contentText(pageText(html.body, html.type));
  const [hit, count] = coverage(htmlText, used);
  if (hit < used.size) {
    try {
      const again = await get(url, ACCEPT_HTML);
      if (again.ok) {
        const t = contentText(pageText(again.body, again.type));
        const [hit2, count2] = coverage(t, used);
        if (hit2 > hit || (hit2 === hit && count2 > count)) htmlText = t;
      }
    } catch {
      // keep the first copy
    }
  }
  const candidates = [{ via: "html", text: htmlText }];
  try {
    const md = await get(url, ACCEPT_MARKDOWN);
    if (md.ok && !/html/i.test(md.type)) candidates.push({ via: "markdown", text: contentText(pageText(md.body, md.type)) });
  } catch {
    // keep the HTML answer
  }
  return { ok: true, candidates };
}

/** Read a page, keep the same kind of answer as last time when it still shows dates, and measure it. */
async function readPage(page, prev) {
  const used = usedDates(page);
  const r = await fetchCandidates(page.url, used);
  if (!r.ok) return { fetch: r };
  const same = prev?.via && r.candidates.find((c) => c.via === prev.via && findDates(c.text).length > 0);
  const pick = same ?? pickRepresentation(r.candidates, used);
  if (!pick) return { fetch: { ok: false, reason: "empty answer" } };
  return {
    fetch: r,
    cur: {
      via: pick.via,
      lines: createHash("sha256").update(dateLines(pick.text).join("\n")).digest("hex"),
      dates: findDates(pick.text),
    },
  };
}

async function pool(items, n, fn) {
  const out = new Array(items.length);
  let next = 0;
  const worker = async () => {
    while (next < items.length) {
      const i = next++;
      out[i] = await fn(items[i]);
    }
  };
  await Promise.all(Array.from({ length: Math.min(n, items.length) }, worker));
  return out;
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (!existsSync(DIST)) throw new Error("dist/index.js is missing. Run: npm run build -w @breakdate/data");
  const data = await import(DIST.href);
  const today = args.today ?? new Date().toISOString().slice(0, 10);
  const lock = existsSync(LOCK_PATH) ? JSON.parse(readFileSync(LOCK_PATH, "utf8")) : { about: ABOUT, checkedOn: "", pages: {} };

  let pages = sourcePages(data.events, SKIP);
  if (args.only) pages = pages.filter((p) => p.url.includes(args.only));

  const results = await pool(pages, CONCURRENCY, async (page) => {
    const prev = lock.pages[page.url];
    let r = await readPage(page, prev);
    let cmp = r.cur && comparePage(page, prev, r.cur, today);
    // A site's servers can hand out different copies of one page. Before reporting a material change, read it again.
    if (cmp?.material) {
      await sleep(RETRY_DELAY_MS);
      const again = await readPage(page, prev);
      if (again.cur) {
        r = again;
        cmp = comparePage(page, prev, again.cur, today);
      }
    }
    return { page, ...r, cmp };
  });

  const changed = [];
  const minor = [];
  const gone = [];
  const failed = [];
  const fresh = [];
  const blind = [];
  for (const r of results) {
    const eventCount = r.page.events.length;
    if (!r.cur) {
      if (r.fetch.status === 404 || r.fetch.status === 410) gone.push({ url: r.page.url, status: r.fetch.status, eventCount });
      else failed.push({ url: r.page.url, reason: r.fetch.status ? `HTTP ${r.fetch.status}` : r.fetch.reason });
      continue;
    }
    if (r.cur.dates.length === 0) blind.push(r.page.url);
    if (r.cmp.status === "new") fresh.push(r.page.url);
    else if (r.cmp.status === "changed") (r.cmp.material ? changed : minor).push({ ...r.cmp, url: r.page.url, title: r.page.title, eventCount });
  }

  const report = renderReport({ today, dataAsOf: data.DATA_AS_OF, checked: pages.length, changed, minor, gone, failed, fresh, blind });
  if (args.out) writeFileSync(args.out, report);
  else process.stdout.write(report);

  const didChange = changed.length + gone.length > 0;
  process.stderr.write(
    `check-sources: ${pages.length} pages, ${changed.length} changed, ${minor.length} minor, ${gone.length} gone, ${failed.length} unreadable, ${fresh.length} new\n`,
  );
  if (process.env.GITHUB_OUTPUT) {
    appendFileSync(process.env.GITHUB_OUTPUT, `changed=${didChange}\npages=${changed.length + gone.length}\n`);
  }

  if (args.update) {
    const next = { about: ABOUT, checkedOn: today, pages: {} };
    const cited = new Set(sourcePages(data.events, SKIP).map((p) => p.url));
    // keep entries for pages not read this run (unreadable, or outside --only), drop pages no event cites any more
    for (const [url, entry] of Object.entries(lock.pages ?? {})) if (cited.has(url)) next.pages[url] = entry;
    for (const r of results) if (r.cur) next.pages[r.page.url] = r.cur;
    writeFileSync(LOCK_PATH, serializeLock(next));
    process.stderr.write(`check-sources: wrote ${Object.keys(next.pages).length} pages to sources.lock.json\n`);
  }

  if (args.failOnChange && didChange) process.exit(2);
}

main().catch((err) => {
  process.stderr.write(`check-sources: ${err?.message ?? err}\n`);
  process.exit(1);
});
