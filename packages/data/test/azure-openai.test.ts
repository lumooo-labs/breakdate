import { describe, expect, it } from "vitest";
import { azureOpenaiEvents } from "../src/events/azure-openai.js";
import { openaiEvents } from "../src/events/openai.js";
import { trackerEvents } from "../src/events/tracker.js";
import { validateEvents } from "../src/validate.js";
import type { BreakEvent } from "../src/types.js";

const URL = "https://learn.microsoft.com/en-us/azure/foundry/openai/concepts/model-retirement-schedule";
const RETIRED_URL = "https://learn.microsoft.com/en-us/azure/foundry/openai/concepts/retired-models";
const LIFECYCLE_URL = "https://learn.microsoft.com/en-us/azure/foundry/openai/concepts/model-retirements";
const LITELLM_URL = "https://github.com/BerriAI/litellm/blob/main/model_prices_and_context_window.json";
const ANTHROPIC_URL = "https://platform.claude.com/docs/en/about-claude/model-deprecations";
/** Dated snapshot IDs read from the Snapshots lists on developers.openai.com/api/docs/models/<name>.md, 22 Dec 2026. */
const OPENAI_MODEL_PAGE_SNAPSHOTS = [
  "gpt-5.2-2025-12-11", "gpt-5.4-2026-03-05", "gpt-5.4-mini-2026-03-17", "gpt-5.4-pro-2026-03-05",
  "sora-2-2025-10-06", "sora-2-2025-12-08",
];
const find = (id: string): BreakEvent | undefined => azureOpenaiEvents.find((e) => e.models?.includes(id));
const slug = (e: BreakEvent) => `${e.provider}-${e.date}-${e.models![0]!}`.toLowerCase().replace(/[^a-z0-9.-]/g, "-");

describe("azure-openai events: shape", () => {
  it("passes the dataset validator on its own", () => {
    expect(validateEvents(azureOpenaiEvents)).toEqual([]);
  });

  it("is all provider azure-openai, official, from the retirement schedule, with good ids and text", () => {
    expect(azureOpenaiEvents.length).toBeGreaterThan(80);
    const seen = new Set<string>();
    for (const e of azureOpenaiEvents) {
      expect(e.provider).toBe("azure-openai");
      expect(e.kind).toBe("model-retirement");
      expect(e.confidence).toBe("official");
      // Anthropic's deprecations page first where it sets a Claude row's date, so the first link backs the date shown
      const own = e.summary.includes("Anthropic's deprecations page") ? e.sources.slice(1) : e.sources;
      if (own !== e.sources) expect(e.sources[0]!.url, e.id).toBe(ANTHROPIC_URL);
      // then the schedule or the retired page, then the lifecycle policy that says retired models return 410 Gone
      expect([URL, RETIRED_URL], e.id).toContain(own[0]!.url);
      expect(own[1], e.id).toEqual({ url: LIFECYCLE_URL, title: expect.any(String), checkedOn: "2026-12-22" });
      // then LiteLLM where the summary quotes it
      expect(own.slice(2).map((s) => s.url), e.id).toEqual(e.summary.includes("community list (LiteLLM)") ? [LITELLM_URL] : []);
      for (const s of e.sources) expect(s.checkedOn).toBe(s.url === LITELLM_URL ? "2026-12-21" : "2026-12-22");
      expect(e.summary).toContain("410 Gone");
      expect(e.id).toBe(slug(e));
      expect(e.date >= "2025-01-01", e.id).toBe(true);
      expect(e.title + e.summary).not.toMatch(/[\u2013\u2014]/);
      for (const m of e.models!) {
        expect(seen.has(m), m).toBe(false);
        seen.add(m);
      }
    }
  });

  it("never offers a replacement that retires on Azure on or before 31 Dec 2027, whatever the case of the ID", () => {
    const retire = new Map<string, string>();
    for (const e of azureOpenaiEvents) for (const m of e.models!) retire.set(m.toLowerCase(), e.date);
    for (const e of azureOpenaiEvents) for (const r of e.replacements ?? []) {
      const d = retire.get(r.toLowerCase());
      expect(d === undefined || d > "2027-12-31", `${e.id} -> ${r} (${d})`).toBe(true);
    }
  });

  it("only uses <name>-<date> IDs that an official OpenAI page lists", () => {
    const known = new Set<string>(OPENAI_MODEL_PAGE_SNAPSHOTS);
    for (const e of openaiEvents) if (e.confidence === "official") for (const m of e.models ?? []) known.add(m);
    for (const e of azureOpenaiEvents) for (const m of e.models!) {
      if (/-\d{4}-\d{2}-\d{2}$/.test(m)) expect(known.has(m), `${e.id}: ${m}`).toBe(true);
    }
    // Azure's gpt-5.5 is version 2026-04-24; OpenAI's snapshot is gpt-5.5-2026-04-23. Neither is invented here.
    expect(find("gpt-5.5")!.models).not.toContain("gpt-5.5-2026-04-24");
    expect(find("gpt-5.5-2026-04-24")).toBeUndefined();
    expect(find("gpt-chat-latest-2026-05-05")).toBeUndefined();
    expect(find("model-router-2025-05-19")).toBeUndefined();
  });

  it("warns, with a source, when LiteLLM reports that an official replacement retires by the end of 2027", () => {
    const reported = new Map<string, string>();
    for (const e of trackerEvents) if (e.provider === "azure-openai") for (const m of e.models!) reported.set(m.toLowerCase(), e.date);
    let warned = 0;
    for (const e of azureOpenaiEvents) for (const r of e.replacements ?? []) {
      const d = reported.get(r.toLowerCase());
      if (d === undefined || d > "2027-12-31") continue;
      warned++;
      expect(e.summary, e.id).toContain(`A community list (LiteLLM) reports that ${r} retires on`);
      expect(e.sources.map((s) => s.url), e.id).toContain(LITELLM_URL);
    }
    expect(warned).toBeGreaterThanOrEqual(5);
    expect(find("gpt-realtime-mini")!.summary).toContain("gpt-realtime-2.1-mini retires on 31 Jul 2027, so check that date before you switch");
  });
});

describe("azure-openai events: what happens on the date", () => {
  it("says calls return 410 Gone, and hedges only where a replacement could take over the deployment", () => {
    const flat = "After that, calls return 410 Gone.";
    const hedged = "After that, calls return 410 Gone unless the deployment has been upgraded to a replacement.";
    for (const e of azureOpenaiEvents) {
      expect(e.summary.includes(flat) !== e.summary.includes(hedged), e.id).toBe(true);
    }
    expect(find("model-router")!.summary).toContain(flat);
    expect(find("tts")!.summary).toContain(hedged);
  });

  it("does not say both 'returns 410 Gone' and 'upgrades automatically' flatly for gpt-4o 2024-05-13", () => {
    const s = find("gpt-4o-2024-05-13")!.summary;
    expect(s).toContain("unless the deployment has been upgraded to a replacement");
    expect(s).toContain("Global and Data Zone Standard deployments move to gpt-5.1 automatically");
    expect(s).toContain("Provisioned deployments do not");
  });

  it("explains Auto-update to default for the footnote 3 rows", () => {
    for (const m of ["gpt-4o-2024-11-20", "gpt-4o-2024-08-06", "gpt-4o-mini", "gpt-4.1-mini"]) {
      expect(find(m)!.summary, m).toContain("If you chose Auto-update to default, Azure upgrades the deployment");
    }
  });
});

describe("azure-openai events: Cohere embeddings", () => {
  it("does not offer Cohere-embed-v5 models, which retire on 10 Aug 2027, as fixes", () => {
    const v4 = find("embed-v-4-0")!;
    expect(v4.date).toBe("2027-06-01");
    expect(v4.replacements).toBeUndefined();
    expect(v4.summary).toContain("Microsoft lists Cohere-embed-v5-pro, which retires on 10 Aug 2027.");
    const v3 = find("Cohere-embed-v3-english")!;
    expect(v3.date).toBe("2027-02-15");
    expect(v3.replacements).toBeUndefined();
    expect(v3.summary).toContain("Microsoft lists Cohere-embed-v5-fast and Cohere-embed-v5-pro, which retire on 10 Aug 2027.");
  });
});

describe("azure-openai events: retired models page", () => {
  it("adds the 2025 and 2026 rows from the retired models page", () => {
    const cases: [string, string][] = [
      ["gpt-5-chat", "2026-06-29"],
      ["gpt-5.3-chat", "2026-06-29"],
      ["sora-2", "2026-11-02"],
      ["sora-2-2025-10-06", "2026-07-15"],
      ["claude-opus-4-1", "2026-08-05"],
      ["DeepSeek-R1", "2026-08-13"],
      ["MAI-Image-2", "2026-08-15"],
      ["grok-3", "2026-05-01"],
      ["gpt-4-32k", "2025-06-06"],
      ["gpt-35-turbo-16k", "2025-04-30"],
      ["gpt-4o-realtime-preview-2024-10-01", "2025-03-26"],
      ["o1-preview", "2025-07-28"],
      ["dall-e-2", "2025-01-27"],
    ];
    for (const [m, d] of cases) {
      const e = find(m);
      expect(e?.date, m).toBe(d);
      expect(e?.sources[0]!.url, m).toBe(RETIRED_URL);
    }
  });

  it("leaves out a plain name whose replacement is a newer version of the same model", () => {
    expect(find("gpt-35-turbo")).toBeUndefined();
    expect(find("gpt-4o-realtime-preview")).toBeUndefined();
  });

  it("leaves out 2024 rows and names that are not IDs", () => {
    for (const m of ["text-davinci-003", "ada", "Jamba Instruct", "Command R"]) expect(find(m), m).toBeUndefined();
  });

  it("names retired replacements instead of offering them", () => {
    const e = find("gpt-5-chat")!;
    expect(e.replacements).toBeUndefined();
    expect(e.summary).toContain("gpt-chat-latest, which retires on 12 Jan 2027 (version 2026-08-06) and 2 Feb 2027 (version 2026-10-07)");
  });
});

describe("azure-openai events: gpt-4o and friends", () => {
  it("gpt-4o version 2024-05-13 retires on 14 Jan 2027", () => {
    const e = find("gpt-4o-2024-05-13")!;
    expect(e.date).toBe("2027-01-14");
    expect(e.models).toEqual(["gpt-4o", "gpt-4o-2024-05-13"]);
    expect(e.summary).toContain("Regional Standard deployments already retired on 31 Mar 2026");
    expect(e.title).toBe("Azure OpenAI retires gpt-4o version 2024-05-13");
  });

  it("the plain name gpt-4o sits with version 2024-05-13, the first to retire", () => {
    const e = find("gpt-4o")!;
    expect(e.id).toBe("azure-openai-2027-01-14-gpt-4o");
    expect(e.date).toBe("2027-01-14");
    expect(e.models).toEqual(["gpt-4o", "gpt-4o-2024-05-13"]);
    expect(e.versions).toEqual(["2024-05-13"]);
    expect(e.summary).toContain("Versions 2024-08-06 and 2024-11-20 retire on 14 Apr 2027");
    const later = find("gpt-4o-2024-11-20")!;
    expect(later.id).toBe("azure-openai-2027-04-14-gpt-4o-2024-11-20");
    expect(later.models).toEqual(["gpt-4o-2024-11-20"]);
    expect(later.replacements).toEqual(["gpt-6-luna"]);
    expect(later.summary).toContain("Version 2024-05-13 retires on 14 Jan 2027");
  });

  it("gpt-4o 2024-08-06 retires on 14 Apr 2027 and its fine-tunes run until 1 Oct 2027", () => {
    const e = find("gpt-4o-2024-08-06")!;
    expect(e.date).toBe("2027-04-14");
    expect(e.fineTunesAffected).toBe(false);
    expect(e.summary).toContain("Fine-tuned deployments keep running until 1 Oct 2027");
  });

  it("has other known Azure dates", () => {
    const cases: [string, string][] = [
      ["gpt-4o-mini", "2027-04-14"],
      ["gpt-4o-mini-2024-07-18", "2027-04-14"],
      ["gpt-4.1", "2027-04-14"],
      ["gpt-4.1-mini-2025-04-14", "2027-04-14"],
      ["gpt-4.1-nano", "2027-04-14"],
      ["o3", "2026-11-19"],
      ["o4-mini", "2026-11-19"],
      ["codex-mini", "2026-11-17"],
      ["gpt-5", "2027-02-09"],
      ["gpt-5.1", "2027-07-13"],
      ["gpt-6-luna", "2028-03-11"],
      ["gpt-4o-transcribe", "2027-02-26"],
      ["whisper", "2027-02-26"],
      ["tts-hd", "2027-01-20"],
      ["gpt-4o-mini-transcribe-2025-03-20", "2027-01-20"],
      ["gpt-4o-mini-transcribe", "2027-01-20"],
      ["gpt-4o-mini-transcribe-2025-12-15", "2027-06-15"],
      ["text-embedding-ada-002", "2028-02-09"],
      ["claude-opus-4-5", "2027-01-22"],
      ["Llama-4-Scout-17B-16E-Instruct", "2027-02-03"],
      ["grok-4", "2027-02-03"],
    ];
    for (const [m, d] of cases) expect(find(m)?.date, m).toBe(d);
  });

  it("gives Microsoft's replacements where they last long enough", () => {
    expect(find("o3")!.replacements).toEqual(["gpt-5.6-sol"]);
    expect(find("o3-mini")!.replacements).toEqual(["gpt-5.6-terra"]);
    expect(find("gpt-4o-mini")!.replacements).toEqual(["gpt-6-luna"]);
    // gpt-5.1 itself retires on 13 Jul 2027, so it is named, not offered
    expect(find("gpt-4o-2024-05-13")!.replacements).toBeUndefined();
    expect(find("gpt-4o-2024-05-13")!.summary).toContain("gpt-5.1, which retires on 13 Jul 2027");
  });

  it("lists the Meta models that appear in both sections only once", () => {
    const e = find("Llama-3.3-70B-Instruct")!;
    expect(e.models).toEqual(["Llama-3.3-70B-Instruct", "Llama-4-Maverick-17B-128E-Instruct-FP8", "Llama-4-Scout-17B-16E-Instruct"]);
  });
});

describe("azure-openai events: plain names with several versions", () => {
  // Rows from the retirement schedule, read 22 Dec 2026: [plain name, versions that retire first, date, later versions]
  const ROWS: Array<[string, string[], string, string]> = [
    ["gpt-4o", ["2024-05-13"], "2027-01-14", "Versions 2024-08-06 and 2024-11-20 retire on 14 Apr 2027"],
    ["gpt-4o-mini-transcribe", ["2025-03-20"], "2027-01-20", "Version 2025-12-15 retires on 15 Jun 2027"],
    ["gpt-4o-mini-tts", ["2025-03-20"], "2027-01-20", "Version 2025-12-15 retires on 15 Jun 2027"],
    ["gpt-audio-mini", ["2025-10-06"], "2027-04-06", "Version 2025-12-15 retires on 15 Jun 2027"],
    ["gpt-realtime-mini", ["2025-10-06"], "2027-04-06", "Version 2025-12-15 retires on 15 Jun 2027"],
    ["model-router", ["2025-05-19", "2025-08-07"], "2027-01-27", "Version 2025-11-18 retires on 20 May 2027"],
    ["gpt-chat-latest", ["2026-08-06"], "2027-01-12", "Version 2026-10-07 retires on 2 Feb 2027"],
  ];

  it.each(ROWS)("%s gets the earliest date among the versions still running", (name, versions, date, later) => {
    const e = find(name)!;
    expect(e.date).toBe(date);
    expect(e.models![0]).toBe(name);
    expect(e.versions).toEqual(versions);
    expect(e.title).toContain(versions.length === 1 ? `version ${versions[0]}` : `versions ${versions.join(" and ")}`);
    expect(e.summary).toContain(later);
  });

  it("never puts a plain name in an event later than one of its dated versions still running on the read date", () => {
    const date = new Map<string, string>();
    for (const e of azureOpenaiEvents) for (const m of e.models!) date.set(m, e.date);
    for (const [m, d] of date) {
      const v = /^(.*)-(\d{4}-\d{2}-\d{2})$/.exec(m);
      // versions that had already retired when the page was read (sora-2-2025-10-06) do not count
      if (!v || d < "2026-12-22") continue;
      const plain = date.get(v[1]!);
      if (plain !== undefined) expect(plain <= d, `${v[1]} (${plain}) vs ${m} (${d})`).toBe(true);
    }
  });

  it("sets versions only where other versions of the plain name retire later, and only on the plain name's event", () => {
    for (const e of azureOpenaiEvents) {
      if (!e.versions) continue;
      expect(e.versions.length, e.id).toBeGreaterThan(0);
      expect(e.summary, e.id).toMatch(/Versions? [\d-]+(?: and [\d-]+)? retires? on /);
      for (const v of e.versions) expect(e.title, e.id).toContain(v);
    }
  });

  it("drops the events of later versions that have no ID of their own", () => {
    expect(azureOpenaiEvents.find((e) => e.id === "azure-openai-2027-05-20-model-router")).toBeUndefined();
    expect(azureOpenaiEvents.find((e) => e.id === "azure-openai-2027-02-02-gpt-chat-latest")).toBeUndefined();
  });

  it("gives no replacement for gpt-4o version 2024-05-13: Microsoft lists gpt-5.1, which retires on 13 Jul 2027", () => {
    const e = find("gpt-4o")!;
    expect(e.replacements).toBeUndefined();
    expect(find("gpt-5.1")!.date).toBe("2027-07-13");
    expect(e.summary).toContain("gpt-5.1, which retires on 13 Jul 2027");
  });
});

describe("azure-openai events: Claude on Microsoft Foundry", () => {
  it("dates claude-opus-4-5 on Foundry 22 Jan 2027, Anthropic's date, and names Microsoft's 22 Feb", () => {
    const e = find("claude-opus-4-5")!;
    expect(e.id).toBe("azure-openai-2027-01-22-claude-opus-4-5");
    expect(e.date).toBe("2027-01-22");
    expect(e.sources.map((s) => s.url)).toEqual([ANTHROPIC_URL, URL, LIFECYCLE_URL, LITELLM_URL]);
    expect(e.summary).toContain("Anthropic's deprecations page says Microsoft Foundry follows Anthropic's date, 22 Jan 2027.");
    expect(e.summary).toContain("Microsoft's retirement schedule lists 22 Feb 2027.");
    expect(e.summary).toContain("Plan for 22 Jan, the earlier date.");
    expect(e.replacements).toEqual(["claude-opus-5-5"]);
  });

  it("never gives a Foundry Claude row a later date than Anthropic's own retirement date for that model", async () => {
    const { anthropicEvents } = await import("../src/events/anthropic.js");
    const anthropicDate = new Map<string, string>();
    for (const a of anthropicEvents) for (const m of a.models ?? []) anthropicDate.set(m, a.date);
    for (const e of azureOpenaiEvents) for (const m of e.models!) {
      const a = anthropicDate.get(m);
      if (a) expect(e.date <= a, `${e.id}: Anthropic retires ${m} on ${a}`).toBe(true);
    }
  });
});

describe("azure-openai events: Phi-4", () => {
  it("keeps Microsoft's replacement name as the page writes it and says so", () => {
    const e = find("Phi-4")!;
    expect(e.date).toBe("2027-01-17");
    expect(e.models).toEqual(["Phi-4", "Phi-4-mini-instruct", "Phi-4-mini-reasoning", "Phi-4-multimodal-instruct", "Phi-4-reasoning"]);
    expect(e.replacements).toEqual(["microsoft--phi-4"]);
    expect(e.summary).toContain("microsoft--phi-4 on Foundry Managed Compute");
    expect(e.summary).toContain("two hyphens");
  });
});
