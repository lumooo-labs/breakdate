import { describe, expect, test } from "vitest";
import { type BreakEvent, scan } from "../src/index.js";
import { AZURE_GPT41, GPT4O, GPT4O_MINI, TODAY, fixtureEvents } from "./fixtures/events.js";

const opts = { today: TODAY, events: fixtureEvents };
const one = (path: string, content: string, o: Partial<typeof opts> & Record<string, unknown> = {}) =>
  scan([{ path, content }], { ...opts, ...o });

describe("model ID boundaries", () => {
  test.each([
    ['m = "openai/gpt-4o"', "gpt-4o"],
    ['m = "azure:gpt-4o"', "gpt-4o"],
    ["m = 'gpt-4o'", "gpt-4o"],
    ['m = "gpt-4o@2024"', "gpt-4o"],
    ['m = "gpt-4o-mini"', "gpt-4o-mini"],
    ['m = "gpt-4.1"', "gpt-4.1"],
    ['m = "gpt-4.1-mini-2025-04-14"', "gpt-4.1-mini-2025-04-14"],
  ])("%s matches %s", (code, model) => {
    const r = one("a.py", code + "\n");
    expect(r.findings.filter((f) => f.ruleId === "model-id").map((f) => f.model)).toEqual([model]);
  });

  test("JS template strings count as strings", () => {
    expect(one("a.ts", "const m = `gpt-4o`;\n").findings.map((f) => f.model)).toEqual(["gpt-4o"]);
  });

  test("outside strings, Python and JS text is not a model ID", () => {
    expect(one("a.py", "import gpt_4o\nx = a - gpt-4o\n").findings).toEqual([]);
  });

  test("generic IDs like tts need a model setting around them", () => {
    const tts: BreakEvent = { ...GPT4O, id: "x-tts", models: ["tts", "o1"], migrationRules: [], replacements: [] };
    const content = 'import whisper\nfeature = "tts"\nmode = "o1"\nclient.audio.speech.create(model="tts", input="x")\nREASONING_MODEL = "o1"\n';
    const r = scan([{ path: "a.py", content }], { today: TODAY, events: [tts] });
    expect(r.findings.map((f) => [f.model, f.line])).toEqual([
      ["tts", 4],
      ["o1", 5],
    ]);
    const y = scan([{ path: "c.yaml", content: "voice: tts\nmodel: tts\n" }], { today: TODAY, events: [tts] });
    expect(y.findings.map((f) => f.line)).toEqual([2]);
  });

  test("Bedrock cross-region prefixes", () => {
    const bedrock: BreakEvent = {
      ...GPT4O,
      id: "aws-bedrock-x",
      provider: "aws-bedrock",
      models: ["anthropic.claude-3-5-sonnet-20240620-v1:0"],
      migrationRules: [],
    };
    const content = 'a = "anthropic.claude-3-5-sonnet-20240620-v1:0"\nb = "us.anthropic.claude-3-5-sonnet-20240620-v1:0"\nc = "xx.anthropic.claude-3-5-sonnet-20240620-v1:0"\n';
    const r = scan([{ path: "a.py", content }], { today: TODAY, events: [bedrock] });
    expect(r.findings.map((f) => [f.line, f.column])).toEqual([
      [1, 6],
      [2, 9],
    ]);
  });

  test.each(['m = "gpt-4o-mini-transcribe"', 'm = "gpt-4.10"', 'm = "xgpt-4o"', 'm = "gpt-4o.x"', 'm = "gpt-4o_x"', 'm = "GPT-4O"'])(
    "%s does not match",
    (code) => {
      expect(one("a.py", code + "\n").findings).toEqual([]);
    },
  );

  test("start and end of text count as boundaries", () => {
    const r = one("models.txt", "gpt-4o", { includeDocs: true });
    expect(r.findings).toHaveLength(1);
    expect(r.findings[0]).toMatchObject({ line: 1, column: 1 });
  });

  test("the longest listed ID wins", () => {
    const transcribe: BreakEvent = {
      ...GPT4O_MINI,
      id: "openai-2027-02-26-gpt-4o-mini-transcribe",
      title: "OpenAI shuts down gpt-4o-mini-transcribe",
      date: "2027-02-26",
      models: ["gpt-4o-mini-transcribe"],
      replacements: ["gpt-transcribe"],
      migrationRules: [],
    };
    const r = scan([{ path: "a.py", content: 'a = "gpt-4o-mini-transcribe"\nb = "gpt-4o-mini"\n' }], {
      today: TODAY,
      events: [GPT4O_MINI, transcribe],
    });
    expect(r.findings.map((f) => [f.model, f.line])).toEqual([
      ["gpt-4o-mini-transcribe", 1],
      ["gpt-4o-mini", 2],
    ]);
  });

  test("an ID with capitals in the dataset also matches its lowercase form", () => {
    const ev: BreakEvent = { ...GPT4O, id: "x-2027-01-14-caps", models: ["Example-Model-X"], migrationRules: [] };
    const r = scan([{ path: "a.py", content: 'a = "Example-Model-X"\nb = "example-model-x"\nc = "EXAMPLE-MODEL-X"\n' }], {
      today: TODAY,
      events: [ev],
    });
    expect(r.findings.map((f) => f.line)).toEqual([1, 2]);
  });
});

describe("findings", () => {
  test("message, days left, severity and confidence", () => {
    const r = one("app/a.py", 'client.chat.completions.create(model="gpt-4o-mini", messages=m)\n');
    const f = r.findings[0]!;
    expect(f).toMatchObject({
      ruleId: "model-id",
      eventId: "openai-2027-01-14-gpt-4o-mini",
      file: "app/a.py",
      line: 1,
      column: 'client.chat.completions.create(model="'.length + 1,
      match: "gpt-4o-mini",
      model: "gpt-4o-mini",
      date: "2027-01-14",
      daysLeft: 23,
      severity: "breaks",
      context: "code",
      replacement: "gpt-6-luna",
      confidence: "official",
      fixable: true,
    });
    expect(f.message).toBe("gpt-4o-mini stops working on 14 Jan 2027 (23 days). Replace with gpt-6-luna.");
    expect(f.message).not.toMatch(/[\u2013\u2014]/);
  });

  test("past events say the model already stopped, with negative days", () => {
    const r = one("app/a.py", 'import openai\nm = "example-old-model"\n');
    const f = r.findings[0]!;
    expect(f.daysLeft).toBe(-569);
    expect(f.message).toBe(
      "example-old-model already stopped working on 1 Jun 2025 (569 days ago). Reported date, check vendor. Replace with example-new-model.",
    );
    expect(f.confidence).toBe("tracker");
  });

  test("today and one day left", () => {
    expect(one("a.py", 'import openai\nm = "gpt-4o"\n', { today: "2027-01-14" }).findings[0]!.message).toBe(
      "gpt-4o stops working today, 14 Jan 2027. Replace with gpt-6-luna.",
    );
    expect(one("a.py", 'm = "gpt-4o"\n', { today: "2027-01-13" }).findings[0]!.message).toContain("(1 day)");
  });

  test("price changes are severity changes", () => {
    const f = one("a.py", 'import openai\nm = "example-priced-model"\n').findings[0]!;
    expect(f.severity).toBe("changes");
    expect(f.message).toBe("example-priced-model changes price on 1 Feb 2027 (41 days). Reported date, check vendor.");
  });

  test("withinDays filters future events only", () => {
    const content = 'a = "gpt-4o"\nb = "tts-1"\nc = "example-old-model"\nd = "example-priced-model"\n';
    const all = one("a.py", content);
    expect(all.findings.map((f) => f.model)).toEqual(["gpt-4o", "tts-1", "example-old-model", "example-priced-model"]);
    const soon = one("a.py", content, { withinDays: 20 });
    expect(soon.findings.map((f) => f.model)).toEqual(["tts-1", "example-old-model"]);
    const zero = one("a.py", content, { withinDays: 0 });
    expect(zero.findings.map((f) => f.model)).toEqual(["example-old-model"]);
  });

  test("earliest and byEvent", () => {
    const r = one("a.py", 'import openai\na = "gpt-4o"\nb = "tts-1"\nc = "gpt-4o"\nd = "example-priced-model"\n');
    expect(r.earliest).toEqual({ date: "2027-01-06", daysLeft: 15, eventId: "openai-2027-01-06-tts-1", confidence: "official" });
    expect(r.byEvent).toEqual({
      "openai-2027-01-14-gpt-4o": 2,
      "openai-2027-01-06-tts-1": 1,
      "example-2027-02-01-example-priced-model": 1,
    });
    const past = one("a.py", 'import openai\na = "gpt-4o"\nb = "example-old-model"\n');
    expect(past.earliest?.eventId).toBe("example-2025-06-01-example-old-model");
    expect(one("a.py", "x = 1\n").earliest).toBeUndefined();
  });

  test("columns count UTF-16 units after unicode text", () => {
    const line = 'msg = "héllo 👋 wörld"; model = "gpt-4o"';
    const f = one("a.py", line + "\n").findings[0]!;
    expect(f.column).toBe(line.indexOf("gpt-4o") + 1);
    // 34 in UTF-16 units (the emoji is two), 33 in code points
    expect(f.column).toBe(34);
  });

  test("CRLF files report the same lines and columns", () => {
    const lf = 'import openai\n\nMODEL = "gpt-4o"\nx = 1\n';
    const a = one("a.py", lf).findings[0]!;
    const b = one("a.py", lf.replace(/\n/g, "\r\n")).findings[0]!;
    expect([b.line, b.column]).toEqual([a.line, a.column]);
    expect([a.line, a.column]).toEqual([3, 10]);
  });

  test("one finding per mention, findings sorted by file and line", () => {
    const r = scan(
      [
        { path: "b.py", content: 'x = "gpt-4o"\n' },
        { path: "a.py", content: 'y = "gpt-4.1"\nz = "gpt-4o"\n' },
      ],
      opts,
    );
    expect(r.findings.map((f) => `${f.file}:${f.line}`)).toEqual(["a.py:1", "a.py:2", "b.py:1"]);
  });
});

describe("fine-tunes", () => {
  test("full and short fine-tune IDs", () => {
    const r = one("a.py", 'a = "ft:gpt-4o-2024-08-06:acme:support-bot:A1b2C3"\nb = "ft:gpt-4o-mini:acme::x"\n');
    expect(r.findings.map((f) => [f.ruleId, f.match, f.model, f.fineTune, f.fixable])).toEqual([
      ["fine-tune-id", "ft:gpt-4o-2024-08-06:acme:support-bot:A1b2C3", "gpt-4o-2024-08-06", true, false],
      ["fine-tune-id", "ft:gpt-4o-mini:acme::x", "gpt-4o-mini", true, false],
    ]);
    expect(r.findings[0]!.column).toBe(6);
    expect(r.findings[0]!.message).toBe(
      "This fine-tune of gpt-4o-2024-08-06 stops working on 14 Jan 2027 (23 days). Save its answers before then.",
    );
  });
});

describe("Azure", () => {
  const azureFile = (model: string) =>
    `from openai import AzureOpenAI\nclient = AzureOpenAI(azure_endpoint="https://x.openai.azure.com", api_version="2024-10-21")\nr = client.chat.completions.create(model="${model}", messages=m)\n`;

  test("an Azure event wins in an Azure file", () => {
    const r = scan([{ path: "a.py", content: azureFile("gpt-4.1") }], { today: TODAY, events: [...fixtureEvents, AZURE_GPT41] });
    expect(r.findings.map((f) => [f.ruleId, f.eventId, f.date])).toEqual([["model-id", "azure-openai-2027-03-01-gpt-4.1", "2027-03-01"]]);
    expect(r.findings[0]!.fixable).toBe(false);
  });

  test("the OpenAI event wins outside Azure files", () => {
    const r = scan([{ path: "a.py", content: 'm = "gpt-4.1"\n' }], { today: TODAY, events: [...fixtureEvents, AZURE_GPT41] });
    expect(r.findings.map((f) => f.eventId)).toEqual(["openai-2027-01-14-gpt-4.1"]);
  });

  test("without an Azure event, OpenAI's date is shown, with the Azure note in the same finding", () => {
    const r = scan([{ path: "a.py", content: azureFile("gpt-4o") }], opts);
    expect(r.findings.map((f) => [f.ruleId, f.severity, f.eventId])).toEqual([["model-id", "breaks", "openai-2027-01-14-gpt-4o"]]);
    expect(r.findings[0]!.message).toBe(
      "gpt-4o stops working on 14 Jan 2027 (23 days). Replace with gpt-6-luna. This file uses Azure OpenAI. Azure has its own retirement dates for gpt-4o, so check the Azure page too.",
    );
  });

  test("AZURE_OPENAI env names mark .env files as Azure", () => {
    const r = scan([{ path: ".env", content: "AZURE_OPENAI_DEPLOYMENT=gpt-4o\n" }], opts);
    expect(r.findings.map((f) => f.ruleId)).toEqual(["model-id"]);
    expect(r.findings[0]!.message).toContain("Azure has its own retirement dates");
    expect(r.findings[0]!.fixable).toBe(false);
  });

  test("LiteLLM azure/ prefix counts as Azure", () => {
    const r = scan([{ path: "a.py", content: 'completion(model="azure/gpt-4o", messages=m)\n' }], opts);
    expect(r.findings.map((f) => f.ruleId)).toEqual(["model-id"]);
    expect(r.findings[0]!.message).toContain("Azure has its own retirement dates");
  });
});

describe("parameter risks", () => {
  test("every risky parameter in a chat call", () => {
    const content = `client.chat.completions.create(
    model="gpt-4o",
    temperature=0.2,
    top_p=0.9,
    logprobs=True,
    top_logprobs=3,
    tools=tools,
    prompt_cache_retention="24h",
    messages=m,
)
`;
    const r = one("a.py", content);
    const risks = r.findings.filter((f) => f.severity === "changes");
    expect(risks.map((f) => [f.ruleId, f.line, f.fixable])).toEqual([
      ["param-temperature", 3, true],
      ["param-top_p", 4, true],
      ["param-logprobs", 5, true],
      ["param-top_logprobs", 6, true],
      ["chat-tools-needs-effort-none", 7, true],
      ["param-prompt_cache_retention", 8, true],
    ]);
    for (const f of risks) {
      expect(f.docsUrl).toBe("https://developers.openai.com/api/docs/guides/latest-model/gpt-6-astra#migration-quickstart");
      expect(f.message).not.toMatch(/[\u2013\u2014]/);
    }
    expect(risks[0]!.message).toBe('temperature is rejected by gpt-6-luna when reasoning effort is not "none". Breakdate sets reasoning effort to "none" here.');
  });

  test("tools are not a risk in the Responses API", () => {
    const r = one("a.py", 'client.responses.create(model="gpt-4o", input="x", tools=[{"type": "web_search"}])\n');
    expect(r.findings.map((f) => f.ruleId)).toEqual(["model-id"]);
  });

  test("include logprobs in Responses is a risk", () => {
    const r = one("a.py", 'client.responses.create(model="gpt-4o", input="x", include=["message.output_text.logprobs"])\n');
    expect(r.findings.map((f) => f.ruleId)).toEqual(["model-id", "param-logprobs"]);
  });

  test("no risks are reported for calls we cannot locate", () => {
    const r = one("a.py", 'MODEL = "gpt-4o"\ntemperature = 0.2\n');
    expect(r.findings.map((f) => f.ruleId)).toEqual(["model-id"]);
    expect(r.findings[0]!.fixable).toBe(false);
  });

  test("risks only for the luna rule set", () => {
    const r = one("a.py", 'client.audio.speech.create(model="tts-1", temperature=1, input="x")\n');
    expect(r.findings.map((f) => f.ruleId)).toEqual(["model-id"]);
  });
});

describe("endpoints", () => {
  test("literal path and SDK chain", () => {
    const r = one(
      "a.ts",
      'await fetch("https://api.openai.com/v1/audio/translations", opts);\nawait client.audio.translations.create({ file, model: "whisper-1" });\n// client.audio.translations.create in a comment\n',
    );
    expect(r.findings.map((f) => [f.ruleId, f.line, f.match])).toEqual([
      ["endpoint", 1, "/v1/audio/translations"],
      ["endpoint", 2, "audio.translations"],
    ]);
    expect(r.findings[0]!.message).toBe("/v1/audio/translations stops working on 26 Feb 2027 (66 days).");
  });
});

describe("notebooks", () => {
  test("lines and columns point into the .ipynb file", () => {
    const nb = JSON.stringify(
      {
        cells: [
          { cell_type: "markdown", metadata: {}, source: ["We use gpt-4o here.\n"] },
          { cell_type: "code", metadata: {}, outputs: [{ output_type: "stream", text: ["gpt-4o said hi\n"] }], source: ["# gpt-4.1 was slow\n", 'MODEL = "gpt-4o"\n'] },
        ],
        metadata: {},
        nbformat: 4,
        nbformat_minor: 5,
      },
      null,
      1,
    );
    const r = one("n.ipynb", nb);
    expect(r.findings).toHaveLength(1);
    const f = r.findings[0]!;
    const rawLine = nb.split("\n")[f.line - 1]!;
    expect(rawLine.slice(f.column - 1, f.column - 1 + 6)).toBe("gpt-4o");
    expect(f.context).toBe("notebook");
  });

  test("broken notebook JSON is still reported, never edited", () => {
    const r = one("n.ipynb", '{"cells": [ "MODEL = \\"gpt-4o\\"" ');
    expect(r.findings).toHaveLength(1);
    expect(r.findings[0]!.fixable).toBe(false);
  });
});

describe("events option", () => {
  test("an empty event list finds nothing", () => {
    expect(scan([{ path: "a.py", content: 'm = "gpt-4o"\n' }], { today: TODAY, events: [] }).findings).toEqual([]);
  });
  test("official beats tracker for the same model and provider", () => {
    const tracker: BreakEvent = { ...GPT4O, id: "tracker-gpt-4o", confidence: "tracker", date: "2027-01-01" };
    const r = scan([{ path: "a.py", content: 'm = "gpt-4o"\n' }], { today: TODAY, events: [tracker, GPT4O] });
    expect(r.findings.map((f) => f.eventId)).toEqual(["openai-2027-01-14-gpt-4o"]);
  });
});
