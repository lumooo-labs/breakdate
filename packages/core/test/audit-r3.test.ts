// Reproductions from the fifth audit (famous public AI repos, third build pass, polish). Each block starts from the
// auditor's snippet, written as a failing test before the fix. Real dataset, today 22 Dec 2026, unless a block says
// it uses its own events.
import type { BreakEvent } from "@breakdate/data";
import { describe, expect, test } from "vitest";
import { type Finding, type VirtualFile, applyEdits, planFixes } from "../src/index.js";
import { scanCountingChecks as scan } from "./unproven.js";

const TODAY = "2026-12-22";
const run = (files: Array<[string, string]>, events?: BreakEvent[]) => {
  const vf: VirtualFile[] = files.map(([path, content]) => ({ path, content }));
  const result = scan(vf, events ? { today: TODAY, events } : { today: TODAY });
  return { vf, result, plan: planFixes(vf, result, events ? { today: TODAY, events } : { today: TODAY }) };
};
const models = (fs: Finding[]) => fs.filter((f) => f.ruleId === "model-id" || f.ruleId === "fine-tune-id");
const breaking = (fs: Finding[]) => fs.filter((f) => f.severity === "breaks");
const sev = (fs: Finding[]) => models(fs).map((f) => [f.line, f.match, f.severity]);

describe("py3-svg-as-code: SVG charts are images, not code", () => {
  const svg = '<svg xmlns="http://www.w3.org/2000/svg">\n  <!-- gpt-4o -->\n  <text x="1" y="20">gpt-4o-mini</text>\n  <g id="legend-gpt-4.1"><title>gpt-4.1</title></g>\n</svg>\n';

  test("auditor snippet: the XML comment is dropped and every other mention is info", () => {
    const { result, plan } = run([["assets/chart.svg", svg]]);
    // one finding per model and event on a line: the attribute and the title on line 4 count once
    expect(sev(result.findings)).toEqual([
      [3, "gpt-4o-mini", "info"],
      [4, "gpt-4.1", "info"],
    ]);
    expect(result.earliest).toBeUndefined();
    expect(plan.manual).toEqual([]);
    expect(models(result.findings)[0]!.message).toMatch(/image/);
  });

  test("the same lines in an HTML page keep their own rules", () => {
    const { result } = run([["page.html", svg]]);
    expect(models(result.findings).filter((f) => f.line === 2)).toEqual([]);
    expect(models(result.findings).find((f) => f.line === 3)!.severity).toBe("info");
  });
});

describe("py3-finetune-skips-info-rules: fine-tune IDs go through the same context rules as model IDs", () => {
  const ft = "ft:gpt-4o-mini-2024-07-18:acme:support:9xYz12Ab";

  test("auditor snippet: a tuple of known names, a name check and help text are all info", () => {
    const content = `KNOWN = ('gpt-6-luna', 'gpt-4o-mini', '${ft}')\ndef is_ft(m): return m == '${ft}'\nHELP = "Pass a fine-tune like ${ft} as the model."\n`;
    const { result, plan } = run([["pkg/names.py", content]]);
    expect(sev(result.findings)).toEqual([
      [1, "gpt-4o-mini", "info"],
      [1, ft, "info"],
      [2, ft, "info"],
      [3, ft, "info"],
    ]);
    expect(result.earliest).toBeUndefined();
    expect(plan.manual).toEqual([]);
    const msgs = models(result.findings).filter((f) => f.fineTune).map((f) => f.message);
    expect(msgs.every((m) => m.includes("fine-tune"))).toBe(true);
    expect(msgs.some((m) => /Add gpt-6-luna/.test(m))).toBe(false);
  });

  test("still a break: a fine-tune ID that a call uses keeps its rescue step", () => {
    const { result, plan } = run([["app.py", `client.chat.completions.create(model="${ft}", messages=[])\n`]]);
    expect(sev(result.findings)).toEqual([[1, ft, "breaks"]]);
    expect(plan.manual.map((m) => m.ruleId)).toEqual(["fine-tune-id"]);
    expect(plan.edits).toEqual([]);
  });
});

describe("py3-docstring-live: comments and docstrings are not live-test signals", () => {
  const body = "\tkept = ('gpt-6-luna', 'ft:gpt-4o-mini-2024-07-18:acme:support:9xYz12Ab')\n\tassert [model_id(k) for k in kept] == list(kept)\n";

  test("auditor snippet: a key read named in a docstring does not make the test live", () => {
    const content = `def test_real_ids_are_kept():\n\t"""Red team: ChatOpenAI(os.environ['OPENAI_API_KEY']) put the key where the model goes."""\n${body}`;
    const { result, plan } = run([["tests/test_names.py", content]]);
    expect(breaking(result.findings)).toEqual([]);
    expect(plan.manual).toEqual([]);
  });

  test("a key read in a comment does not either, in Python or TypeScript", () => {
    const py = `def test_ids():\n    # needs os.environ["OPENAI_API_KEY"] when run by hand\n    assert pick("gpt-4o") == "gpt-4o"\n`;
    const ts = `// run with process.env.OPENAI_API_KEY set\ntest("x", () => { expect(pick({ model: "gpt-4o" })).toBe(1); });\n`;
    const { result } = run([
      ["tests/test_ids.py", py],
      ["src/pick.test.ts", ts],
    ]);
    expect(breaking(result.findings)).toEqual([]);
  });

  test("still live: a real key read in code", () => {
    const content = `def test_chat():\n    """Calls the API."""\n    c = OpenAI(api_key=os.environ["OPENAI_API_KEY"])\n    c.chat.completions.create(model="gpt-4o", messages=[])\n`;
    const { result } = run([["tests/test_chat.py", content]]);
    expect(sev(result.findings)).toEqual([[4, "gpt-4o", "breaks"]]);
  });
});

describe("py3-cue-in-message-strings: error, warning and help text is prose even with a flag in it", () => {
  test("auditor snippet: raise, warn and continuation lines are info", () => {
    const content =
      'raise ValueError("Use --model gpt-4o-mini --background transparent instead.")\n' +
      "raise ImportError(\"Pass a Pydantic AI model string: llm='openai:gpt-4o'.\")\n" +
      "warnings.warn(\n" +
      '    "Consider migrating to newer models "\n' +
      "    \"like 'gpt-4o-mini'. \",\n" +
      "    DeprecationWarning)\n" +
      'raise ValueError("gpt-4o-mini is not available in your region.")\n';
    const { result, plan } = run([["pkg/messages.py", content]]);
    expect(sev(result.findings)).toEqual([
      [1, "gpt-4o-mini", "info"],
      [2, "gpt-4o", "info"],
      [5, "gpt-4o-mini", "info"],
      [7, "gpt-4o-mini", "info"],
    ]);
    expect(plan.manual).toEqual([]);
  });

  test("litellm _types.py: a description in grouping parentheses is display text", () => {
    const content =
      "class T(BaseModel):\n" +
      "    model_max_budget: dict | None = Field(\n" +
      "        default=None,\n" +
      "        description=(\n" +
      '            "Max budget per model for every key on the team, overridable per key "\n' +
      "            \"(e.g. {'gpt-4o': {'max_budget': 10, 'budget_duration': '1d'}})\"\n" +
      "        ),\n" +
      "    )\n";
    expect(sev(run([["litellm/proxy/_types.py", content]]).result.findings)).toEqual([[6, "gpt-4o", "info"]]);
  });

  test("Go Description fields and JS thrown errors are text", () => {
    const go = 'package x\nvar s = schema.Schema{\n\tDescription: "JSON string of per-model budget config (e.g. \'{\\"gpt-4o\\": {...}}\')",\n}\n';
    const js = 'throw new Error("Pass --model gpt-4o-mini or set OPENAI_MODEL.");\n';
    const { result } = run([
      ["deploy/terraform/resource_budget.go", go],
      ["src/cli.js", js],
    ]);
    expect(breaking(result.findings)).toEqual([]);
    expect(models(result.findings)).toHaveLength(2);
  });

  test("still a break: a setting cue outside a message, and a command line", () => {
    const content = 'parser.add_argument("--model", default="gpt-4o", help="Model to use.")\ncmd = "llm --model gpt-4o-mini"\n';
    expect(sev(run([["cli.py", content]]).result.findings)).toEqual([
      [1, "gpt-4o", "breaks"],
      [2, "gpt-4o-mini", "breaks"],
    ]);
  });
});

describe("py3-patch-files: patches target another codebase", () => {
  test("auditor snippet: removed and added lines in a .patch or .diff are info", () => {
    const patch = '--- a/app.py\n+++ b/app.py\n@@ -1,3 +1,3 @@\n from openai import OpenAI\n-MODEL = "gpt-4o"\n+MODEL = "gpt-4o-mini"\n';
    const { result, plan } = run([
      ["patches/upgrade-model.patch", patch],
      ["deep_agents/drb_harness.diff", '-TARGET_MODELS=("gpt-4.1")\n'],
    ]);
    expect(breaking(result.findings)).toEqual([]);
    expect(models(result.findings).map((f) => [f.file, f.line])).toEqual([
      ["deep_agents/drb_harness.diff", 1],
      ["patches/upgrade-model.patch", 5],
      ["patches/upgrade-model.patch", 6],
    ]);
    expect(plan.manual).toEqual([]);
  });
});

describe("py3-rust-go-name-checks: name checks in Rust, Go and Java are info like in Python and TS", () => {
  test("auditor snippet: ==, starts_with, strings.HasPrefix, match patterns and case labels", () => {
    const rs =
      'pub fn legacy(model: &str) -> bool { model == "gpt-4o" || model.starts_with("gpt-4o-mini") }\n' +
      'fn kind(m: &str) -> u8 { match m { "gpt-4.1" | "gpt-4.1-mini" => 1, _ => 0 } }\n';
    const go =
      'package main\nfunc f(model string) bool {\n\treturn model == "gpt-4o" || strings.HasPrefix(model, "gpt-4o-mini")\n}\n' +
      'func g(m string) int {\n\tswitch m {\n\tcase "gpt-4.1":\n\t\treturn 1\n\t}\n\treturn 0\n}\n';
    const java = 'class A { boolean old(String m) { return m.equals("gpt-4o") || m.startsWith("gpt-4.1"); } }\n';
    const { result } = run([
      ["src/lib.rs", rs],
      ["src/main.go", go],
      ["src/A.java", java],
    ]);
    expect(breaking(result.findings)).toEqual([]);
    expect(models(result.findings)).toHaveLength(9);
    expect(models(result.findings).every((f) => /check model names/.test(f.message))).toBe(true);
  });

  test("refuted part: a value a match arm returns can be the model a call uses, so it stays", () => {
    const rs = 'fn default_model(p: Provider) -> &\'static str { match p { Provider::OpenAI => "gpt-4o" } }\n';
    expect(sev(run([["src/models.rs", rs]]).result.findings)).toEqual([[1, "gpt-4o", "breaks"]]);
  });

  test("still a break: a model setting in Go and Rust", () => {
    const go = 'package main\nvar req = openai.ChatCompletionRequest{Model: "gpt-4o"}\n';
    const rs = 'let req = CreateChatCompletionRequestArgs::default().model("gpt-4o-mini").build()?;\n';
    expect(breaking(run([["main.go", go], ["src/chat.rs", rs]]).result.findings)).toHaveLength(2);
  });
});

describe("py3-schema-discriminator-values: JSON schema value lists are catalogs", () => {
  test("auditor snippet: discriminator_values after the real node was migrated", () => {
    const content =
      '{"nodes":[{"input_default":{"model":"gpt-6-luna"}}],\n "credentials_input_schema":{"discriminator":"model",\n' +
      '   "discriminator_mapping":{"gpt-4o":"openai"},\n   "discriminator_values":["gpt-4o"]}}\n';
    const { result } = run([["agents/agent.json", content]]);
    expect(sev(result.findings)).toEqual([
      [3, "gpt-4o", "info"],
      [4, "gpt-4o", "info"],
    ]);
    expect(result.earliest).toBeUndefined();
  });

  test("enum lists and oneOf const values in a schema are catalogs too", () => {
    const content =
      '{"type":"object","properties":{"model":{"type":"string","enum":["gpt-4o"]},\n' +
      ' "llm":{"oneOf":[{"const":"gpt-4.1","title":"GPT-4.1"},{"const":"gpt-6-luna"}]}}}\n';
    expect(breaking(run([["schema/model.schema.json", content]]).result.findings)).toEqual([]);
  });

  test("still a break: a model value in a workflow node", () => {
    expect(breaking(run([["agents/agent.json", '{"nodes":[{"input_default":{"model":"gpt-4o"}}]}\n']]).result.findings)).toHaveLength(1);
  });
});

describe("py3-test-live-still-present: a key read that only fills a config dict, and case tables", () => {
  test("auditor snippet: a fixture that puts a key into a model list does not make a resolve test live", () => {
    const content =
      "@pytest.fixture\n" +
      'def model_list(): return [{"model_name":"gpt-5-mini","litellm_params":{"model":"gpt-5-mini","api_key": os.getenv("OPENAI_API_KEY")}}]\n' +
      "def test_resolve(model_list):\n" +
      '    assert Router(model_list=model_list).resolve_model_name_from_model_id("gpt-5-mini") == "gpt-5-mini"\n';
    const { result, plan } = run([["tests/unit/test_router.py", content]]);
    expect(breaking(result.findings)).toEqual([]);
    expect(plan.manual).toEqual([]);
  });

  test("auditor snippet: an integration case table with no test functions is a fixture", () => {
    const { result } = run([["tests/integration/cost_calculation/cases/azure.py", 'CASES = [\n    {"model": "azure/gpt-4o", "input": 10, "output": 20},\n]\n']]);
    expect(breaking(result.findings)).toEqual([]);
  });

  test("litellm: an integration test that only talks to Redis is not live", () => {
    const content =
      "@pytest.fixture\ndef redis():\n    return RedisCache(host=os.environ[\"REDIS_HOST\"])\n" +
      '@pytest.mark.parametrize("key", [DeploymentPin(model_group="gpt-4o", caller="sk-caller")])\n' +
      "async def test_spelling(redis, key):\n    assert await read_affinity_pin(redis, key) is None\n";
    expect(breaking(run([["tests/integration/sdk/test_router_session_pins_redis.py", content]]).result.findings)).toEqual([]);
  });

  test("still live: the same fixture used by a test that calls the router", () => {
    const content =
      "@pytest.fixture\n" +
      'def model_list(): return [{"model_name":"gpt-5-mini","litellm_params":{"model":"gpt-5-mini","api_key": os.getenv("OPENAI_API_KEY")}}]\n' +
      "def test_completion(model_list):\n" +
      '    Router(model_list=model_list).completion(model="gpt-5-mini", messages=[])\n';
    const { result } = run([["tests/unit/test_router.py", content]]);
    expect(breaking(result.findings).map((f) => f.line)).toEqual([2, 4]);
  });
});

describe("R3-01: price changes follow the same context rules as retirements", () => {
  const price = (fs: Finding[]) => fs.filter((f) => f.eventId === "google-2027-01-01-gemini-paid-price-double");

  test("auditor snippet: a type union, a limit table, a price table and a catalog are notes, not changes", () => {
    const content =
      "export type GeminiModel = 'gemini-3.8-flash' | 'gemini-3.6-flash';\n" +
      "export const CONTEXT = { 'gemini-3.8-flash': 1048576 };\n" +
      "export const PRICES = { 'gemini-3.8-flash': { prompt: 0.75, completion: 3.75 } };\n" +
      "export const models = [{ id: 'gemini-3.8-flash', description: 'Points to gemini-3.8-flash' }];\n";
    const { result, plan } = run([["prices.ts", content]]);
    expect(price(result.findings).length).toBeGreaterThan(0);
    expect(price(result.findings).filter((f) => f.severity !== "info")).toEqual([]);
    expect(plan.manual.filter((m) => m.ruleId === "endpoint")).toEqual([]);
  });

  test("a model a call uses is a change, worded as a cost", () => {
    const content = 'import { GoogleGenAI } from "@google/genai";\nconst ai = new GoogleGenAI({});\nawait ai.models.generateContent({ model: "gemini-3.8-flash", contents: "Hi" });\n';
    const f = price(run([["chat.ts", content]]).result.findings);
    expect(f.map((x) => x.severity)).toEqual(["changes"]);
    expect(f[0]!.message).toMatch(/gemini-3\.8-flash costs more from 1 Jan 2027/);
  });
});

describe("R3-02: redirect events are changes, not breaks (core side; data marks the events)", () => {
  const SRC = { url: "https://aistudio.google.com/docs/deprecations", title: "Gemini deprecations", checkedOn: TODAY };
  const redirect = (id: string, model: string, to: string, extra: Record<string, unknown> = {}): BreakEvent =>
    ({
      id,
      kind: "model-retirement",
      provider: "google",
      title: `Gemini API sends ${model} calls to ${to}`,
      date: "2026-12-01",
      models: [model],
      replacements: [to],
      confidence: "official",
      sources: [SRC],
      summary: `From 1 Dec 2026, Gemini API calls to ${model} go to ${to}.`,
      redirect: { to, ...extra },
    }) as BreakEvent;
  const events = [
    redirect("google-2026-12-01-gemini-2.5-pro", "gemini-2.5-pro", "gemini-3.8-flash", { billedAsTarget: true }),
    redirect("google-2026-12-15-gemini-4-argon", "gemini-4-argon", "gemini-4-carbon", { billedAsTarget: true, newProjectsFail: true }),
  ];
  const app = (m: string) =>
    `from google import genai\nclient = genai.Client(api_key=os.environ["GEMINI_API_KEY"])\nclient.models.generate_content(model="${m}", contents="Hi")\n`;

  test("auditor snippet: calls to gemini-2.5-pro are answered by another model, so the line is a change", () => {
    const { result, plan } = run([["app.py", app("gemini-2.5-pro")]], events);
    const f = models(result.findings);
    expect(f.map((x) => x.severity)).toEqual(["changes"]);
    expect(f[0]!.message).toMatch(/calls to gemini-2\.5-pro are answered by gemini-3\.8-flash and billed at gemini-3\.8-flash rates/);
    expect(f[0]!.message).not.toMatch(/stopped working/);
    expect(result.earliest).toBeUndefined();
    expect(plan.manual[0]!.message).toMatch(/Change the model string to gemini-3\.8-flash/);
  });

  test("the part that really fails stays a break: new projects cannot call gemini-4-argon", () => {
    const f = models(run([["app.py", app("gemini-4-argon")]], events).result.findings);
    expect(f.map((x) => x.severity)).toEqual(["breaks"]);
    expect(f[0]!.message).toMatch(/New projects cannot call gemini-4-argon/);
  });
});

describe("R3-03: Vertex-only dates need Vertex evidence", () => {
  test("auditor snippet: plain names with no Vertex sign are notes and do not set the next break", () => {
    const content = "export const config = { model: 'claude-haiku-4-5' };\nexport const gem = { model: 'gemini-3.6-flash' };\n";
    const { result, plan } = run([["plain.ts", content]]);
    const vertex = result.findings.filter((f) => f.eventId.startsWith("google-vertex-"));
    expect(vertex.map((f) => [f.line, f.severity])).toEqual([
      [1, "info"],
      [2, "info"],
    ]);
    expect(vertex[0]!.message).toMatch(/^On Vertex AI, claude-haiku-4-5 stops working on 28 Feb 2027/);
    expect(vertex[0]!.message).toMatch(/Nothing here shows Vertex AI/);
    expect(result.earliest).toBeUndefined();
    expect(plan.manual.filter((m) => m.ruleId === "model-id")).toEqual([]);
  });

  test("with Vertex evidence the date applies: an import, an @version suffix, or project and location", () => {
    const { result } = run([
      ["a.py", 'import vertexai\nm = GenerativeModel("gemini-3.6-flash")\n'],
      ["b.py", 'client = AnthropicVertex(region="us-east5", project_id="p")\nclient.messages.create(model="claude-haiku-4-5@20251001", max_tokens=1, messages=[])\n'],
      ["c.py", 'llm = ChatModel(model="gemini-3.6-flash", project="my-proj", location="us-central1")\n'],
    ]);
    const vertex = result.findings.filter((f) => f.eventId.startsWith("google-vertex-"));
    expect(vertex.map((f) => [f.file, f.severity])).toEqual([
      ["a.py", "breaks"],
      ["b.py", "breaks"],
      ["c.py", "breaks"],
    ]);
  });
});

describe("R3-04: an Azure mention elsewhere in a file does not move an Anthropic setting to Foundry", () => {
  test("auditor snippet: AnthropicModelPref next to AzureOpenAiKey", () => {
    const content =
      'module.exports = {\n  AzureOpenAiKey: !!process.env.AZURE_OPENAI_KEY,\n  AnthropicModelPref: process.env.ANTHROPIC_MODEL_PREF || "claude-sonnet-4-6",\n};\n';
    const { result } = run([["server/models/systemSettings.js", content]]);
    expect(breaking(result.findings)).toEqual([]);
    expect(result.earliest).toBeUndefined();
  });

  test("an unsure Azure sign for another maker's model is a note that names Foundry", () => {
    const content = 'const cfg = { azureEndpoint: process.env.AZURE_ENDPOINT, model: "claude-sonnet-4-6" };\n';
    const f = models(run([["llm.js", content]]).result.findings);
    expect(f.map((x) => x.severity)).toEqual(["info"]);
    expect(f[0]!.message).toMatch(/Foundry/);
  });
});

describe("R3-05: OpenAPI and Swagger examples are docs", () => {
  test("auditor snippet: example values in a Swagger file", () => {
    const yml =
      "openapi: 3.0.0\ncomponents:\n  schemas:\n    Chat:\n      properties:\n        model:\n          type: string\n          example: 'gpt-4o'\n" +
      "          description: Use `gpt-4o-mini` for cheap calls.\n";
    const { result } = run([["packages/api-documentation/src/yml/swagger.yml", yml]]);
    expect(sev(result.findings)).toEqual([
      [8, "gpt-4o", "info"],
      [9, "gpt-4o-mini", "info"],
    ]);
  });

  test("x-codeSamples in an OpenAPI file are docs", () => {
    const yml =
      "openapi: 3.1.0\npaths:\n  /chat:\n    post:\n      x-codeSamples:\n        - lang: python\n          source: |\n            client.chat.completions.create(model=\"gpt-4o\", messages=[])\n";
    expect(breaking(run([["openapi.yaml", yml]]).result.findings)).toEqual([]);
  });

  test("lobe-chat: arguments of example() and requestExample are docs", () => {
    const ts =
      "export const BATCH = example(BatchModelsRequestSchema, {\n  action: 'enable',\n  modelIds: ['gpt-4o', 'gpt-4o-mini'],\n});\n" +
      "export const EX = example(CheckProviderRequestSchema, { model: 'gpt-4o-mini' });\n" +
      "export const route = createRoute({ requestExample: { model: 'gpt-4.1' } });\n";
    const { result } = run([["packages/openapi/src/types/model-ops.type.ts", ts]]);
    expect(breaking(result.findings)).toEqual([]);
    expect(models(result.findings)).toHaveLength(4);
  });

  test("still a break: a Swagger default and a model in plain YAML config", () => {
    expect(breaking(run([["config.yaml", "llm:\n  model: gpt-4o\n"]]).result.findings)).toHaveLength(1);
  });
});

describe("R3-11: type checks are not requests", () => {
  const body =
    "import OpenAI from 'openai';\nconst client = new OpenAI();\nasync function typeTests() {\n" +
    "  // @ts-expect-error this should error if the type was resolved correctly\n" +
    "  await client.audio.transcriptions.create({ file: { foo: true }, model: 'whisper-1' });\n" +
    "}\n";

  test("auditor snippet: inside ecosystem-tests and outside it, a call under @ts-expect-error is a note", () => {
    const { result, plan } = run([
      ["ecosystem-tests/bun/openai.test.ts", body],
      ["src/openai.ts", body],
    ]);
    expect(sev(result.findings)).toEqual([
      [5, "whisper-1", "info"],
      [5, "whisper-1", "info"],
    ]);
    expect(models(result.findings).every((f) => /type check, not a request/.test(f.message))).toBe(true);
    expect(plan.manual).toEqual([]);
  });

  test("a never-called typeTests function with no directive is a type check too", () => {
    const content = "async function typeTests() {\n  await client.audio.transcriptions.create({ file, model: 'whisper-1' });\n}\n";
    expect(sev(run([["ecosystem-tests/node/test.ts", content]]).result.findings)).toEqual([[2, "whisper-1", "info"]]);
  });

  test("still a break: a typeTests function that is called, and a plain call", () => {
    const called = "async function typeTests() {\n  await client.audio.transcriptions.create({ file, model: 'whisper-1' });\n}\ntypeTests();\n";
    const plain = "await client.audio.transcriptions.create({ file, model: 'whisper-1' });\n";
    expect(breaking(run([["src/a.ts", called], ["src/b.ts", plain]]).result.findings)).toHaveLength(2);
  });
});

describe("fixes stay idempotent on the new shapes", () => {
  test("planning and applying twice changes nothing the second time", () => {
    const files: Array<[string, string]> = [
      ["app.py", 'client.chat.completions.create(model="gpt-4o", messages=[])\nraise ValueError("Use --model gpt-4o-mini instead.")\n'],
      ["assets/chart.svg", "<svg><text>gpt-4o</text></svg>\n"],
    ];
    const first = run(files);
    const after = applyEdits(first.vf, first.plan.edits);
    const second = run(after.map((f) => [f.path, f.content]));
    expect(second.plan.edits).toEqual([]);
  });
});

describe("follow-ups from scanning the cited files", () => {
  test("browser-use legacy.py:525: quoted code inside a sentence is prose, even with llm= before it", () => {
    const content =
      "if name == 'get_llm_by_name':\n\tanswer = (\n\t\t\"ChatOpenAI / ChatAnthropic / ChatGoogle / ChatBrowserUse, or a Pydantic AI model string: llm='openai:gpt-4o'.\"\n\t)\n";
    expect(sev(run([["browser_use/legacy.py", content]]).result.findings)).toEqual([[3, "gpt-4o", "info"]]);
  });

  test("still a break: a JSON body in a string, and a command line", () => {
    const content = `body = '{"model": "gpt-4o", "messages": [{"role": "user", "content": "Say hello to my friend"}]}'\ncmd = "llm --model gpt-4o-mini"\n`;
    expect(sev(run([["send.py", content]]).result.findings).map((x) => x[2])).toEqual(["breaks", "breaks"]);
  });

  test("lobe-chat generation.examples.ts: an object assigned to an example constant, and a file of examples", () => {
    const obj = "export const GENERATION_EXAMPLE = {\n  model: 'gpt-4o',\n  provider: 'openai',\n} satisfies GenerationPayload;\n";
    const { result } = run([
      ["src/routes/payload.ts", obj],
      ["src/routes/generation.examples.ts", "export const g = { model: 'gpt-4.1' };\n"],
    ]);
    expect(breaking(result.findings)).toEqual([]);
    expect(models(result.findings)).toHaveLength(2);
  });

  test("still a break: config.example.ts is a template people copy", () => {
    expect(breaking(run([["config.example.ts", "export const config = { model: 'gpt-4o' };\n"]]).result.findings)).toHaveLength(1);
  });
});

describe("follow-ups: display tables and per-model setting tables", () => {
  test("codex status_surface_preview.rs: a match that maps items to preview text is a label table", () => {
    const rs =
      "fn preview(item: Item) -> &'static str {\n    match item {\n        Item::Cost => \"~$1.82\",\n        Item::Fast => \"Fast\",\n" +
      '        Item::Model => "gpt-4o",\n        Item::ModelWithReasoning => "gpt-4o medium",\n    }\n}\n';
    expect(sev(run([["codex-rs/tui/src/bottom_pane/status_surface_preview.rs", rs]]).result.findings)).toEqual([
      [5, "gpt-4o", "info"],
      [6, "gpt-4o", "info"],
    ]);
  });

  test("LibreChat llm.ts: a list of per-model setting rows keyed by id is a catalog", () => {
    const ts =
      "import { VertexAI } from '@google-cloud/vertexai';\nconst efforts = [\n" +
      "  { id: 'gemini-3.8-flash', default: 'MEDIUM' },\n  { id: 'gemini-3.7-flash', default: 'MEDIUM' },\n  { id: 'gemini-3.6-flash', default: 'MEDIUM' },\n];\n";
    // the import itself is a real service event (the Vertex AI SDK module shut down); the rows are not
    const f = models(run([["packages/api/src/endpoints/google/llm.ts", ts]]).result.findings);
    expect(f.map((x) => [x.line, x.severity])).toEqual([
      [4, "info"],
      [5, "info"],
    ]);
  });
});

describe("follow-ups: OpenAPI fragments", () => {
  test("Flowise swagger.yml: a fragment with paths and components and no openapi key", () => {
    const yml = "tags:\n    - name: assistants\npaths:\n    /a:\n        get: {}\ncomponents:\n    schemas:\n        A:\n            properties:\n                model:\n                    type: string\n                    example: 'gpt-4o'\n";
    expect(sev(run([["packages/api-documentation/src/yml/api.yml", yml]]).result.findings)).toEqual([[12, "gpt-4o", "info"]]);
  });
});
