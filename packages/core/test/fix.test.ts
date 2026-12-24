import { describe, expect, test } from "vitest";
import { type VirtualFile, applyEdits, planFixes, scan, unifiedDiff } from "../src/index.js";
import { events as realEvents } from "@breakdate/data";
import { GPT54_NANO, TODAY, fixtureEvents } from "./fixtures/events.js";

const DOCS = "https://developers.openai.com/api/docs/guides/latest-model/gpt-6-astra#migration-quickstart";

function fix(files: VirtualFile[], o: { replacementOverride?: string; withinDays?: number; swapModelOnly?: boolean } = {}) {
  const result = scan(files, { today: TODAY, events: fixtureEvents, withinDays: o.withinDays });
  const plan = planFixes(files, result, {
    today: TODAY,
    events: fixtureEvents,
    replacementOverride: o.replacementOverride,
    swapModelOnly: o.swapModelOnly,
  });
  const after = applyEdits(files, plan.edits);
  return { result, plan, after, text: (i = 0) => after[i]!.content };
}

describe("manual steps", () => {
  test("models without the luna rule get the official replacement and the event's docs link", () => {
    const { plan } = fix([{ path: "a.py", content: 'client.audio.speech.create(model="tts-1", voice="alloy", input="x")\n' }]);
    expect(plan.edits).toEqual([]);
    expect(plan.manual).toEqual([
      {
        file: "a.py",
        line: 1,
        ruleId: "model-id",
        message:
          "tts-1 stops working on 6 Jan 2027. Move to gpt-realtime-2.1-mini. gpt-realtime-2.1-mini does not run on /v1/audio/speech. It needs the Realtime API. This is not a simple rename, so Breakdate does not change it. Follow the vendor's migration notes.",
        docsUrl: "https://developers.openai.com/api/docs/deprecations",
      },
    ]);
  });

  test("whisper-1 names both replacements and says which one runs on /v1/audio/transcriptions (real dataset)", () => {
    const files = [{ path: "a.py", content: 'client.audio.transcriptions.create(model="whisper-1", file=f)\n' }];
    const result = scan(files, { today: TODAY, events: realEvents });
    const plan = planFixes(files, result, { today: TODAY, events: realEvents });
    expect(plan.edits).toEqual([]);
    expect(plan.manual.filter((m) => m.ruleId === "model-id").map((m) => m.message)).toEqual([
      "whisper-1 stops working on 26 Feb 2027. Move to gpt-transcribe or gpt-live-transcribe. Only gpt-transcribe runs on /v1/audio/transcriptions. gpt-live-transcribe needs a realtime transcription session. This is not a simple rename, so Breakdate does not change it. Follow the vendor's migration notes.",
    ]);
  });

  test("Realtime models moving to a Realtime model get no Realtime API note (real dataset)", () => {
    const files = [{ path: "a.py", content: 'import openai\nsession = {"model": "gpt-realtime-mini", "voice": "alloy"}\n' }];
    const result = scan(files, { today: TODAY, events: realEvents });
    const plan = planFixes(files, result, { today: TODAY, events: realEvents });
    const msgs = plan.manual.filter((m) => m.ruleId === "model-id").map((m) => m.message);
    expect(msgs).toEqual([expect.stringContaining("Move to gpt-realtime-2.1-mini.")]);
    expect(msgs[0]).not.toContain("Realtime API");
  });

  test("fine-tunes are never edited and point to breakdate rescue", () => {
    const id = "ft:gpt-4o-mini-2024-07-18:acme::9xYz12Ab";
    const { plan } = fix([{ path: "a.py", content: `MODEL = "${id}"\n` }]);
    expect(plan.edits).toEqual([]);
    expect(plan.manual.map((m) => m.message)).toEqual([
      `Save this fine-tune's answers before 14 Jan 2027: npx breakdate rescue --model ${id} --prompts prompts.jsonl --out saved.jsonl. gpt-6-luna cannot be fine-tuned.`,
    ]);
    expect(plan.manual[0]!.ruleId).toBe("fine-tune-id");
  });

  test("framework calls: a manual step by default, an ID swap plus a reasoning effort step with swapModelOnly", () => {
    const files = [{ path: "a.py", content: 'llm = ChatOpenAI(model="gpt-4o")\n' }];
    const byDefault = fix(files);
    expect(byDefault.text()).toBe('llm = ChatOpenAI(model="gpt-4o")\n');
    expect(byDefault.result.findings[0]!.fixable).toBe(false);
    expect(byDefault.plan.manual.map((m) => m.ruleId)).toEqual(["manual-migration"]);
    expect(byDefault.plan.manual[0]!.message).toContain("cannot set reasoning effort");
    const { plan, text } = fix(files, { swapModelOnly: true });
    expect(text()).toBe('llm = ChatOpenAI(model="gpt-6-luna")\n');
    expect(plan.manual).toHaveLength(1);
    expect(plan.manual[0]).toMatchObject({ ruleId: "set-effort-none", docsUrl: DOCS, line: 1 });
    expect(plan.manual[0]!.message).toContain('reasoning_effort="none"');
  });

  test("existing non-none effort with temperature explains both options", () => {
    const content = 'client.chat.completions.create(model="gpt-4o", reasoning_effort="high", temperature=0.5, messages=m)\n';
    const { plan, text } = fix([{ path: "a.py", content }]);
    expect(text()).toBe(content);
    expect(plan.manual.map((m) => m.message)).toEqual([
      'Not changed: this call sets reasoning effort "high" and temperature. gpt-6-luna rejects temperature unless effort is "none". Either set effort to "none" and keep temperature, or remove temperature and keep your effort. Then change the model to gpt-6-luna.',
    ]);
  });

  test("unsupported effort values are left alone", () => {
    const content = 'client.chat.completions.create(model="gpt-4o", reasoning_effort="minimal", messages=m)\n';
    const { plan, text } = fix([{ path: "a.py", content }]);
    expect(text()).toBe(content);
    expect(plan.manual[0]!.message).toContain('does not accept reasoning effort "minimal"');
    expect(plan.manual[0]!.message).toContain('"low"');
  });

  test("effort set from a variable: swap, and ask to check the value", () => {
    const { plan, text } = fix([{ path: "a.py", content: 'client.chat.completions.create(model="gpt-4o", reasoning_effort=EFFORT, messages=m)\n' }]);
    expect(text()).toBe('client.chat.completions.create(model="gpt-6-luna", reasoning_effort=EFFORT, messages=m)\n');
    expect(plan.manual.map((m) => m.ruleId)).toEqual(["check-effort-value"]);
  });

  test("Azure: no edit, deployment step and the Azure note in the finding", () => {
    const content = 'from openai import AzureOpenAI\nclient = AzureOpenAI()\nclient.chat.completions.create(model="gpt-4o", messages=m)\n';
    const { plan, text, result } = fix([{ path: "a.py", content }]);
    expect(text()).toBe(content);
    expect(plan.manual.map((m) => m.ruleId)).toEqual(["azure-deployment"]);
    expect(result.findings.map((f) => f.ruleId)).toEqual(["model-id"]);
    expect(result.findings[0]!.message).toContain("Azure has its own retirement dates for gpt-4o");
  });

  test("exported constant asks to check other files", () => {
    const content = 'import OpenAI from "openai";\nexport const MODEL = "gpt-4o";\nconst c = new OpenAI();\nc.responses.create({ model: MODEL, input: "x" });\n';
    const { plan } = fix([{ path: "a.ts", content }]);
    expect(plan.manual.map((m) => m.ruleId)).toEqual(["exported-variable", "sdk-version"]);
  });

  test("docs files are never edited and produce no steps", () => {
    const files = [{ path: "README.md", content: 'client.chat.completions.create(model="gpt-4o")\n' }];
    const result = scan(files, { today: TODAY, events: fixtureEvents, includeDocs: true });
    expect(result.findings).toHaveLength(1);
    expect(planFixes(files, result, { today: TODAY, events: fixtureEvents })).toEqual({ edits: [], manual: [] });
  });
});

describe("Vercel AI SDK", () => {
  test("tools in generateText block the swap", () => {
    const content = 'import { openai } from "@ai-sdk/openai";\nimport { generateText } from "ai";\nawait generateText({ model: openai("gpt-4o"), tools: { weather }, prompt });\n';
    const { plan, text, result } = fix([{ path: "a.ts", content }]);
    expect(text()).toBe(content);
    expect(result.findings.map((f) => [f.ruleId, f.fixable])).toEqual([
      ["model-id", false],
      ["chat-tools-needs-effort-none", false],
    ]);
    expect(plan.manual.map((m) => m.ruleId)).toEqual(["manual-migration"]);
  });

  test("openai.responses(...) with tools can be swapped with swapModelOnly", () => {
    const content = 'await generateText({ model: openai.responses("gpt-4o"), tools: { weather }, prompt });\n';
    expect(fix([{ path: "a.ts", content }]).text()).toBe(content);
    expect(fix([{ path: "a.ts", content }], { swapModelOnly: true }).text()).toBe(
      'await generateText({ model: openai.responses("gpt-6-luna"), tools: { weather }, prompt });\n',
    );
  });
});

describe("replacementOverride", () => {
  const content = 'client.chat.completions.create(model="gpt-4o", temperature=0.2, prompt_cache_retention="24h", messages=m)\n';

  test("another model: swap only, no reasoning effort, and a step to check its parameters", () => {
    const { plan, text } = fix([{ path: "a.py", content }], { replacementOverride: "gpt-6.1-terra" });
    expect(text()).toBe('client.chat.completions.create(model="gpt-6.1-terra", temperature=0.2, prompt_cache_retention="24h", messages=m)\n');
    expect(plan.manual).toHaveLength(1);
    expect(plan.manual[0]!.ruleId).toBe("check-override");
    expect(plan.manual[0]!.message).toContain("gpt-6.1-terra");
  });

  test("override gpt-6-luna behaves like the default", () => {
    const a = fix([{ path: "a.py", content }], { replacementOverride: "gpt-6-luna" }).text();
    const b = fix([{ path: "a.py", content }]).text();
    expect(a).toBe(b);
    expect(b).toBe('client.chat.completions.create(model="gpt-6-luna", reasoning_effort="none", temperature=0.2, prompt_cache_options={"ttl": "30m"}, messages=m)\n');
  });

  test("override does not touch events without the luna rule", () => {
    const { plan } = fix([{ path: "a.py", content: 'm = "tts-1"\n' }], { replacementOverride: "gpt-6.1-terra" });
    expect(plan.edits).toEqual([]);
  });
});

describe("planFixes follows the scan result", () => {
  test("findings filtered out by withinDays are not fixed", () => {
    const files = [{ path: "a.py", content: 'client.chat.completions.create(model="gpt-4o", messages=m)\n' }];
    const { plan, result } = fix(files, { withinDays: 10 });
    expect(result.findings).toEqual([]);
    expect(plan).toEqual({ edits: [], manual: [] });
  });

  test("a multi-file project fixes once and is idempotent", () => {
    const files: VirtualFile[] = [
      { path: "app/chat.py", content: 'from openai import OpenAI\nc = OpenAI()\nc.chat.completions.create(model="gpt-4o", messages=m, top_p=0.5)\n' },
      { path: "src/a.ts", content: 'const r = await openai.responses.create({ model: "gpt-4.1-mini", input });\n' },
      { path: ".env", content: "OPENAI_MODEL=gpt-4o-mini\n" },
      { path: "config/app.yaml", content: "llm:\n  model: gpt-4.1\n" },
      { path: "app/ft.py", content: 'FT = "ft:gpt-4o-2024-08-06:org::x"\n' },
      { path: "app/speech.py", content: 'client.audio.speech.create(model="tts-1", input="x", voice="alloy")\n' },
    ];
    // By default the .env and YAML values stay: no call is in sight to set reasoning effort on.
    const byDefault = fix(files);
    expect(byDefault.after.find((f) => f.path === ".env")!.content).toBe("OPENAI_MODEL=gpt-4o-mini\n");
    expect(byDefault.after.find((f) => f.path === "app/chat.py")!.content).toContain('model="gpt-6-luna", reasoning_effort="none"');
    const first = fix(files, { swapModelOnly: true });
    expect(first.plan.edits.length).toBeGreaterThan(0);
    const again = scan(first.after, { today: TODAY, events: fixtureEvents });
    expect(again.findings.filter((f) => f.fixable)).toEqual([]);
    expect(again.findings.map((f) => f.ruleId).sort()).toEqual(["fine-tune-id", "model-id"]);
    const second = planFixes(first.after, again, { today: TODAY, events: fixtureEvents, swapModelOnly: true });
    expect(second.edits).toEqual([]);
    expect(applyEdits(first.after, second.edits)).toEqual(first.after);
    const diff = unifiedDiff(files, first.after);
    expect(diff).toContain("--- a/app/chat.py\n+++ b/app/chat.py\n");
    expect(diff).toContain('+c.chat.completions.create(model="gpt-6-luna", reasoning_effort="none", messages=m, top_p=0.5)');
    expect(diff).toContain("+OPENAI_MODEL=gpt-6-luna");
    expect(diff).not.toContain("app/ft.py");
    expect(diff).not.toContain("app/speech.py");
  });
});

describe("reasoning models moving to gpt-6-luna keep their effort", () => {
  const events = [...fixtureEvents, GPT54_NANO];
  const run = (content: string) => {
    const files = [{ path: "a.py", content }];
    const result = scan(files, { today: TODAY, events });
    const plan = planFixes(files, result, { today: TODAY, events });
    return { result, plan, text: applyEdits(files, plan.edits)[0]!.content };
  };

  test("no effort set: swap the model, do not add none, ask to set the same effort", () => {
    const { plan, text } = run('client.responses.create(model="gpt-5.4-nano", input="x")\n');
    expect(text).toBe('client.responses.create(model="gpt-6-luna", input="x")\n');
    expect(plan.manual.map((m) => m.ruleId)).toEqual(["check-effort-value"]);
    expect(plan.manual[0]!.message).toContain("gpt-5.4-nano is a reasoning model");
  });

  test("effort already set: keep it", () => {
    const { text, plan } = run('client.responses.create(model="gpt-5.4-nano", reasoning={"effort": "high"}, input="x")\n');
    expect(text).toBe('client.responses.create(model="gpt-6-luna", reasoning={"effort": "high"}, input="x")\n');
    expect(plan.manual).toEqual([]);
  });

  test("temperature with no effort: manual", () => {
    const content = 'client.chat.completions.create(model="gpt-5.4-nano", temperature=0.2, messages=m)\n';
    const { text, result, plan } = run(content);
    expect(text).toBe(content);
    expect(result.findings.map((f) => [f.ruleId, f.fixable])).toEqual([
      ["model-id", false],
      ["param-temperature", false],
    ]);
    expect(plan.manual[0]!.ruleId).toBe("manual-migration");
  });
});
