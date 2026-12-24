// Pure helpers for scripts/check-sources.mjs: turn a fetched page into the dates it shows, compare that with the last
// accepted check, and write the report. No network, no file system, no clock: callers pass everything in.
// Types: freshness.d.mts. Tests: test/freshness.test.ts.

const MONTHS = {
  jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, sept: 9, oct: 10, nov: 11, dec: 12,
};
const MONTH = "(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sept?(?:ember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\\.?";
const ORD = "(?:st|nd|rd|th)?";
const ISO_RE = /(?<![0-9])(\d{4})-(\d{2})-(\d{2})(?![0-9])/g;
const MDY_RE = new RegExp(`\\b${MONTH}\\s+(\\d{1,2})${ORD},?\\s+(\\d{4})(?![0-9])`, "gi");
const DMY_RE = new RegExp(`(?<![0-9])(\\d{1,2})${ORD}\\s+${MONTH},?\\s+(\\d{4})(?![0-9])`, "gi");
const SHORT_MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** Hosts whose docs pages have a plain markdown copy at the same path plus ".md". */
const MARKDOWN_HOSTS = new Set(["platform.claude.com", "developers.openai.com"]);

function iso(y, m, d) {
  const yy = Number(y);
  const mm = Number(m);
  const dd = Number(d);
  if (yy < 2000 || yy > 2100 || mm < 1 || mm > 12 || dd < 1 || dd > 31) return null;
  const t = new Date(Date.UTC(yy, mm - 1, dd));
  if (t.getUTCFullYear() !== yy || t.getUTCMonth() !== mm - 1 || t.getUTCDate() !== dd) return null;
  return `${yy}-${String(mm).padStart(2, "0")}-${String(dd).padStart(2, "0")}`;
}

function monthNumber(name) {
  return MONTHS[name.toLowerCase().replace(/\.$/, "").slice(0, name.toLowerCase().startsWith("sept") ? 4 : 3)] ?? null;
}

/** Every calendar date written in the text, as sorted unique ISO dates. Reads 2027-01-22, January 22, 2027 and 22 Jan 2027. */
export function findDates(text) {
  const out = new Set();
  for (const m of text.matchAll(ISO_RE)) {
    const v = iso(m[1], m[2], m[3]);
    if (v) out.add(v);
  }
  for (const m of text.matchAll(MDY_RE)) {
    const mm = monthNumber(m[1]);
    const v = mm && iso(m[3], mm, m[2]);
    if (v) out.add(v);
  }
  for (const m of text.matchAll(DMY_RE)) {
    const mm = monthNumber(m[2]);
    const v = mm && iso(m[3], mm, m[1]);
    if (v) out.add(v);
  }
  return [...out].sort();
}

const ENTITIES = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", ndash: "-", mdash: "-", hellip: "...", rsquo: "'", lsquo: "'", rdquo: '"', ldquo: '"' };

function decodeEntities(s) {
  return s.replace(/&(#x[0-9a-f]+|#[0-9]+|[a-z]+);/gi, (all, name) => {
    if (name[0] === "#") {
      const code = name[1] === "x" || name[1] === "X" ? parseInt(name.slice(2), 16) : parseInt(name.slice(1), 10);
      return Number.isFinite(code) && code > 0 && code < 0x110000 ? String.fromCodePoint(code) : all;
    }
    return ENTITIES[name.toLowerCase()] ?? all;
  });
}

/**
 * The readable text of a page, one block per line. HTML loses scripts, styles and tags; table cells are joined with
 * " | " so a row stays on one line. Markdown and plain text are kept as they are.
 */
export function pageText(body, contentType = "") {
  const html = /html/i.test(contentType) || /^\s*(?:<!doctype html|<html)/i.test(body);
  let t = body;
  if (html) {
    t = t
      .replace(/<!--[\s\S]*?-->/g, " ")
      .replace(/<(script|style|noscript|svg|template|head)\b[\s\S]*?<\/\1\s*>/gi, " ")
      .replace(/<\/(td|th)\s*>/gi, " | ")
      .replace(/<br\s*\/?>/gi, " ")
      .replace(/<\/?(p|li|tr|h[1-6]|div|section|article|table|thead|tbody|ul|ol|pre|blockquote|dt|dd|header|footer|nav|main|aside|details|summary)\b[^>]*>/gi, "\n")
      .replace(/<[^>]+>/g, " ");
    t = decodeEntities(t);
  }
  return t
    .split(/\r?\n/)
    .map((l) => l.replace(/\s+/g, " ").trim())
    .filter(Boolean)
    .join("\n");
}

/**
 * Lines that change without the page's facts changing: links to the posts before and after a blog or changelog post,
 * and "last updated" stamps (also as markdown front matter, "last_updated: ..."), which differ between a site's servers
 * and are rewritten when a page is rebuilt.
 */
const NOISE_LINE =
  /^(?:previous|prev|next|older|newer|related|recent posts?|read next|more from|page last updated|last[_ -]?(?:updated|modified|edited)|lastmod|date[_-]?modified|updated[_-]at)\b|\bprevious:.*\bnext:/i;

/** The text without lines that change on their own, so they do not count as page changes. */
export function contentText(text) {
  return text
    .split("\n")
    .filter((l) => !NOISE_LINE.test(l))
    .join("\n");
}

/**
 * Which answer to keep when a page came back as HTML and as markdown. The one that shows more of the dates the events
 * use wins; on a tie, markdown (sites build it from the page source, so it varies less between servers), then the one
 * with more dates. `used` is the set of dates the page's events use.
 */
export function pickRepresentation(candidates, used) {
  const scored = candidates
    .filter((c) => c && c.text)
    .map((c) => {
      const dates = findDates(c.text);
      return { ...c, covered: dates.filter((d) => used.has(d)).length, count: dates.length };
    });
  scored.sort((a, b) => b.covered - a.covered || (a.via === "markdown" ? -1 : 0) - (b.via === "markdown" ? -1 : 0) || b.count - a.count);
  const best = scored[0];
  return best ? { via: best.via, text: best.text } : null;
}

/** The dates a page's events use, as date or notice date. */
export function usedDates(page) {
  const out = new Set();
  for (const e of page.events) {
    out.add(e.date);
    if (e.noticeDate) out.add(e.noticeDate);
  }
  return out;
}

/** Lines of the text that hold a date, lowercased, spaces collapsed, sorted and unique. A change here means a dated row changed. */
export function dateLines(text) {
  const out = new Set();
  for (const line of text.split("\n")) {
    if (findDates(line).length) out.add(line.toLowerCase().replace(/\s+/g, " ").trim());
  }
  return [...out].sort();
}

/** The ".md" copy of a docs page on hosts that publish one, or null. */
export function markdownAlternate(url) {
  let u;
  try {
    u = new URL(url);
  } catch {
    return null;
  }
  if (!MARKDOWN_HOSTS.has(u.hostname) || !u.pathname.includes("/docs/") || /\.[a-z0-9]+$/i.test(u.pathname)) return null;
  return `${u.origin}${u.pathname.replace(/\/$/, "")}.md`;
}

/**
 * The source pages to check: every URL cited by an official event, minus `skip` and Internet Archive snapshots, with
 * the events that cite it.
 * Sorted by URL so reports and the lock file are stable.
 */
export function sourcePages(events, skip = []) {
  const skipped = new Set(skip);
  const pages = new Map();
  for (const e of events) {
    if (e.confidence !== "official") continue;
    for (const s of e.sources ?? []) {
      // archived snapshots never change
      if (skipped.has(s.url) || s.url.startsWith("https://web.archive.org/web/")) continue;
      let p = pages.get(s.url);
      if (!p) pages.set(s.url, (p = { url: s.url, title: s.title, events: [] }));
      if (!p.events.some((x) => x.id === e.id)) p.events.push({ id: e.id, date: e.date, noticeDate: e.noticeDate });
    }
  }
  return [...pages.values()].sort((a, b) => (a.url < b.url ? -1 : a.url > b.url ? 1 : 0));
}

/**
 * Compare a page now with its entry in the lock file. `prev` and `cur` are { lines: hash, dates: ISO[] }.
 * A change is material when a date the events use left the page, or a date from `today` on that no event uses appeared:
 * that is where a retirement was added or moved. Other changes (past dates, a reworded dated line) are minor.
 */
export function comparePage(page, prev, cur, today) {
  if (!prev) return { status: "new", added: [], removed: [], linesChanged: false, removedInUse: [], addedUnused: [], material: false };
  const before = new Set(prev.dates);
  const now = new Set(cur.dates);
  const added = cur.dates.filter((d) => !before.has(d));
  const removed = prev.dates.filter((d) => !now.has(d));
  const linesChanged = prev.lines !== cur.lines;
  const used = new Map();
  for (const e of page.events) {
    for (const d of [e.date, e.noticeDate]) {
      if (!d) continue;
      if (!used.has(d)) used.set(d, []);
      used.get(d).push(e.id);
    }
  }
  const removedInUse = removed.filter((d) => used.has(d)).map((d) => ({ date: d, events: used.get(d) }));
  const addedUnused = added.filter((d) => !used.has(d));
  const status = added.length || removed.length || linesChanged ? "changed" : "same";
  const material = removedInUse.length > 0 || addedUnused.some((d) => d >= today);
  return { status, added, removed, linesChanged, removedInUse, addedUnused, material };
}

/** "2027-01-22" -> "22 Jan 2027". */
export function formatDay(isoDate) {
  const [y, m, d] = isoDate.split("-").map(Number);
  return `${d} ${SHORT_MONTHS[m - 1]} ${y}`;
}

/** Whole days from a to b (ISO dates). */
export function daysBetween(a, b) {
  return Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86400000);
}

function list(dates, max = 15) {
  const shown = dates.slice(0, max).map(formatDay).join(", ");
  return dates.length > max ? `${shown}, and ${dates.length - max} more` : shown;
}

function changeLines(c, today) {
  const out = [];
  for (const r of c.removedInUse) {
    out.push(`- No longer on the page: ${formatDay(r.date)}, used by ${r.events.slice(0, 5).join(", ")}${r.events.length > 5 ? ` and ${r.events.length - 5} more` : ""}.`);
  }
  const future = c.addedUnused.filter((d) => d >= today);
  const past = c.addedUnused.filter((d) => d < today);
  if (future.length) out.push(`- New on the page, from today on, and no event that cites it uses the date: ${list(future)}.`);
  if (past.length) out.push(`- New past dates on the page: ${list(past)}.`);
  const removedOther = c.removed.filter((d) => !c.removedInUse.some((r) => r.date === d));
  if (removedOther.length) out.push(`- Other dates gone from the page: ${list(removedOther)}.`);
  const addedUsed = c.added.filter((d) => !c.addedUnused.includes(d));
  if (addedUsed.length) out.push(`- Back on the page: ${list(addedUsed)}.`);
  if (c.linesChanged && !c.added.length && !c.removed.length) out.push("- Same dates, but a line with a date changed. A model name, version or replacement may have changed.");
  out.push(`- ${c.eventCount} ${c.eventCount === 1 ? "event cites" : "events cite"} this page.`);
  return out;
}

/**
 * The report as markdown, for a GitHub issue body or the terminal. Plain English, no page text: only URLs, dates and
 * event IDs, so nothing from a vendor's page is copied into the repo or the issue. `changed` holds material changes,
 * `minor` the rest.
 */
export function renderReport({ today, dataAsOf, checked, changed, minor = [], gone, failed, fresh, blind = [] }) {
  const age = daysBetween(dataAsOf, today);
  const out = [];
  const n = changed.length + gone.length;
  out.push(n ? `# ${n} source ${n === 1 ? "page" : "pages"} changed` : "# No source page changed");
  out.push("");
  out.push(`Checked ${checked} source ${checked === 1 ? "page" : "pages"} on ${formatDay(today)}. Data as of ${formatDay(dataAsOf)} (${age} ${age === 1 ? "day" : "days"} ago).`);
  if (n) {
    out.push("");
    out.push("For each page: read it, update the events in packages/data/src/events, set DATA_AS_OF, then run `npm run check-sources -w @breakdate/data -- --update` and commit the lock file with the data. Republish the CLI and the Action after the data changes.");
  }
  if (changed.length) {
    out.push("", "## Changed");
    for (const c of changed) out.push("", `### ${c.title}`, "", c.url, "", ...changeLines(c, today));
  }
  if (gone.length) {
    out.push("", "## Gone", "", "These pages returned 404 or 410. Find where the vendor moved the dates and update the sources.", "");
    for (const g of gone) out.push(`- ${g.url} (HTTP ${g.status}, ${g.eventCount} ${g.eventCount === 1 ? "event" : "events"})`);
  }
  if (minor.length) {
    out.push("", "## Minor changes", "", "Past dates or wording moved, and no date the events use left the page. Not counted as a change.", "");
    for (const c of minor) out.push(`- ${c.url}`);
  }
  if (failed.length) {
    out.push("", "## Could not read", "", "Not counted as a change. The next run tries again.", "");
    for (const f of failed) out.push(`- ${f.url}: ${f.reason}`);
  }
  if (fresh.length) {
    out.push("", "## New pages", "", "No earlier check to compare with. `--update` records them.", "");
    for (const f of fresh) out.push(`- ${f}`);
  }
  if (blind.length) {
    out.push("", "## Pages with no readable dates", "", "The check finds no date on these pages, so it cannot see changes there. Read them by hand now and then.", "");
    for (const b of blind) out.push(`- ${b}`);
  }
  return out.join("\n") + "\n";
}

/** The lock file as JSON with each page's dates on one line, so diffs stay short. */
export function serializeLock(lock) {
  const urls = Object.keys(lock.pages).sort();
  const body = urls.map((u) => {
    const p = lock.pages[u];
    return `    ${JSON.stringify(u)}: { "via": ${JSON.stringify(p.via)}, "lines": ${JSON.stringify(p.lines)}, "dates": ${JSON.stringify(p.dates)} }`;
  });
  return [
    "{",
    `  "about": ${JSON.stringify(lock.about)},`,
    `  "checkedOn": ${JSON.stringify(lock.checkedOn)},`,
    `  "pages": {`,
    body.join(",\n"),
    "  }",
    "}",
    "",
  ].join("\n");
}
