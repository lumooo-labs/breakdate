// Regression tests for issues found by the precision/recall and fix-safety reviews of 22 Dec 2026.
// Each block reproduces one reported issue with the reviewer's input.
import { events as realEvents } from "@breakdate/data";
import { describe, expect, test } from "vitest";
import { type BreakEvent, type VirtualFile, applyEdits, planFixes, scan } from "../src/index.js";
import { lex } from "../src/lex.js";
import { TODAY, fixtureEvents } from "./fixtures/events.js";

type Opts = { events?: BreakEvent[]; swapModelOnly?: boolean; replacementOverride?: string; includeDocs?: boolean };

function run(files: VirtualFile[], o: Opts = {}) {
  const events = o.events ?? fixtureEvents;
  const result = scan(files, { today: TODAY, events, includeDocs: o.includeDocs });
  const plan = planFixes(files, result, { today: TODAY, events, swapModelOnly: o.swapModelOnly, replacementOverride: o.replacementOverride });
  const after = applyEdits(files, plan.edits);
  const again = scan(after, { today: TODAY, events, includeDocs: o.includeDocs });
  const plan2 = planFixes(after, again, { today: TODAY, events, swapModelOnly: o.swapModelOnly, replacementOverride: o.replacementOverride });
  return { result, plan, after, again, plan2, text: (i = 0) => after[i]!.content };
}
const one = (path: string, content: string, o: Opts = {}) => run([{ path, content }], o);
const models = (r: { findings: { ruleId: string; model?: string }[] }) =>
  r.findings.filter((f) => f.ruleId === "model-id" || f.ruleId === "fine-tune-id").map((f) => f.model);

describe("azure-only-events-leak-into-non-azure-code (real dataset)", () => {
  test("models only Azure retires are not reported in plain OpenAI, Anthropic or Together code", () => {
    const cases = [
      'r = client.chat.completions.create(model="gpt-6-luna", reasoning_effort="none", messages=m)\n',
      'e = client.embeddings.create(model="text-embedding-3-small", input="x")\n',
      'import anthropic\nc = anthropic.Anthropic()\nc.messages.create(model="claude-opus-4-6", max_tokens=10, messages=m)\n',
      'from together import Together\nr = Together().chat.completions.create(model="meta-llama/Llama-3.3-70B-Instruct", messages=m)\n',
    ];
    for (const content of cases) {
      const r = scan([{ path: "app/a.py", content }], { today: TODAY });
      expect(r.findings, content).toEqual([]);
      expect(r.earliest).toBeUndefined();
    }
  });

  test("fix output is not itself reported as breaking", () => {
    const files = [{ path: "app/a.py", content: 'r = client.chat.completions.create(model="gpt-4o-mini", temperature=0.2, messages=m)\n' }];
    const result = scan(files, { today: TODAY });
    const plan = planFixes(files, result, { today: TODAY });
    const after = applyEdits(files, plan.edits);
    expect(after[0]!.content).toBe('r = client.chat.completions.create(model="gpt-6-luna", reasoning_effort="none", temperature=0.2, messages=m)\n');
    const again = scan(after, { today: TODAY });
    expect(again.findings.filter((f) => f.severity === "breaks")).toEqual([]);
    expect(again.earliest).toBeUndefined();
  });

  test("Azure code still gets Azure's date for gpt-6-luna", () => {
    const content = 'from openai import AzureOpenAI\nc = AzureOpenAI()\nc.chat.completions.create(model="gpt-6-luna", messages=m)\n';
    const r = scan([{ path: "app/a.py", content }], { today: TODAY });
    const luna = realEvents.find((e) => e.provider === "azure-openai" && e.models?.includes("gpt-6-luna"));
    if (luna) expect(r.findings.map((f) => f.eventId)).toEqual([luna.id]);
  });
});

describe("F1-insert-inside-block-comment", () => {
  test("a block comment that starts after the comma and ends on a later line", () => {
    const content = 'await client.chat.completions.create({\n  model: "gpt-4o", /* cheaper model,\n     keep in sync with docs */ temperature: 0.2,\n  messages,\n});\n';
    const { text, result } = one("a.ts", content);
    expect(text()).toBe(
      'await client.chat.completions.create({\n  model: "gpt-6-luna", reasoning_effort: "none", /* cheaper model,\n     keep in sync with docs */ temperature: 0.2,\n  messages,\n});\n',
    );
    expect(result.findings.find((f) => f.ruleId === "param-temperature")!.fixable).toBe(true);
  });

  test("no comma: the comment after the last entry runs onto the next line", () => {
    const content = 'await client.responses.create({\n  input: "x",\n  model: "gpt-4.1" /* default\n  model */\n});\n';
    expect(one("a.ts", content).text()).toBe(
      'await client.responses.create({\n  input: "x",\n  model: "gpt-6-luna", reasoning: { effort: "none" } /* default\n  model */\n});\n',
    );
  });

  test("a doc comment before tools", () => {
    const content = 'await client.chat.completions.create({\n  model: "gpt-4o", /**\n   * tools below\n   */ tools,\n  messages,\n});\n';
    const out = one("a.js", content).text();
    expect(out).toContain('model: "gpt-6-luna", reasoning_effort: "none", /**');
    const L = lex(out, "js");
    expect(L.inComment(out.indexOf("reasoning_effort"))).toBe(false);
  });
});

describe("F2-swap-only-produces-rejected-requests", () => {
  test(".env model used by a call with temperature in another file: not changed by default", () => {
    const files = [
      { path: ".env", content: "OPENAI_MODEL=gpt-4o-mini\n" },
      { path: "app.py", content: 'r = client.chat.completions.create(model=os.environ["OPENAI_MODEL"], temperature=0.7, messages=m)\n' },
    ];
    const { plan, after } = run(files);
    expect(after).toEqual(files);
    expect(plan.manual.map((m) => m.ruleId)).toEqual(["manual-migration"]);
  });

  test("a raw request dict gets reasoning effort in the dict", () => {
    const py = one("a.py", 'params = {"model": "gpt-4o", "messages": m}\nclient.chat.completions.create(**params, tools=TOOLS)\n').text();
    expect(py).toBe('params = {"model": "gpt-6-luna", "reasoning_effort": "none", "messages": m}\nclient.chat.completions.create(**params, tools=TOOLS)\n');
    // Never sent in sight (no request path, not passed to an HTTP or SDK call): not treated as a request (audit I5).
    const unsent = one("a.py", 'body = {"model": "gpt-4o", "messages": m}\nbody["temperature"] = 0.2\n');
    expect(unsent.text()).toBe('body = {"model": "gpt-4o", "messages": m}\nbody["temperature"] = 0.2\n');
    expect(unsent.plan.manual.map((m) => m.ruleId)).toEqual(["manual-migration"]);
    const mutated = one("a.py", 'body = {"model": "gpt-4o", "messages": m}\nbody["temperature"] = 0.2\nrequests.post(URL, json=body)\n').text();
    expect(mutated).toBe('body = {"model": "gpt-6-luna", "reasoning_effort": "none", "messages": m}\nbody["temperature"] = 0.2\nrequests.post(URL, json=body)\n');
    const ts = one("a.ts", 'const params = { model: "gpt-4o", messages };\nawait client.chat.completions.create({ ...params, temperature: 0.5 });\n').text();
    expect(ts).toBe('const params = { model: "gpt-6-luna", reasoning_effort: "none", messages };\nawait client.chat.completions.create({ ...params, temperature: 0.5 });\n');
  });

  test.each([
    ["a.py", 'kwargs = dict(model="gpt-4o", messages=m)\nkwargs["temperature"] = 0.3\n'],
    ["a.py", 'from llama_index.llms.openai import OpenAI\nllm = OpenAI(model="gpt-4o")\n'],
    ["config.yaml", "llm:\n  model: gpt-4o\nsampling:\n  temperature: 0.2\n"],
    ["config.yaml", "base: &b\n  model: gpt-4o\nprod:\n  <<: *b\n  temperature: 0.1\n"],
    ["llm.py", 'def complete(prompt, model="gpt-4o", **kw):\n    return client.chat.completions.create(model=model, messages=[prompt], **kw)\n'],
  ])("%s is not changed by default: %s", (path, content) => {
    const { text, result, plan } = one(path, content);
    expect(text()).toBe(content);
    expect(result.findings.filter((f) => f.ruleId === "model-id").every((f) => !f.fixable)).toBe(true);
    expect(plan.manual.length).toBeGreaterThan(0);
  });
});

describe("F3-composed-model-ids", () => {
  test.each([
    'client.chat.completions.create(model="gpt-4o" + ("-mini" if cheap else ""), messages=m)\n',
    'BASE = "gpt-4o"\nMODEL = BASE + "-mini"\nclient.chat.completions.create(model=MODEL, messages=m)\n',
    'client.chat.completions.create(model=f"gpt-4o{suffix}", messages=m)\n',
    'client.chat.completions.create(model="gpt-4o" "-mini", messages=m)\n',
    'client.chat.completions.create(model="gpt-4o%s" % suffix, messages=m)\n',
    'client.chat.completions.create(model="gpt-4o{}".format(suffix), messages=m)\n',
  ])("Python: %s is not edited", (content) => {
    const { text, result } = one("a.py", content);
    expect(text()).toBe(content);
    expect(result.findings.filter((f) => f.ruleId === "model-id").every((f) => !f.fixable)).toBe(true);
  });

  test.each([
    'await client.chat.completions.create({ model: "gpt-4o" + suffix, messages });\n',
    "await client.chat.completions.create({ model: `gpt-4o${suffix}`, messages });\n",
  ])("TS: %s is not edited", (content) => {
    expect(one("a.ts", content).text()).toBe(content);
  });

  test("a ternary of whole literals and a TS as const are still fixed", () => {
    expect(one("a.ts", 'await client.chat.completions.create({ model: "gpt-4o" as const, messages });\n').text()).toBe(
      'await client.chat.completions.create({ model: "gpt-6-luna" as const, reasoning_effort: "none", messages });\n',
    );
  });
});

describe("F4-fine-tune-base-edited", () => {
  test("a base constant used in an ft: f-string is not changed", () => {
    const content =
      'BASE_MODEL = "gpt-4o-mini-2024-07-18"\nFT_MODEL = f"ft:{BASE_MODEL}:acme::abc123"\nr = client.chat.completions.create(model=FT_MODEL, messages=m)\n';
    const { text, plan } = one("a.py", content);
    expect(text()).toBe(content);
    expect(plan.manual.map((m) => m.ruleId)).toContain("fine-tune-id");
  });

  test("fine-tuning jobs are not edited (Python and JS)", () => {
    const py = 'job = client.fine_tuning.jobs.create(training_file="file-abc", model="gpt-4o-mini-2024-07-18")\n';
    const a = one("a.py", py);
    expect(a.text()).toBe(py);
    expect(a.plan.manual[0]!.message).toContain("15 Dec 2026");
    const js = 'await client.fineTuning.jobs.create({ training_file: "file-abc", model: "gpt-4o-mini-2024-07-18" });\n';
    expect(one("a.js", js).text()).toBe(js);
  });
});

describe("F5-batch-jsonl-mixed-models", () => {
  test("every request in a batch file is changed together, with reasoning effort", () => {
    const content =
      '{"custom_id":"1","method":"POST","url":"/v1/chat/completions","body":{"model":"gpt-4o","messages":[],"temperature":0}}\n' +
      '{"custom_id":"2","method":"POST","url":"/v1/chat/completions","body":{"model":"gpt-4o","messages":[]}}\n';
    const { text, plan2 } = one("batch.jsonl", content);
    expect(text()).toBe(
      '{"custom_id":"1","method":"POST","url":"/v1/chat/completions","body":{"model":"gpt-6-luna","reasoning_effort":"none","messages":[],"temperature":0}}\n' +
        '{"custom_id":"2","method":"POST","url":"/v1/chat/completions","body":{"model":"gpt-6-luna","reasoning_effort":"none","messages":[]}}\n',
    );
    expect(plan2.edits).toEqual([]);
  });

  test("if one request cannot be changed, none are, and one step covers the file", () => {
    const content =
      '{"custom_id":"1","method":"POST","url":"/v1/chat/completions","body":{"model":"gpt-4o","messages":[],"reasoning_effort":"high","temperature":0}}\n' +
      '{"custom_id":"2","method":"POST","url":"/v1/chat/completions","body":{"model":"gpt-4o","messages":[]}}\n';
    const { text, plan, result } = one("batch.jsonl", content);
    expect(text()).toBe(content);
    expect(plan.manual).toHaveLength(1);
    expect(plan.manual[0]!.message).toContain("one model for every request");
    expect(result.findings.some((f) => f.fixable)).toBe(false);
  });
});

describe("F6-tiktoken-keyerror and tiktoken-constant-auto-fixed", () => {
  test("a constant that also picks a tokenizer is not changed", () => {
    const content = 'import tiktoken\nMODEL = "gpt-4o"\nenc = tiktoken.encoding_for_model(MODEL)\nclient.chat.completions.create(model=MODEL, messages=m)\n';
    const { text, plan } = one("tokens.py", content, { swapModelOnly: true });
    expect(text()).toBe(content);
    expect(plan.manual.map((m) => m.ruleId)).toEqual(["tokenizer"]);
    expect(plan.manual[0]!.message).toContain("tiktoken.get_encoding");
  });

  test("a function default that feeds a tokenizer is not changed", () => {
    const content = 'def count(s, model="gpt-4o-mini"):\n    return len(tiktoken.encoding_for_model(model).encode(s))\n';
    expect(one("t.py", content, { swapModelOnly: true }).text()).toBe(content);
  });

  test("a direct tokenizer lookup is info, not a break", () => {
    const { result, plan } = one("t.py", 'import tiktoken\nenc = tiktoken.encoding_for_model("gpt-4o")\n');
    expect(result.findings.map((f) => [f.severity, f.fixable])).toEqual([["info", false]]);
    expect(result.earliest).toBeUndefined();
    expect(plan.manual).toEqual([]);
  });
});

describe("F7-sdk-version-crash", () => {
  const app = { path: "app/chat.py", content: 'r = client.chat.completions.create(model="gpt-4o", messages=m)\n' };
  const stepsFor = (manifest?: VirtualFile) => {
    const files = manifest ? [app, manifest] : [app];
    return run(files).plan.manual.filter((m) => m.ruleId === "sdk-version");
  };

  test("a pin below 1.58.0 gets an upgrade step", () => {
    const s = stepsFor({ path: "requirements.txt", content: "openai==1.55.0\nrequests\n" });
    expect(s).toHaveLength(1);
    expect(s[0]).toMatchObject({ file: "requirements.txt", line: 1 });
    expect(s[0]!.message).toContain("1.58.0");
  });

  test("a new enough pin needs no step, an unknown version gets a check step", () => {
    expect(stepsFor({ path: "poetry.lock", content: '[[package]]\nname = "openai"\nversion = "1.60.0"\n' })).toEqual([]);
    const unknown = stepsFor();
    expect(unknown).toHaveLength(1);
    expect(unknown[0]!.message).toContain("1.58.0");
  });

  test("prompt_cache_options needs openai 2.45.0", () => {
    const files = [
      { path: "app/c.py", content: 'client.responses.create(model="gpt-4.1", input="x", prompt_cache_retention="24h")\n' },
      { path: "uv.lock", content: '[[package]]\nname = "openai"\nversion = "2.40.0"\n' },
    ];
    const s = run(files).plan.manual.filter((m) => m.ruleId === "sdk-version");
    expect(s).toHaveLength(1);
    expect(s[0]!.message).toContain("2.45.0");
  });

  test("TypeScript: reasoning effort none needs openai 6.9.0", () => {
    const ts = { path: "src/a.ts", content: 'await client.responses.create({ model: "gpt-4.1", input });\n' };
    const old = run([ts, { path: "package.json", content: '{"dependencies": {"openai": "^4.52.0"}}' }]).plan.manual.filter((m) => m.ruleId === "sdk-version");
    expect(old[0]!.message).toContain("below 6.9.0");
    const ok = run([ts, { path: "package-lock.json", content: '{"packages": {"node_modules/openai": {"version": "6.10.0"}}}' }]).plan.manual;
    expect(ok.filter((m) => m.ruleId === "sdk-version")).toEqual([]);
  });

  test("raw HTTP bodies need no SDK step", () => {
    const files = [{ path: "a.py", content: 'requests.post(URL, json={"model": "gpt-4o", "messages": m})\n' }];
    expect(run(files).plan.manual.filter((m) => m.ruleId === "sdk-version")).toEqual([]);
  });
});

describe("mixed-file-azure-switch-hides-earlier-openai-date", () => {
  const AZ: BreakEvent = {
    ...fixtureEvents[0]!,
    id: "azure-openai-2027-04-14-gpt-4o",
    provider: "azure-openai",
    date: "2027-04-14",
    migrationRules: [],
    confidence: "official",
  };
  const events = [...fixtureEvents, AZ];

  test("a plain OpenAI client in a file that also has AzureOpenAI gets OpenAI's date", () => {
    const content =
      'from openai import OpenAI, AzureOpenAI\noai = OpenAI()\naz = AzureOpenAI(azure_endpoint=EP, api_version="2024-10-21")\nr1 = oai.chat.completions.create(model="gpt-4o", messages=m)\n';
    const r = scan([{ path: "app/mixed.py", content }], { today: TODAY, events });
    expect(r.findings.map((f) => [f.ruleId, f.eventId, f.date])).toEqual([["model-id", "openai-2027-01-14-gpt-4o", "2027-01-14"]]);
  });

  test("the Azure client in the same file gets Azure's date", () => {
    const content = 'from openai import OpenAI, AzureOpenAI\noai = OpenAI()\naz = AzureOpenAI()\nr2 = az.chat.completions.create(model="gpt-4o", messages=m)\n';
    const r = scan([{ path: "app/mixed.py", content }], { today: TODAY, events });
    expect(r.findings.map((f) => f.eventId)).toEqual(["azure-openai-2027-04-14-gpt-4o"]);
  });

  test("unclear lines show the earlier date, with a note naming both in the same finding", () => {
    const content = "OPENAI_API_KEY=set-me\nMODEL=gpt-4o-mini\nAZURE_OPENAI_ENDPOINT=https://example.openai.azure.com\n";
    const r = scan([{ path: ".env.example", content }], {
      today: TODAY,
      events: [...events, { ...AZ, id: "azure-openai-2027-04-14-gpt-4o-mini", models: ["gpt-4o-mini"] }],
    });
    expect(r.findings.map((f) => [f.ruleId, f.date, f.fixable])).toEqual([["model-id", "2027-01-14", false]]);
    expect(r.findings[0]!.message).toContain("14 Jan 2027 and Azure on 14 Apr 2027");
  });

  test("a key that names OpenAI, or an Azure variable left empty, is not an Azure line", () => {
    const r = scan([{ path: ".env.example", content: "# Use OpenAI\nOPENAI_MODEL=gpt-4o-mini\n# Or Azure\nAZURE_OPENAI_ENDPOINT=\n" }], {
      today: TODAY,
      events: [...events, { ...AZ, id: "azure-openai-2027-04-14-gpt-4o-mini", models: ["gpt-4o-mini"] }],
    });
    expect(r.findings.map((f) => [f.eventId, f.date])).toEqual([["openai-2027-01-14-gpt-4o-mini", "2027-01-14"]]);
    expect(r.findings[0]!.message).not.toMatch(/Azure/);
  });
});

describe("hyphen-led-token-run-misses-shell-defaults", () => {
  test.each([
    ["docker-compose.yml", "services:\n  bot:\n    environment:\n      OPENAI_MODEL: ${OPENAI_MODEL:-gpt-4o-mini}\n", 4],
    [".env", "OPENAI_MODEL=${OPENAI_MODEL:-gpt-4o}\n", 1],
    ["scripts/run.sh", 'MODEL="${MODEL:-gpt-4o-mini}"  # default\n', 1],
    ["docker-compose.yml", "services:\n  bot:\n    environment:\n      - MODEL=${MODEL-gpt-4o}\n", 4],
  ])("%s", (path, content, line) => {
    const r = scan([{ path, content }], { today: TODAY, events: fixtureEvents });
    expect(r.findings.filter((f) => f.ruleId === "model-id").map((f) => f.line)).toEqual([line]);
  });
});

describe("jsx-closing-tag-lexed-as-regex", () => {
  test.each([
    ["src/Picker.tsx", 'export const Picker = () => <select><option value="gpt-4o">A</option><option value="gpt-4o-mini">B</option></select>;\n', ["gpt-4o", "gpt-4o-mini"]],
    ["src/P.tsx", 'export const P = () => <div><b>Model</b><Select defaultValue="gpt-4o" /></div>;\n', ["gpt-4o"]],
    ["src/Picker.jsx", 'const x = <p>Pick</p>; const DEFAULT_MODEL = "gpt-4.1"; const y = 1 / 2;\n', ["gpt-4.1"]],
  ])("%s", (path, content, want) => {
    expect(models(scan([{ path, content }], { today: TODAY, events: fixtureEvents }))).toEqual(want);
  });
});

describe("go-java-sdk-constants-not-detected", () => {
  test.each([
    ["cmd/chat.go", "req := openai.ChatCompletionRequest{\n\tModel: openai.GPT4oMini,\n}\n", "gpt-4o-mini"],
    ["cmd/chat.go", "params := openai.ChatCompletionNewParams{\n\tModel: openai.ChatModelGPT4o,\n}\n", "gpt-4o"],
    ["src/App.java", "var p = ChatCompletionCreateParams.builder().model(ChatModel.GPT_4O).build();\n", "gpt-4o"],
  ])("%s", (path, content, model) => {
    const { result, text } = one(path, content);
    expect(result.findings.map((f) => [f.ruleId, f.model, f.line, f.fixable])).toEqual([["model-id", model, 2 - (path.endsWith(".java") ? 1 : 0), false]]);
    expect(text()).toBe(content);
  });

  test("commented constants and unrelated names are ignored", () => {
    expect(scan([{ path: "a.go", content: "// openai.GPT4o was slow\nx := mypkg.GPT4oCount\n" }], { today: TODAY, events: fixtureEvents }).findings).toEqual([]);
  });
});

describe("endpoint-recall-gaps", () => {
  const eps = (path: string, content: string) =>
    scan([{ path, content }], { today: TODAY, events: fixtureEvents }).findings.filter((f) => f.ruleId === "endpoint").map((f) => f.line);

  test("paths joined to a base URL, Go SDK chains and trailing slashes are found", () => {
    expect(eps("app/tr.py", 'BASE = "https://api.openai.com/v1"\nr = requests.post(f"{BASE}/audio/translations", files=f, headers=h)\n')).toEqual([2]);
    expect(eps("src/tr.ts", "fetch(`${OPENAI_BASE}/audio/translations`, opts);\n")).toEqual([1]);
    expect(eps("tr.go", "resp, err := client.Audio.Translations.New(ctx, params)\n")).toEqual([1]);
    expect(eps("a.py", 'x = "/v1/audio/translations/"\n')).toEqual([1]);
  });

  test("comments in YAML and prose in strings are not reported", () => {
    expect(eps("config/a.yaml", "# path: /v1/audio/translations\n")).toEqual([]);
    expect(eps("app/a.py", 'HELP = "We call client.audio.translations.create for this"\n')).toEqual([]);
  });
});

describe("wrong-platform-date-for-multi-platform-ids", () => {
  const src = { url: "https://example.com/x", title: "test", checkedOn: TODAY };
  const ev = (id: string, provider: string, date: string, models: string[], confidence: "official" | "tracker" = "official"): BreakEvent => ({
    id,
    kind: "model-retirement",
    provider,
    title: id,
    date,
    models,
    confidence,
    sources: [src],
    summary: "Test fixture.",
  });
  const events = [
    ev("google-vertex-2026-10-20-gemini-2.5-flash", "google-vertex", "2026-10-20", ["gemini-2.5-flash"]),
    ev("google-2026-12-01-gemini-2.5-flash", "google", "2026-12-01", ["gemini-2.5-flash"]),
    ev("google-vertex-2027-02-28-claude-haiku-4-5", "google-vertex", "2027-02-28", ["claude-haiku-4-5"], "tracker"),
  ];
  const opts = { today: "2026-10-01", events };

  test("Gemini API code gets the Gemini API date", () => {
    const r = scan([{ path: "a.py", content: 'import google.generativeai as genai\nm = genai.GenerativeModel(model_name="gemini-2.5-flash")\n' }], opts);
    expect(r.findings.map((f) => f.date)).toEqual(["2026-12-01"]);
  });

  test("Vertex code gets the Vertex date", () => {
    const r = scan([{ path: "a.py", content: 'import vertexai\nfrom vertexai.generative_models import GenerativeModel\nm = GenerativeModel("gemini-2.5-flash")\n' }], opts);
    expect(r.findings.map((f) => f.date)).toEqual(["2026-10-20"]);
  });

  test("Anthropic API code does not get a Vertex-only date", () => {
    const r = scan([{ path: "src/ai.ts", content: 'import { createAnthropic } from "@ai-sdk/anthropic";\nconst m = { name: "claude-haiku-4-5" };\n' }], opts);
    expect(r.findings).toEqual([]);
  });

  test("when the platform is unclear the maker's date applies and the message names the earlier platform date", () => {
    // Third audit (R3-03): a platform's date needs a sign of that platform. The earlier Vertex date stays visible.
    const r = scan([{ path: "config.yaml", content: "model: gemini-2.5-flash\n" }], opts);
    expect(r.findings.map((f) => [f.date, f.severity])).toEqual([["2026-12-01", "breaks"]]);
    expect(r.findings[0]!.message).toMatch(/^gemini-2\.5-flash stops working on 1 Dec 2026/);
    expect(r.findings[0]!.message).toMatch(/On Vertex AI, gemini-2\.5-flash stops earlier, on 20 Oct 2026\./);
  });

  test("a model only a platform lists, with no sign of that platform, is a note", () => {
    const r = scan([{ path: "config.yaml", content: "model: claude-haiku-4-5\n" }], opts);
    expect(r.findings.map((f) => f.severity)).toEqual(["info"]);
    expect(r.findings[0]!.message).toMatch(/^On Vertex AI, claude-haiku-4-5 stops working on 28 Feb 2027/);
    expect(r.earliest).toBeUndefined();
  });
});

describe("azure-iac-gets-openai-date", () => {
  const AZ: BreakEvent = { ...fixtureEvents[0]!, id: "azure-openai-2027-04-14-gpt-4o", provider: "azure-openai", date: "2027-04-14", migrationRules: [] };
  const AZM: BreakEvent = { ...AZ, id: "azure-openai-2027-04-14-gpt-4o-mini", models: ["gpt-4o-mini"] };
  const events = [...fixtureEvents, AZ, AZM];
  const ids = (path: string, content: string) => scan([{ path, content }], { today: TODAY, events }).findings.filter((f) => f.ruleId === "model-id");

  test.each([
    ["infra/main.tf", 'resource "azurerm_cognitive_deployment" "chat" {\n  model {\n    format  = "OpenAI"\n    name    = "gpt-4o"\n    version = "2024-08-06"\n  }\n}\n'],
    ["infra/main.bicep", "resource dep 'Microsoft.CognitiveServices/accounts/deployments@2024-10-01' = {\n  properties: {\n    model: {\n      name: 'gpt-4o-mini'\n    }\n  }\n}\n"],
    [".env", "OPENAI_API_TYPE=azure\nDEPLOYMENT_NAME=gpt-4o\n"],
    ["a.py", 'completion(model="azure_ai/gpt-4o", messages=m)\n'],
  ])("%s gets Azure's date and no edit", (path, content) => {
    const f = ids(path, content);
    expect(f.map((x) => x.date)).toEqual(["2027-04-14"]);
    expect(f[0]!.fixable).toBe(false);
  });
});

describe("S1-clash-non-idempotent", () => {
  test("two literals with different quotes in one call are fixed in one run", () => {
    const content = 'x = 1\ny = 2\nz = 3\nw = 4\nv = 5\nr = client.chat.completions.create(model="gpt-4o" if x else \'gpt-4.1\', messages=m)\n';
    const { text, plan, plan2 } = one("a.py", content);
    expect(text()).toBe('x = 1\ny = 2\nz = 3\nw = 4\nv = 5\nr = client.chat.completions.create(model="gpt-6-luna" if x else \'gpt-6-luna\', reasoning_effort="none", messages=m)\n');
    expect(plan.manual.filter((m) => m.message.includes("two fixes"))).toEqual([]);
    expect(plan2.edits).toEqual([]);
  });

  test("TS ternary with mixed quotes", () => {
    const content = "\n\n\nawait client.chat.completions.create({ model: x ? \"gpt-4o\" : 'gpt-4o-mini', messages });\n";
    const { text, plan2 } = one("a.ts", content);
    expect(text()).toBe("\n\n\nawait client.chat.completions.create({ model: x ? \"gpt-6-luna\" : 'gpt-6-luna', reasoning_effort: \"none\", messages });\n");
    expect(plan2.edits).toEqual([]);
  });
});

describe("S2-prompt-cache-handling", () => {
  test("a raw body with effort none: prompt_cache_retention is replaced, with no false rejection claim", () => {
    const content = 'requests.post(URL, json={"model": "gpt-4.1", "messages": m, "reasoning_effort": "none", "prompt_cache_retention": "24h"})\n';
    const { text, plan } = one("a.py", content);
    expect(text()).toBe('requests.post(URL, json={"model": "gpt-6-luna", "messages": m, "reasoning_effort": "none", "prompt_cache_options": {"ttl": "30m"}})\n');
    expect(plan.manual.some((m) => /rejects prompt_cache_retention/.test(m.message))).toBe(false);
  });

  test("replacing in_memory retention asks to review caching and data controls", () => {
    const content = 'client.responses.create(model="gpt-4.1", input="x", reasoning={"effort": "none"}, prompt_cache_retention="in_memory")\n';
    const { plan } = one("a.py", content);
    const review = plan.manual.find((m) => m.ruleId === "prompt-cache-review");
    expect(review?.message).toContain("cache-write billing");
    expect(review?.message).toContain("data controls");
    expect(review?.docsUrl).toBe("https://developers.openai.com/api/docs/guides/prompt-caching");
  });

  test("camelCase promptCacheRetention is not claimed as replaced", () => {
    const { result, text } = one("a.ts", 'await client.responses.create({ model: "gpt-4.1", input: "x", promptCacheRetention: "24h" });\n');
    const risk = result.findings.find((f) => f.ruleId === "param-prompt_cache_retention")!;
    expect(risk.fixable).toBe(false);
    expect(risk.message).not.toContain("Breakdate replaces it");
    expect(text()).toContain('promptCacheRetention: "24h"');
  });

  test("prompt_cache_retention inside extra_body is reported", () => {
    const { plan } = one("a.py", 'client.responses.create(model="gpt-4.1", input="x", extra_body={"prompt_cache_retention": "24h"})\n');
    expect(plan.manual.some((m) => m.message.includes("inside extra_body"))).toBe(true);
  });
});

describe("S3-edits-non-setting-data", () => {
  test.each([
    ["pricing.py", 'PRICES = [{"model": "gpt-4o", "input_per_1m": 2.50, "output_per_1m": 10.00}]\n'],
    ["results/run1.json", '{"model": "gpt-4o", "accuracy": 0.91, "date": "2025-06-01"}\n'],
    ["tests/fixtures/chat_response.json", '{"id": "x", "object": "chat.completion", "model": "gpt-4o-2024-08-06"}\n'],
    ["tests/test_app.py", 'create.assert_called_with(model="gpt-4o", messages=[])\n'],
    ["config.yaml", "prompt: |\n  model: gpt-4o\n  be nice\n"],
    ["evals.py", 'client.evals.create(name="x", testing_criteria=[{"type": "score_model", "name": "g", "model": "gpt-4o", "input": []}])\n'],
    ["meta.py", 'client.chat.completions.create(model=MODEL, messages=m, metadata={"model": "gpt-4o-mini"})\n'],
  ])("%s is never edited, even with swapModelOnly", (path, content) => {
    expect(one(path, content, { swapModelOnly: true }).text()).toBe(content);
  });

  test("an eval grader gets the grader-agreement step", () => {
    const { plan } = one("evals.py", 'client.evals.create(name="x", testing_criteria=[{"type": "score_model", "name": "g", "model": "gpt-4o", "input": []}])\n');
    expect(plan.manual.map((m) => m.ruleId)).toEqual(["eval-grader"]);
    expect(plan.manual[0]!.message).toContain("agrees with human labels");
  });
});

describe("S4-unsupported-endpoints", () => {
  test.each([
    ['asst = client.beta.assistants.create(name="x", instructions="y", model="gpt-4o")\n', "Assistants API"],
    ['client.embeddings.create(model="gpt-4o", input="x")\n', "Embeddings"],
  ])("%s", (content, word) => {
    const { text, plan } = one("a.py", content, { swapModelOnly: true });
    expect(text()).toBe(content);
    expect(plan.manual.map((m) => m.ruleId)).toEqual(["unsupported-endpoint"]);
    expect(plan.manual[0]!.message).toContain(word);
  });
});

describe("S5-override-unvalidated", () => {
  test("a target without effort none, or needing Responses for tools, is blocked", () => {
    const content = 'client.chat.completions.create(model="gpt-4o", messages=m, reasoning_effort="none", temperature=0.2, tools=t)\n';
    const { text, plan } = one("a.py", content, { replacementOverride: "gpt-6-astra" });
    expect(text()).toBe(content);
    expect(plan.manual[0]!.message).toContain('does not support "none"');
    const tools = 'client.chat.completions.create(model="gpt-4o", messages=m, tools=t)\n';
    const b = one("a.py", tools, { replacementOverride: "gpt-6.1-terra" });
    expect(b.text()).toBe(tools);
    expect(b.plan.manual[0]!.message).toContain("needs the Responses API");
  });

  test("an unknown model ID is never written into code", () => {
    const content = 'client.chat.completions.create(model="gpt-4o", messages=m)\n';
    const { text, plan } = one("a.py", content, { replacementOverride: "not-a-model" });
    expect(text()).toBe(content);
    expect(plan.manual[0]!.message).toContain("not a replacement Breakdate knows");
  });
});

describe("S6-set-effort-step-incomplete", () => {
  test("the step lists every parameter, the tools rule, and uses the file's syntax", () => {
    const { plan } = one("a.ts", 'export const MODEL = "gpt-4o";\n', { swapModelOnly: true });
    const s = plan.manual.find((m) => m.ruleId === "set-effort-none")!;
    expect(s.message).toContain('reasoning_effort: "none"');
    expect(s.message).toContain("top_logprobs");
    expect(s.message).toContain("Responses API");
    // R3-13: an AI SDK call sets effort in providerOptions.openai, never with reasoning_effort.
    const sdk = one("a.ts", 'import { openai } from "@ai-sdk/openai";\nawait generateText({ model: openai("gpt-4o"), prompt });\n', { swapModelOnly: true });
    const a = sdk.plan.manual.find((m) => m.ruleId === "set-effort-none")!;
    expect(a.message).toContain('providerOptions: { openai: { reasoningEffort: "none" } }');
    expect(a.message).not.toContain("reasoning_effort");
    expect(a.message).toContain("Responses API");
    const env = one(".env", "OPENAI_MODEL=gpt-4o\n", { swapModelOnly: true }).plan.manual.find((m) => m.ruleId === "set-effort-none")!;
    expect(env.message).not.toContain('="none"');
  });
});

describe("minor issues", () => {
  test("long-lines-skipped-everywhere: long lines are reported (not fixed) outside minified files", () => {
    const py = scan([{ path: "app/a.py", content: `r = client.chat.completions.create(model="gpt-4o", messages=[{"role": "system", "content": "${"x".repeat(2100)}"}])\n` }], {
      today: TODAY,
      events: fixtureEvents,
    });
    expect(py.findings.map((f) => [f.ruleId, f.fixable])).toEqual([["model-id", false]]);
    const json = scan([{ path: "config/agent.json", content: `{"model":"gpt-4o-mini","system":"${"y".repeat(2100)}"}` }], { today: TODAY, events: fixtureEvents });
    expect(json.findings).toHaveLength(1);
  });

  test("env-folder-ignored-anywhere: env is skipped at the root or as a virtualenv only", () => {
    const m = 'export const MODEL = "gpt-4o";\n';
    const r = scan(
      [
        { path: "src/env/models.ts", content: m },
        { path: "config/env/production.yaml", content: "llm:\n  model: gpt-4o-mini\n" },
        { path: "env/lib/a.py", content: 'M = "gpt-4o"\n' },
        { path: "app/env/bin/x.py", content: 'M = "gpt-4o"\n' },
        { path: "app/env/lib/python3.12/site/x.py", content: 'M = "gpt-4o"\n' },
      ],
      { today: TODAY, events: fixtureEvents },
    );
    expect(r.findings.map((f) => f.file)).toEqual(["config/env/production.yaml", "src/env/models.ts"]);
    expect(r.filesSkipped).toBe(3);
  });

  test.each([
    ["Dockerfile", "ENV OPENAI_MODEL=gpt-4o\n# ENV OPENAI_MODEL=gpt-4.1\n", [1]],
    [".envrc", "export OPENAI_MODEL=gpt-4o\n# export OPENAI_MODEL=gpt-4.1\n", [1]],
    ["application.properties", "# spring.ai.openai.chat.options.model=gpt-4o\n", []],
    ["db/seed.sql", "-- default gpt-4o\n", []],
    ["public/index.html", "<!-- gpt-4o -->\n", []],
    ["src/Picker.vue", "<template><!-- gpt-4o --><div/></template>\n", []],
    ["src/chat.php", "<?php\n# 'model' => 'gpt-4o',\n", []],
    ["lib/a.rb", "=begin\nmodel: gpt-4o\n=end\n", []],
    ["src/main.rs", "fn pick<'a>(m: &'a str) -> &'a str { m } // gpt-4o\n", []],
  ])("comments-not-recognised-in-several-file-types: %s", (path, content, lines) => {
    expect(scan([{ path, content }], { today: TODAY, events: fixtureEvents }).findings.map((f) => f.line)).toEqual(lines);
  });

  test("escape-sequence-before-id", () => {
    expect(models(scan([{ path: "app/a.py", content: 's = "model:\\tgpt-4o\\n"\n' }], { today: TODAY, events: fixtureEvents }))).toEqual(["gpt-4o"]);
    expect(models(scan([{ path: "app/a.py", content: 'print("Model:\\ngpt-4o")\n' }], { today: TODAY, events: fixtureEvents }))).toEqual(["gpt-4o"]);
  });

  test("jupyter-magics-missed", () => {
    const nb = JSON.stringify({
      cells: [{ cell_type: "code", metadata: {}, outputs: [], source: ["%env OPENAI_MODEL=gpt-4o\n", "!python chat.py --model gpt-4o-mini\n", "# !echo gpt-4.1\n"] }],
      metadata: {},
      nbformat: 4,
      nbformat_minor: 5,
    });
    const r = scan([{ path: "n.ipynb", content: nb }], { today: TODAY, events: fixtureEvents });
    expect(r.findings.map((f) => [f.model, f.fixable])).toEqual([
      ["gpt-4o", false],
      ["gpt-4o-mini", false],
    ]);
  });

  test("notebook-bom-breaks-parse", () => {
    const nb =
      "\uFEFF" +
      JSON.stringify(
        {
          cells: [
            { cell_type: "markdown", metadata: {}, source: ["We tried gpt-4o first."] },
            { cell_type: "code", metadata: {}, outputs: [], source: ['MODEL = "gpt-4.1"'] },
          ],
          metadata: {},
          nbformat: 4,
          nbformat_minor: 5,
        },
        null,
        1,
      );
    const r = scan([{ path: "n.ipynb", content: nb }], { today: TODAY, events: fixtureEvents });
    expect(r.findings.map((f) => f.model)).toEqual(["gpt-4.1"]);
  });

  test("docs-url-and-prefix-checks-reported-as-breaks", () => {
    const url = one("a.py", 'HELP_URL = "https://platform.openai.com/docs/models/gpt-4o"\n', { swapModelOnly: true });
    expect(url.result.findings.map((f) => [f.severity, f.fixable])).toEqual([["info", false]]);
    expect(url.text()).toBe('HELP_URL = "https://platform.openai.com/docs/models/gpt-4o"\n');
    const pre = scan([{ path: "a.py", content: 'if model.startswith("gpt-4o"):\n    pass\nif "gpt-4.1" in name:\n    pass\n' }], { today: TODAY, events: fixtureEvents });
    expect(pre.findings.map((f) => f.severity)).toEqual(["info", "info"]);
    expect(pre.earliest).toBeUndefined();
  });

  test("trailing-period-in-prose", () => {
    expect(scan([{ path: "README.md", content: "This bot uses gpt-4o.\n" }], { today: TODAY, events: fixtureEvents, includeDocs: true }).findings).toHaveLength(1);
    expect(models(scan([{ path: "app/p.py", content: 'E = "use gpt-4o."\nF = "gpt-4o..."\nG = "gpt-4o.v2"\n' }], { today: TODAY, events: fixtureEvents }))).toEqual([
      "gpt-4o",
      "gpt-4o",
    ]);
  });

  test("cr-only-line-numbers", () => {
    const f = scan([{ path: "app/a.py", content: 'a = 1\rMODEL = "gpt-4o"\r' }], { today: TODAY, events: fixtureEvents }).findings[0]!;
    expect([f.line, f.column]).toEqual([2, 10]);
    const { text } = one("app/c.py", 'a = 1\rr = client.chat.completions.create(\r    model="gpt-4o",\r    messages=m,\r)\r');
    expect(text()).toBe('a = 1\rr = client.chat.completions.create(\r    model="gpt-6-luna",\r    reasoning_effort="none",\r    messages=m,\r)\r');
  });

  test("python-string-edge-cases", () => {
    expect(models(scan([{ path: "app/a.py", content: 'label = f"{"gpt-4o"}"\n' }], { today: TODAY, events: fixtureEvents }))).toEqual(["gpt-4o"]);
    const content = 'MODEL = ("gpt-4o"\n         "-mini")\nclient.chat.completions.create(model=MODEL, messages=m)\n';
    expect(one("app/a.py", content, { swapModelOnly: true }).text()).toBe(content);
  });
});

describe("M issues", () => {
  test("M1: user-facing link is the HTML page", () => {
    const { result } = one("a.py", 'client.chat.completions.create(model="gpt-4o", temperature=0.2, messages=m)\n');
    expect(result.findings.find((f) => f.ruleId === "param-temperature")!.docsUrl).toBe(
      "https://developers.openai.com/api/docs/guides/latest-model/gpt-6-astra#migration-quickstart",
    );
  });

  test("M2: env names are not called parameters of a call", () => {
    const { plan } = one(".env", "OPENAI_MODEL=gpt-4o\nSENSOR_TEMPERATURE=20\n");
    expect(plan.manual[0]!.message).toContain("this file sets SENSOR_TEMPERATURE");
    expect(plan.manual[0]!.message).not.toContain("this call");
  });

  test("M3: a fine-tune ID built at run time gets a placeholder in the rescue command", () => {
    const { plan } = one("a.ts", "const FT = `ft:gpt-4o-mini-2024-07-18:${org}::${id}`;\n");
    expect(plan.manual[0]!.message).toContain("--model <your fine-tune ID>");
  });

  test("M4: reasoning without an effort is not called a variable", () => {
    const { plan, text } = one("a.ts", 'await client.responses.create({ model: "gpt-4.1", input: "x", reasoning: { summary: "auto" } });\n');
    expect(plan.manual.some((m) => m.message.includes("from a variable"))).toBe(false);
    expect(plan.manual[0]!.message).toContain("without an effort value");
    expect(text()).toContain('"gpt-4.1"');
  });

  test("M5: a literal spread that sets reasoning_effort counts, and JS inserts go after spreads", () => {
    const py = 'client.chat.completions.create(model="gpt-4o", messages=m, **{"reasoning_effort": "low"})\n';
    expect(one("a.py", py).text()).toBe('client.chat.completions.create(model="gpt-6-luna", messages=m, **{"reasoning_effort": "low"})\n');
    const ts = one("a.ts", 'await client.chat.completions.create({ model: "gpt-4o", ...opts, messages });\n').text();
    expect(ts).toBe('await client.chat.completions.create({ model: "gpt-6-luna", ...opts, reasoning_effort: "none", messages });\n');
  });

  test("M6: a client pointed at another host is not edited", () => {
    const content = 'client = OpenAI(base_url="https://openrouter.ai/api/v1", api_key=k)\nclient.chat.completions.create(model="gpt-4o", messages=m)\n';
    const { text, plan } = one("a.py", content);
    expect(text()).toBe(content);
    expect(plan.manual[0]!.message).toContain("openrouter.ai");
  });

  test("M7: max_tokens and n get a check step", () => {
    const { plan } = one("a.py", 'client.chat.completions.create(model="gpt-4o", messages=m, max_tokens=50, n=1)\n');
    expect(plan.manual.find((m) => m.ruleId === "check-params")?.message).toContain("max_tokens and n");
  });

  test("M8: a ternary between a non-reasoning and a reasoning model is manual", () => {
    const events = [...fixtureEvents, { ...fixtureEvents[0]!, id: "openai-2027-04-01-gpt-5.4-nano", models: ["gpt-5.4-nano"], date: "2027-04-01" }];
    const content = 'client.chat.completions.create(model="gpt-4o" if x else "gpt-5.4-nano", messages=m)\n';
    const { text, plan } = one("a.py", content, { events });
    expect(text()).toBe(content);
    expect(plan.manual.some((m) => m.message.includes("different reasoning effort"))).toBe(true);
  });

  test("M9: the Azure step links Microsoft's page and does not promise gpt-6-luna on Azure", () => {
    const { plan } = one("a.py", 'from openai import AzureOpenAI\nc = AzureOpenAI()\nc.chat.completions.create(model="gpt-4o", messages=m)\n');
    const s = plan.manual.find((m) => m.ruleId === "azure-deployment")!;
    expect(s.docsUrl).toBe("https://learn.microsoft.com/en-us/azure/foundry/openai/concepts/model-retirements");
    expect(s.message).not.toContain("Deploy gpt-6-luna");
  });

  test("M10: the check-use step mentions reasoning effort", () => {
    const { plan } = one("a.py", 'import openai\nx = choose("gpt-4o")\n');
    expect(plan.manual[0]!.message).toContain('reasoning effort to "none"');
  });

  test("messages stay plain: no em or en dashes", () => {
    const r = one("a.py", 'client.chat.completions.create(model="gpt-4o", messages=m, max_tokens=5, prompt_cache_retention="24h")\n');
    for (const m of [...r.plan.manual.map((x) => x.message), ...r.result.findings.map((f) => f.message)]) expect(m).not.toMatch(/[\u2013\u2014]/);
  });
});
