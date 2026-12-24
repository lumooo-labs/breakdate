import { describe, expect, it } from "vitest";
import { anthropicEvents } from "../src/events/anthropic.js";
import { validateEvents } from "../src/validate.js";
import type { BreakEvent } from "../src/types.js";

const DEPRECATIONS_URL = "https://platform.claude.com/docs/en/about-claude/model-deprecations";
const ARCHIVE_2025_03 = "https://web.archive.org/web/20250303051919/https://docs.anthropic.com/en/docs/about-claude/models/all-models";
const ARCHIVE_2025_09 = "https://web.archive.org/web/20250902222036/https://docs.anthropic.com/en/docs/about-claude/models/overview";

/**
 * Every dated Claude API ID that had an alias, with the alias and the page that documents it. Read on 22 Dec 2026 from
 * the live deprecations page (4.5 aliases) and from Anthropic's models pages archived on 3 Mar 2025 and 2 Sep 2025.
 */
const DOCUMENTED_ALIASES: Record<string, { alias: string; source: string }> = {
  "claude-opus-4-5-20251101": { alias: "claude-opus-4-5", source: DEPRECATIONS_URL },
  "claude-sonnet-4-5-20250929": { alias: "claude-sonnet-4-5", source: DEPRECATIONS_URL },
  "claude-opus-4-20250514": { alias: "claude-opus-4-0", source: ARCHIVE_2025_09 },
  "claude-sonnet-4-20250514": { alias: "claude-sonnet-4-0", source: ARCHIVE_2025_09 },
  "claude-3-7-sonnet-20250219": { alias: "claude-3-7-sonnet-latest", source: ARCHIVE_2025_03 },
  "claude-3-5-haiku-20241022": { alias: "claude-3-5-haiku-latest", source: ARCHIVE_2025_03 },
  "claude-3-5-sonnet-20241022": { alias: "claude-3-5-sonnet-latest", source: ARCHIVE_2025_03 },
  "claude-3-opus-20240229": { alias: "claude-3-opus-latest", source: ARCHIVE_2025_03 },
};
/** Dated IDs that never had an alias on those pages (the alias went to a later snapshot, or there was none). */
const NO_ALIAS = new Set(["claude-3-5-sonnet-20240620", "claude-3-haiku-20240307", "claude-3-sonnet-20240229"]);
/**
 * Documented aliases left out on purpose. claude-opus-4-1 would also match Vertex AI's claude-opus-4-1@20250805, which
 * Google-managed Vertex still serves, so listing it would flag working Vertex code.
 */
const LEFT_OUT: Record<string, string> = { "claude-opus-4-1-20250805": "claude-opus-4-1" };
const byModel = (id: string): BreakEvent | undefined => anthropicEvents.find((e) => e.models?.includes(id));

describe("anthropic events", () => {
  it("passes the dataset validator on its own", () => {
    expect(validateEvents(anthropicEvents)).toEqual([]);
  });

  it("is all official model retirements from the Claude docs deprecations page", () => {
    expect(anthropicEvents).toHaveLength(21);
    for (const e of anthropicEvents) {
      expect(e.provider).toBe("anthropic");
      expect(e.kind).toBe("model-retirement");
      expect(e.confidence).toBe("official");
      expect(e.sources[0]).toEqual({ url: DEPRECATIONS_URL, title: expect.any(String), checkedOn: "2026-12-22" });
      // a second source only where an alias comes from an archived Anthropic models page
      const archived = DOCUMENTED_ALIASES[e.models![0]!]?.source;
      const extra = archived && archived !== DEPRECATIONS_URL ? [archived] : [];
      expect(e.sources.slice(1).map((s) => s.url), e.id).toEqual(extra);
      for (const s of e.sources) expect(s.checkedOn).toBe("2026-12-22");
      expect(e.id).toBe(`anthropic-${e.date}-${e.models![0]}`);
      expect(e.replacements?.length, e.id).toBeGreaterThan(0);
      expect(e.noticeDate! < e.date, e.id).toBe(true);
      expect(e.title + e.summary).not.toMatch(/[\u2013\u2014]/);
    }
  });

  it("lists every model ID once", () => {
    const all = anthropicEvents.flatMap((e) => e.models ?? []);
    expect(new Set(all).size).toBe(all.length);
    expect(all).toHaveLength(29);
  });

  it("lists the documented alias with every dated ID that had one", () => {
    for (const e of anthropicEvents) {
      for (const m of e.models!) {
        if (!/-\d{8}$/.test(m)) continue;
        const doc = DOCUMENTED_ALIASES[m];
        if (doc) {
          expect(e.models, `${m} should list ${doc.alias}`).toContain(doc.alias);
          expect(e.summary, e.id).toContain(doc.alias);
        } else if (LEFT_OUT[m]) {
          expect(e.models, m).not.toContain(LEFT_OUT[m]);
        } else {
          // a new dated ID: look up its alias on Anthropic's models pages, then add it to DOCUMENTED_ALIASES or NO_ALIAS
          expect(NO_ALIAS.has(m), `${m}: check Anthropic's models pages for an alias`).toBe(true);
        }
      }
    }
  });

  it("puts each alias in its snapshot's event, with that event's date", () => {
    const cases: [alias: string, snapshot: string, date: string][] = [
      ["claude-3-5-haiku-latest", "claude-3-5-haiku-20241022", "2026-02-19"],
      ["claude-3-7-sonnet-latest", "claude-3-7-sonnet-20250219", "2026-02-19"],
      ["claude-3-5-sonnet-latest", "claude-3-5-sonnet-20241022", "2025-10-28"],
      ["claude-3-opus-latest", "claude-3-opus-20240229", "2026-01-05"],
      ["claude-sonnet-4-0", "claude-sonnet-4-20250514", "2026-06-15"],
      ["claude-opus-4-0", "claude-opus-4-20250514", "2026-06-15"],
    ];
    for (const [alias, snapshot, date] of cases) {
      const e = byModel(alias);
      expect(e, alias).toBe(byModel(snapshot));
      expect(e?.date, alias).toBe(date);
      expect(e?.models, alias).toEqual([snapshot, alias]);
    }
  });

  it("does not list claude-opus-4-1, so Vertex AI's claude-opus-4-1@20250805 is not flagged", () => {
    expect(byModel("claude-opus-4-1")).toBeUndefined();
    expect(byModel("claude-opus-4-1-20250805")?.models).toEqual(["claude-opus-4-1-20250805"]);
  });

  it("has Claude Opus 4.5 retiring on 22 Jan 2027 with both IDs and both replacements", () => {
    const e = byModel("claude-opus-4-5-20251101");
    expect(e?.date).toBe("2027-01-22");
    expect(e?.noticeDate).toBe("2026-11-23");
    expect(e?.models).toEqual(["claude-opus-4-5-20251101", "claude-opus-4-5"]);
    expect(e?.replacements).toEqual(["claude-opus-5-6", "claude-opus-5-5"]);
    expect(e?.summary).toMatch(/data retention/);
  });

  it("tells Opus 4.5 users that Foundry follows the same date", () => {
    expect(byModel("claude-opus-4-5")?.summary).toMatch(/22 Jan 2027 on the Claude API and on Microsoft Foundry/);
  });

  it("warns that the Opus 4.5 replacements reject non-default sampling parameters", () => {
    const s = byModel("claude-opus-4-5-20251101")!.summary;
    expect(s).toMatch(/400 error/);
    expect(s).toMatch(/temperature, top_p or top_k/);
    expect(s).toMatch(/remove them when you switch/);
  });

  it("has the past retirements with the right dates and replacements", () => {
    const check = (id: string, date: string, repl: string[]) => {
      expect(byModel(id)?.date, id).toBe(date);
      expect(byModel(id)?.replacements, id).toEqual(repl);
    };
    check("claude-sonnet-4-5", "2026-11-30", ["claude-sonnet-5-6"]);
    check("claude-sonnet-4-5-20250929", "2026-11-30", ["claude-sonnet-5-6"]);
    check("claude-opus-4-1-20250805", "2026-08-05", ["claude-opus-4-8"]);
    check("claude-sonnet-4-20250514", "2026-06-15", ["claude-sonnet-5-5"]);
    check("claude-opus-4-20250514", "2026-06-15", ["claude-opus-4-8"]);
    check("claude-3-haiku-20240307", "2026-04-20", ["claude-haiku-4-5-20251001"]);
    check("claude-3-5-haiku-20241022", "2026-02-19", ["claude-haiku-4-5-20251001"]);
    check("claude-3-7-sonnet-20250219", "2026-02-19", ["claude-sonnet-5-5"]);
    check("claude-3-5-sonnet-20240620", "2025-10-28", ["claude-sonnet-5-5"]);
    check("claude-3-5-sonnet-20241022", "2025-10-28", ["claude-sonnet-5-5"]);
    check("claude-3-opus-20240229", "2026-01-05", ["claude-opus-4-8"]);
    check("claude-2.0", "2025-07-21", ["claude-opus-4-8"]);
    check("claude-2.1", "2025-07-21", ["claude-opus-4-8"]);
    check("claude-3-sonnet-20240229", "2025-07-21", ["claude-sonnet-5-5"]);
    check("claude-instant-1.2", "2024-11-06", ["claude-haiku-4-5-20251001"]);
  });

  it("does not list active models or models without a retirement date", () => {
    for (const m of ["claude-haiku-4-5-20251001", "claude-opus-4-6", "claude-sonnet-4-6", "claude-mythos-preview", "claude-opus-5-6"]) {
      expect(byModel(m), m).toBeUndefined();
    }
  });

  it("uses Claude API IDs only, not Bedrock or Vertex forms", () => {
    for (const m of anthropicEvents.flatMap((e) => e.models ?? [])) {
      expect(m).toMatch(/^claude-[a-z0-9.-]+$/);
      expect(m).not.toMatch(/@|:|^anthropic\.|-v\d+$/);
    }
  });

  it("sets no migration rules and no fine-tune flags", () => {
    for (const e of anthropicEvents) {
      expect(e.migrationRules).toBeUndefined();
      expect(e.fineTunesAffected).toBeUndefined();
    }
  });
});
