import { describe, expect, it } from "vitest";
import {
  comparePage,
  contentText,
  dateLines,
  daysBetween,
  findDates,
  formatDay,
  markdownAlternate,
  pageText,
  pickRepresentation,
  renderReport,
  serializeLock,
  sourcePages,
  usedDates,
  type Lock,
  type SourcePage,
} from "../scripts/freshness.mjs";
import { events } from "../src/index.js";
import lockJson from "../sources.lock.json";

describe("findDates", () => {
  it("reads ISO, month-first and day-first dates", () => {
    const text = "Retires 2027-01-22. Notice on November 23, 2026. Also Jan. 5th, 2026 and 22 Feb 2027 and 1 September 2027.";
    expect(findDates(text)).toEqual(["2026-01-05", "2026-11-23", "2027-01-22", "2027-02-22", "2027-09-01"]);
  });

  it("finds the date inside a snapshot ID and a timestamp", () => {
    expect(findDates("gpt-4o-2024-08-06 and 2026-12-18T10:00:00Z")).toEqual(["2024-08-06", "2026-12-18"]);
  });

  it("skips impossible dates, long digit runs and compact snapshot dates", () => {
    expect(findDates("2027-02-30, 12027-01-01, 20250514, February 30, 2027, 31 Apr 2027")).toEqual([]);
  });

  it("reads Sept and Sep", () => {
    expect(findDates("Sept 18, 2027 and Sep. 22, 2027")).toEqual(["2027-09-18", "2027-09-22"]);
  });
});

describe("pageText", () => {
  it("keeps a table row on one line and drops scripts, styles and tags", () => {
    const html = `<!doctype html><html><head><title>x</title><script>var d="2030-01-01"</script></head><body>
      <style>.a{}</style><table><tr><td>claude-opus-4-5</td><td>1</td><td>2027-02-22</td></tr>
      <tr><td>Phi-4</td><td>&mdash;</td><td>2027-01-17</td></tr></table><p>Read&nbsp;more &amp; more</p></body></html>`;
    const t = pageText(html, "text/html; charset=utf-8");
    expect(t.split("\n")).toEqual(["claude-opus-4-5 | 1 | 2027-02-22 |", "Phi-4 | - | 2027-01-17 |", "Read more & more"]);
    expect(findDates(t)).toEqual(["2027-01-17", "2027-02-22"]);
  });

  it("leaves markdown alone apart from spaces", () => {
    expect(pageText("| a  |  January 22, 2027 |\n\n## Next", "text/markdown")).toBe("| a | January 22, 2027 |\n## Next");
  });
});

describe("contentText and dateLines", () => {
  it("drops links to the posts before and after, which change with every new post", () => {
    const t = "Ends on February 8, 2027.\nPrevious: November 10, 2026 Some other post Next: December 1, 2026 Another";
    expect(findDates(contentText(t))).toEqual(["2027-02-08"]);
  });

  it("drops last-updated stamps, in page text and in markdown front matter", () => {
    const t = ["Last updated 2026-12-18 UTC.", 'last_updated: "2026-12-22T00:40:59.000Z"', "lastmod: 2026-12-01", "Shuts down on 2027-03-03."].join("\n");
    expect(findDates(contentText(t))).toEqual(["2027-03-03"]);
  });

  it("keeps a line that says a date was updated when it carries the news", () => {
    expect(findDates(contentText("Update: the shutdown moves to March 3, 2027."))).toEqual(["2027-03-03"]);
  });

  it("keeps only dated lines, lowercased, sorted and unique", () => {
    expect(dateLines("B on 2027-01-01\nno date here\nA  on 2027-01-02\nb on 2027-01-01")).toEqual(["a on 2027-01-02", "b on 2027-01-01"]);
  });
});

describe("markdownAlternate", () => {
  it("uses the .md copy on hosts that publish one", () => {
    expect(markdownAlternate("https://platform.claude.com/docs/en/about-claude/model-deprecations")).toBe(
      "https://platform.claude.com/docs/en/about-claude/model-deprecations.md",
    );
    expect(markdownAlternate("https://developers.openai.com/api/docs/deprecations")).toBe("https://developers.openai.com/api/docs/deprecations.md");
  });

  it("leaves other hosts and URLs that already name a file alone", () => {
    expect(markdownAlternate("https://developers.openai.com/api/docs/models/o1-mini.md")).toBeNull();
    expect(markdownAlternate("https://learn.microsoft.com/en-us/azure/foundry/openai/concepts/model-retirement-schedule")).toBeNull();
    expect(markdownAlternate("not a url")).toBeNull();
  });
});

describe("sourcePages", () => {
  it("lists every official source once, skips tracker-only sources, the skip list and archive snapshots", () => {
    const pages = sourcePages(events, ["https://github.com/BerriAI/litellm/blob/main/model_prices_and_context_window.json"]);
    const urls = pages.map((p) => p.url);
    expect(new Set(urls).size).toBe(urls.length);
    expect([...urls].sort()).toEqual(urls);
    expect(urls).toContain("https://platform.claude.com/docs/en/about-claude/model-deprecations");
    expect(urls).toContain("https://developers.openai.com/api/docs/deprecations");
    expect(urls).toContain("https://learn.microsoft.com/en-us/azure/foundry/openai/concepts/model-retirement-schedule");
    expect(urls.some((u) => u.includes("litellm"))).toBe(false);
    expect(urls.some((u) => u.startsWith("https://web.archive.org/"))).toBe(false);
    const anthropic = pages.find((p) => p.url === "https://platform.claude.com/docs/en/about-claude/model-deprecations")!;
    expect(anthropic.events.map((e) => e.id)).toContain("anthropic-2027-01-22-claude-opus-4-5-20251101");
    // the Azure Claude row that takes Anthropic's date cites Anthropic's page
    expect(anthropic.events.map((e) => e.id)).toContain("azure-openai-2027-01-22-claude-opus-4-5");
  });
});

describe("pickRepresentation", () => {
  const used = new Set(["2027-01-22"]);

  it("keeps the answer that shows the dates the events use", () => {
    const html = { via: "html" as const, text: "2027-01-22 and 2026-01-01 and 2025-01-01" };
    const md = { via: "markdown" as const, text: "2026-01-01" };
    expect(pickRepresentation([html, md], used)?.via).toBe("html");
  });

  it("prefers markdown on a tie, then more dates, and skips empty answers", () => {
    const html = { via: "html" as const, text: "2027-01-22 and 2026-01-01" };
    const md = { via: "markdown" as const, text: "2027-01-22" };
    expect(pickRepresentation([html, md], used)?.via).toBe("markdown");
    expect(pickRepresentation([{ via: "html", text: "" }, null], used)).toBeNull();
  });

  it("collects dates and notice dates", () => {
    expect([...usedDates({ url: "u", title: "t", events: [{ id: "a", date: "2027-01-22", noticeDate: "2026-11-23" }] })].sort()).toEqual([
      "2026-11-23",
      "2027-01-22",
    ]);
  });
});

describe("comparePage", () => {
  const page: SourcePage = {
    url: "https://example.com/deprecations",
    title: "Deprecations",
    events: [
      { id: "x-2027-01-17-phi-4", date: "2027-01-17" },
      { id: "x-2027-02-22-claude", date: "2027-02-22", noticeDate: "2026-11-23" },
    ],
  };

  const today = "2026-12-22";

  it("is new with no earlier entry, and the same when nothing moved", () => {
    const cur = { lines: "h1", dates: ["2027-01-17"] };
    expect(comparePage(page, undefined, cur, today).status).toBe("new");
    expect(comparePage(page, cur, { ...cur }, today).status).toBe("same");
  });

  it("names the events whose date left the page, and new dates no event uses, as a material change", () => {
    const prev = { lines: "h1", dates: ["2026-11-23", "2027-01-17", "2027-02-22"] };
    const cur = { lines: "h2", dates: ["2026-11-23", "2027-02-22", "2027-03-03"] };
    const c = comparePage(page, prev, cur, today);
    expect(c.status).toBe("changed");
    expect(c.material).toBe(true);
    expect(c.added).toEqual(["2027-03-03"]);
    expect(c.removed).toEqual(["2027-01-17"]);
    expect(c.removedInUse).toEqual([{ date: "2027-01-17", events: ["x-2027-01-17-phi-4"] }]);
    expect(c.addedUnused).toEqual(["2027-03-03"]);
  });

  it("calls a new future date material even when no event date moved", () => {
    const c = comparePage(page, { lines: "h1", dates: ["2027-01-17"] }, { lines: "h2", dates: ["2027-01-17", "2027-06-01"] }, today);
    expect(c.material).toBe(true);
  });

  it("calls past dates and reworded lines minor", () => {
    const c = comparePage(page, { lines: "h1", dates: ["2027-01-17", "2024-05-01"] }, { lines: "h2", dates: ["2027-01-17", "2024-03-19"] }, today);
    expect(c.status).toBe("changed");
    expect(c.material).toBe(false);
    const d = comparePage(page, { lines: "h1", dates: ["2027-01-17"] }, { lines: "h2", dates: ["2027-01-17"] }, today);
    expect(d.status).toBe("changed");
    expect(d.linesChanged).toBe(true);
    expect(d.material).toBe(false);
  });
});

describe("renderReport", () => {
  const base = { today: "2027-01-05", dataAsOf: "2026-12-22", checked: 3, changed: [], gone: [], failed: [], fresh: [] };

  it("says nothing changed and how old the data is", () => {
    const r = renderReport(base);
    expect(r).toContain("# No source page changed");
    expect(r).toContain("Checked 3 source pages on 5 Jan 2027. Data as of 22 Dec 2026 (14 days ago).");
    expect(r).not.toContain("--update");
  });

  it("lists changed, gone, unreadable and dateless pages in plain English", () => {
    const r = renderReport({
      ...base,
      changed: [
        {
          url: "https://example.com/d",
          title: "Deprecations",
          eventCount: 2,
          status: "changed",
          added: ["2027-03-03"],
          removed: ["2027-01-17"],
          linesChanged: true,
          removedInUse: [{ date: "2027-01-17", events: ["x-2027-01-17-phi-4"] }],
          addedUnused: ["2027-03-03"],
          material: true,
        },
      ],
      minor: [
        {
          url: "https://example.com/minor",
          title: "Minor",
          eventCount: 1,
          status: "changed",
          added: [],
          removed: [],
          linesChanged: true,
          removedInUse: [],
          addedUnused: [],
          material: false,
        },
      ],
      gone: [{ url: "https://example.com/old", status: 404, eventCount: 1 }],
      failed: [{ url: "https://example.com/slow", reason: "HTTP 503" }],
      blind: ["https://example.com/nodates"],
    });
    expect(r).toContain("# 2 source pages changed");
    expect(r).toContain("- No longer on the page: 17 Jan 2027, used by x-2027-01-17-phi-4.");
    expect(r).toContain("- New on the page, from today on, and no event that cites it uses the date: 3 Mar 2027.");
    expect(r).toContain("## Minor changes");
    expect(r).toContain("- https://example.com/minor");
    expect(r).toContain("- https://example.com/old (HTTP 404, 1 event)");
    expect(r).toContain("- https://example.com/slow: HTTP 503");
    expect(r).toContain("- https://example.com/nodates");
    expect(r).toContain("npm run check-sources -w @breakdate/data -- --update");
    expect(r).not.toMatch(/[\u2013\u2014]/);
    expect(r).not.toMatch(/\b(revolutionary|seamless|supercharge|game-changer|unlock|effortless|blazing|cutting-edge|leverage)\b/i);
  });
});

describe("dates helpers", () => {
  it("formats and counts days", () => {
    expect(formatDay("2027-01-22")).toBe("22 Jan 2027");
    expect(daysBetween("2026-12-22", "2027-01-14")).toBe(23);
  });
});

describe("sources.lock.json", () => {
  const lock = lockJson as unknown as Lock;

  it("holds only hashes and ISO dates, for pages the dataset still cites", () => {
    const cited = new Set(sourcePages(events).map((p) => p.url));
    expect(lock.checkedOn).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(Object.keys(lock.pages).length).toBeGreaterThan(50);
    for (const [url, p] of Object.entries(lock.pages)) {
      expect(cited.has(url), url).toBe(true);
      expect(Object.keys(p).sort()).toEqual(["dates", "lines", "via"]);
      expect(["html", "markdown", "md-file"]).toContain(p.via);
      expect(p.lines).toMatch(/^[0-9a-f]{64}$/);
      for (const d of p.dates) expect(d).toMatch(/^\d{4}-\d{2}-\d{2}$/);
      expect([...p.dates].sort()).toEqual(p.dates);
    }
  });

  it("covers the official model deprecation pages", () => {
    for (const url of [
      "https://developers.openai.com/api/docs/deprecations",
      "https://platform.claude.com/docs/en/about-claude/model-deprecations",
      "https://aistudio.google.com/docs/deprecations",
      "https://docs.cloud.google.com/gemini/platform/models/model-versions",
      "https://docs.aws.amazon.com/bedrock/latest/userguide/model-lifecycle-legacy.html",
      "https://learn.microsoft.com/en-us/azure/foundry/openai/concepts/model-retirement-schedule",
      "https://docs.mistral.ai/models",
    ]) {
      expect(lock.pages[url]?.dates.length, url).toBeGreaterThan(0);
    }
  });

  it("round-trips through serializeLock", () => {
    expect(JSON.parse(serializeLock(lock))).toEqual(lock);
  });

  it("finds each official event's date on at least one page it cites", () => {
    // Fails after an --update when a vendor page dropped or moved a date the data still uses: check those events.
    // Pages with no readable dates are skipped. KNOWN lists events whose page no longer shows the date, with why.
    const KNOWN: Record<string, string> = {
      "google-2025-11-14-gemini-2.0-flash-exp-image-generation": "2025 entry has scrolled off the Gemini API release notes page",
      "google-2025-12-02-gemini-2.0-flash-thinking-exp": "2025 entry has scrolled off the Gemini API release notes page",
    };
    const missing: string[] = [];
    for (const e of events) {
      if (e.confidence !== "official" || KNOWN[e.id]) continue;
      const pages = e.sources.map((s) => lock.pages[s.url]).filter((p) => p && p.dates.length > 0);
      if (!pages.length) continue;
      if (!pages.some((p) => p!.dates.includes(e.date))) missing.push(`${e.id} (${e.date})`);
    }
    expect(missing).toEqual([]);
  });
});
