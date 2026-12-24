// The minor false-alarm classes from the fifth audit (third build pass) that the first round 3 fixer left open, and
// "still a break" guards so the fixes do not hide real breaks. Each block starts from the auditor's snippet, written
// as a failing test before the fix. Real dataset, today 22 Dec 2026.
import { describe, expect, test } from "vitest";
import { type Finding, type VirtualFile, DEFAULT_IGNORES, applyEdits, planFixes } from "../src/index.js";
import { scanCountingChecks as scan } from "./unproven.js";

const TODAY = "2026-12-22";
const run = (files: Array<[string, string]>, o: { swapModelOnly?: boolean } = {}) => {
  const vf: VirtualFile[] = files.map(([path, content]) => ({ path, content }));
  const result = scan(vf, { today: TODAY });
  return { vf, result, plan: planFixes(vf, result, { today: TODAY, swapModelOnly: o.swapModelOnly }) };
};
const models = (fs: Finding[]) => fs.filter((f) => f.ruleId === "model-id" || f.ruleId === "fine-tune-id");
const sev = (fs: Finding[]) => models(fs).map((f) => [f.line, f.match, f.severity]);
const sevOf = (fs: Finding[], file: string) => models(fs.filter((f) => f.file === file)).map((f) => [f.line, f.match, f.severity]);

describe("py3-placeholder-keys: placeholder text under any placeholder key or attribute", () => {
  test("auditor snippet: a JSX placeholder starting with e.g. and a key ending in placeholder are info", () => {
    const { result } = run([
      ["app/components/Filter.tsx", 'export function Filter() {\n  return <input name="model" placeholder="e.g. gpt-4o" />;\n}\n'],
      ["fields.json", '{"provider": "openai", "default_model_placeholder": "gpt-4o"}\n'],
      ["fields2.json", '{"placeholder": "https://x/openai/deployments/gpt-4o/chat"}\n'],
    ]);
    expect(sev(result.findings)).toEqual([
      [2, "gpt-4o", "info"],
      [1, "gpt-4o", "info"],
      [1, "gpt-4o", "info"],
    ]);
    expect(result.earliest).toBeUndefined();
  });

  test("text that starts with e.g. is an example wherever it sits", () => {
    const { result } = run([["src/form.ts", 'export const field = { name: "model", hint2: "e.g. gpt-4o-mini" };\n']]);
    expect(sev(result.findings)).toEqual([[1, "gpt-4o-mini", "info"]]);
  });

  test("still a break: a default model key and a model attribute", () => {
    const { result } = run([
      ["fields.json", '{"provider": "openai", "default_model": "gpt-4o"}\n'],
      ["Chat.tsx", 'export const C = () => <Chat model="gpt-4o" />;\n'],
    ]);
    expect(sev(result.findings)).toEqual([
      [1, "gpt-4o", "breaks"],
      [1, "gpt-4o", "breaks"],
    ]);
  });
});

describe("py3-example-payloads: example webhook payloads and example run outputs are data", () => {
  test("auditor snippet: files under example_payloads/ and example_*output/payload files are info", () => {
    const { result, plan } = run([
      ["blocks/github/example_payloads/pull_request.json", '{\n  "repository": {\n    "topics": [\n      "ai",\n      "gpt-4o",\n      "python"\n    ]\n  }\n}\n'],
      ["evals/example_output.json", '{\n  "run_metadata": {\n    "timestamp": "2025-02-22T10:32:11Z",\n    "grader_model": "gpt-4o",\n    "num_examples": 5\n  }\n}\n'],
      ["integrations/azure_sentinel/example_standard_logging_payload.json", '{"model": "gpt-4o", "messages": [{"role": "user", "content": "hi"}]}\n'],
    ]);
    expect(models(result.findings).map((f) => f.severity)).toEqual(["info", "info", "info"]);
    expect(result.earliest).toBeUndefined();
    expect(plan.manual).toEqual([]);
  });

  test("still a break: a config template people copy and a runnable example config", () => {
    const { result } = run([
      ["config.example.json", '{"model": "gpt-4o"}\n'],
      ["examples/basic/config.json", '{"model": "gpt-4o"}\n'],
      ["examples/output_parser.py", 'client.chat.completions.create(model="gpt-4o", messages=[])\n'],
    ]);
    expect(models(result.findings).map((f) => f.severity)).toEqual(["breaks", "breaks", "breaks"]);
  });
});

describe("py3-class-constants-toml-headers: name constants in a plain class and TOML table headers are catalogs", () => {
  test("auditor snippet: a class of UPPER_CASE name constants is like an Enum, and TOML headers are keys", () => {
    const { result } = run([
      [
        "pkg/families.py",
        'import enum\n\nclass ModelFamily:\n    """Constants for the model families this library understands."""\n    GPT_4O = "gpt-4o"\n    GPT_41 = "gpt-4.1"\n\nclass ModelName(str, enum.Enum):\n    GPT_4O = "gpt-4o"\n',
      ],
      ["data/profiles.toml", '[overrides."gpt-4.1"]\nmax_output_tokens = 32768\n\n[overrides."gpt-4o-mini"]\nmax_output_tokens = 16384\n'],
    ]);
    expect(sev(result.findings)).toEqual([
      [1, "gpt-4.1", "info"],
      [4, "gpt-4o-mini", "info"],
      [5, "gpt-4o", "info"],
      [6, "gpt-4.1", "info"],
      [9, "gpt-4o", "info"],
    ]);
  });

  test("still a break: a settings class, a constant a call uses, and a TOML model key", () => {
    const { result } = run([
      ["app/config.py", 'class Config:\n    MODEL = "gpt-4o"\n    TEMPERATURE = 0\n'],
      ["app/models.py", 'class Models:\n    GPT_4O = "gpt-4o"\n    GPT_41 = "gpt-4.1"\n\nclient.chat.completions.create(model=Models.GPT_4O, messages=[])\n'],
      ["pyproject.toml", '[tool.app]\nmodel = "gpt-4o"\n'],
    ]);
    expect(sevOf(result.findings, "app/config.py")).toEqual([[2, "gpt-4o", "breaks"]]);
    expect(sevOf(result.findings, "app/models.py")).toEqual([
      [2, "gpt-4o", "breaks"],
      [3, "gpt-4.1", "info"],
    ]);
    expect(sevOf(result.findings, "pyproject.toml")).toEqual([[2, "gpt-4o", "breaks"]]);
  });
});

describe("py3-single-string-list-constant: a one-string constant named as a list, used only in `in` checks", () => {
  test("auditor snippet: MISTRALAI_CODE_MODELS used only in a membership check is info", () => {
    const content = 'MISTRAL_AI_REASONING_MODELS = ("magistral-medium-2506",)\nMISTRALAI_CODE_MODELS = "codestral-latest"\n\ndef is_code(m):\n    return m in MISTRALAI_CODE_MODELS\n';
    const { result } = run([["llms/mistralai/utils.py", content]]);
    expect(models(result.findings).filter((f) => f.match === "codestral-latest").map((f) => [f.line, f.severity])).toEqual([[2, "info"]]);
  });

  test("still a break: the same constant passed as the model, or with no use in the file", () => {
    const used = run([["a.py", 'CODE_MODELS = "codestral-latest"\nclient.chat.complete(model=CODE_MODELS, messages=[])\n']]);
    expect(models(used.result.findings).map((f) => [f.line, f.severity])).toEqual([[1, "breaks"]]);
    const unused = run([["b.py", 'MISTRALAI_CODE_MODELS = "codestral-latest"\n']]);
    expect(models(unused.result.findings).map((f) => [f.line, f.severity])).toEqual([[1, "breaks"]]);
  });
});

describe("py3-vendor-dirs: _vendor, _vendored and third_party folders are vendored code", () => {
  test("auditor snippet: both files are skipped like vendor/", () => {
    expect(DEFAULT_IGNORES).toEqual(expect.arrayContaining(["_vendor", "_vendored", "third_party"]));
    const { result } = run([
      ["pkg/_vendor/lib/compat.py", 'DEFAULT_MODEL = "gpt-4o"\n'],
      ["pkg/third_party/client.py", 'DEFAULT_MODEL = "gpt-4o"\n'],
      ["pkg/_vendored/x.py", 'DEFAULT_MODEL = "gpt-4o"\n'],
    ]);
    expect(result.findings).toEqual([]);
    expect(result.filesSkipped).toBe(3);
  });

  test("still a break: a file named third_party_tools.py is project code", () => {
    const { result } = run([["src/third_party_tools.py", 'DEFAULT_MODEL = "gpt-4o"\n']]);
    expect(sev(result.findings)).toEqual([[1, "gpt-4o", "breaks"]]);
  });
});

describe("py3-pytest-helper-module: pytest helper modules are test code", () => {
  test("auditor snippet: a module that imports pytest is test context", () => {
    const content = 'import pytest\n\n@pytest.fixture\ndef llm_node():\n    return {"input_default": {"model": "gpt-4o-mini"}}\n';
    const { result, plan } = run([
      ["pkg/tools/_test_data.py", content],
      ["pkg/tools/helpers.py", content],
    ]);
    expect(models(result.findings).map((f) => [f.file, f.severity, f.context])).toEqual([
      ["pkg/tools/_test_data.py", "info", "test"],
      ["pkg/tools/helpers.py", "info", "test"],
    ]);
    expect(plan.manual).toEqual([]);
  });

  test("still a break: the same data in a module that does not import pytest, or names it in a string", () => {
    const { result } = run([
      ["pkg/tools/data.py", 'def llm_node():\n    return {"input_default": {"model": "gpt-4o-mini"}}\n'],
      ["pkg/tools/doc.py", 'HELP = "run it with pytest"\nDEFAULT_MODEL = "gpt-4o-mini"\n'],
    ]);
    expect(models(result.findings).map((f) => [f.file, f.severity, f.context])).toEqual([
      ["pkg/tools/data.py", "breaks", "code"],
      ["pkg/tools/doc.py", "breaks", "code"],
    ]);
  });
});

describe("py3-endpoint-route-sets: endpoint paths in a route set are a catalog", () => {
  const ep = (fs: Finding[]) => fs.filter((f) => f.ruleId === "endpoint" && f.match.includes("audio/translations")).map((f) => [f.file, f.line, f.severity]);

  test("auditor snippet: a set of routes in an Azure module and in a plain module are info", () => {
    const { result, plan } = run([
      ["lib/azure.py", 'from openai import AzureOpenAI\n\n_deployments_endpoints = set(\n    [\n        "/chat/completions",\n        "/audio/translations",\n    ]\n)\n'],
      ["lib/routes.py", 'KNOWN_ROUTES = {"/chat/completions", "/audio/translations"}\n\ndef is_known(path):\n    return path in KNOWN_ROUTES\n'],
      ["lib/routes.ts", 'export const ROUTES = ["/chat/completions", "/audio/translations", "/embeddings"];\n'],
    ]);
    expect(ep(result.findings)).toEqual([
      ["lib/azure.py", 6, "info"],
      ["lib/routes.py", 1, "info"],
      ["lib/routes.ts", 1, "info"],
    ]);
    expect(result.earliest).toBeUndefined();
    expect(plan.manual).toEqual([]);
  });

  test("still a break: a request to the path, and the SDK call", () => {
    const { result } = run([
      ["a.py", 'requests.post("https://api.openai.com/v1/audio/translations", files=f)\n'],
      ["b.ts", 'await fetch(`${base}/v1/audio/translations`, { method: "POST", body });\n'],
      ["c.py", 'r = client.audio.translations.create(model="whisper-1", file=f)\n'],
    ]);
    expect(ep(result.findings).map((x) => x[2])).toEqual(["breaks", "breaks"]);
    expect(result.findings.filter((f) => f.file === "c.py" && f.severity === "breaks").length).toBeGreaterThan(0);
  });
});

describe("py3-mock-response-outside-tests: a call with mock_response never reaches a provider", () => {
  test("auditor snippet: litellm.completion with mock_response in a script is info", () => {
    const { result, plan } = run([
      ["scripts/smoke.py", 'import litellm\ncompletion = litellm.completion(model="gpt-4o", messages=[{"role": "user", "content": "Hello"}], mock_response="Hello")\n'],
      [
        ".github/workflows/smoke.yml",
        'jobs:\n  smoke:\n    steps:\n      - run: |\n          python - <<\'PY\'\n          import litellm\n          completion = litellm.completion(\n              model="gpt-4o",\n              messages=[{"role": "user", "content": "Hello"}],\n              mock_response="Hello",\n          )\n          PY\n',
      ],
    ]);
    expect(models(result.findings).map((f) => [f.file, f.severity])).toEqual([
      [".github/workflows/smoke.yml", "info"],
      ["scripts/smoke.py", "info"],
    ]);
    expect(plan.manual).toEqual([]);
  });

  test("still a break: a real call next to a mocked one", () => {
    const content = 'import litellm\na = litellm.completion(model="gpt-4o", messages=m, mock_response="x")\nb = litellm.completion(model="gpt-4o-mini", messages=m)\n';
    const { result } = run([["scripts/smoke.py", content]]);
    expect(sev(result.findings)).toEqual([
      [2, "gpt-4o", "info"],
      [3, "gpt-4o-mini", "breaks"],
    ]);
  });
});

describe("R3-06: placeholder, title, alt and aria-label attributes are display text", () => {
  test("auditor snippet: JSX, Svelte and HTML attributes are info", () => {
    const { result } = run([
      ["Model.jsx", 'export function ModelInput({ settings }) {\n  return (\n    <input\n      type="text"\n      name="OpenAiModelPref"\n      placeholder="gpt-4o-mini"\n      defaultValue={settings?.OpenAiModelPref}\n    />\n  );\n}\n'],
      ["Audio.svelte", '<input\n\tid="stt-model"\n\tbind:value={STT_MODEL}\n\tplaceholder="whisper-1"\n/>\n'],
      ["page.html", '<input name="model" placeholder="gpt-4o">\n<img alt="gpt-4o chart" src="x.png">\n<button title="gpt-4.1" aria-label="gpt-4.1">Go</button>\n'],
      ["Pick.tsx", "export const P = () => <input placeholder={'gpt-4o'} />;\n"],
    ]);
    expect(models(result.findings).every((f) => f.severity === "info")).toBe(true);
    expect(models(result.findings).length).toBe(6);
    expect(result.earliest).toBeUndefined();
  });
});

describe("R3-07: fine-tune IDs with placeholder parts are display text (regression)", () => {
  test("auditor snippet stays info", () => {
    const content =
      "export const inputs = [{ label: 'Model Name', name: 'modelName', placeholder: 'ft:gpt-4o-mini:my-org:custom_suffix:id' }];\nconst help = 'Enter a fine-tuned model, e.g. ft:gpt-4o-mini:my-org:custom_suffix:id';\n";
    const { result } = run([["node.ts", content]]);
    expect(models(result.findings).map((f) => [f.line, f.severity])).toEqual([
      [1, "info"],
      [2, "info"],
    ]);
  });
});

describe("R3-08: bracket lookups into a model-keyed table are table keys", () => {
  test("auditor snippet: LIMITS['gpt-4o'].maxOutput is info, in TS and in Python", () => {
    const ts =
      "import OpenAI from 'openai';\nconst LIMITS: Record<string, { maxOutput: number }> = {\n  'gpt-4o': { maxOutput: 16384 },\n};\nconst client = new OpenAI();\nexport async function run(model: string) {\n  return client.chat.completions.create({\n    model,\n    max_completion_tokens: LIMITS['gpt-4o'].maxOutput,\n    messages: [],\n  });\n}\n";
    const py = 'LIMITS = {"gpt-4o": {"max": 16384}}\nclient.chat.completions.create(model=model, max_tokens=LIMITS["gpt-4o"]["max"], messages=[])\nPRICES["gpt-4.1"] = 2.0\n';
    const { result } = run([
      ["limits.ts", ts],
      ["limits.py", py],
    ]);
    expect(sevOf(result.findings, "limits.ts")).toEqual([
      [3, "gpt-4o", "info"],
      [9, "gpt-4o", "info"],
    ]);
    expect(sevOf(result.findings, "limits.py")).toEqual([
      [1, "gpt-4o", "info"],
      [2, "gpt-4o", "info"],
      [3, "gpt-4.1", "info"],
    ]);
  });

  test("still a break: a lookup whose result is the model value", () => {
    const { result } = run([["a.ts", "await client.chat.completions.create({ model: ALIASES['gpt-4o'], messages });\n"]]);
    expect(sev(result.findings)).toEqual([[1, "gpt-4o", "breaks"]]);
  });
});

describe("R3-09: i18n interpolation values and error text", () => {
  test("auditor snippet: a t() value object and a template literal in new Error() are info", () => {
    const content = "import { t } from './i18n';\nexport const hint = t('Leave empty to use {{model}}', { model: 'gpt-4o-mini' });\nexport const err = new Error(`404 The model \\`gpt-4o\\` does not exist`);\n";
    const svelte = "<p>{$i18n.t('Default: {{model}}', { model: 'gpt-4.1' })}</p>\n";
    const { result } = run([
      ["help.ts", content],
      ["Help.svelte", svelte],
    ]);
    expect(sev(result.findings)).toEqual([
      [1, "gpt-4.1", "info"],
      [2, "gpt-4o-mini", "info"],
      [3, "gpt-4o", "info"],
    ]);
  });

  test("still a break: a request body built by another call", () => {
    const { result } = run([["a.ts", "await post('/v1/chat/completions', { model: 'gpt-4o', messages });\n"]]);
    expect(sev(result.findings)).toEqual([[1, "gpt-4o", "breaks"]]);
  });
});

describe("R3-10: test helper modules by name", () => {
  test("auditor snippet: testUtils.ts and testing.py are test context", () => {
    const { result } = run([
      ["src/testUtils.ts", "export const createContext = () => ({\n  messages: [],\n  model: 'gpt-4o',\n  provider: 'openai',\n});\n"],
      ["pkg/testing.py", '"""Test support: representative traces."""\ndef sample_span():\n    return Span(name="llm", model_name="gpt-4o", model_provider="openai")\n'],
      ["src/test-utils.js", "export const ctx = { model: 'gpt-4o' };\n"],
      ["pkg/test_helpers.py", 'CTX = {"model": "gpt-4o"}\n'],
    ]);
    expect(models(result.findings).map((f) => [f.file, f.context, f.severity])).toEqual([
      ["pkg/test_helpers.py", "test", "info"],
      ["pkg/testing.py", "test", "info"],
      ["src/test-utils.js", "test", "info"],
      ["src/testUtils.ts", "test", "info"],
    ]);
  });

  test("still a break: names that only contain the letters", () => {
    const { result } = run([
      ["src/testimonials.ts", "export const ctx = { model: 'gpt-4o' };\n"],
      ["pkg/attesting.py", 'CTX = {"model": "gpt-4o"}\n'],
    ]);
    expect(models(result.findings).map((f) => [f.file, f.context, f.severity])).toEqual([
      ["pkg/attesting.py", "code", "breaks"],
      ["src/testimonials.ts", "code", "breaks"],
    ]);
  });
});

describe("R3-12: risky parameters are read from the request, not from nested functions or tool schemas", () => {
  const weather =
    "import { openai } from '@ai-sdk/openai';\nimport { generateText, tool } from 'ai';\nimport { z } from 'zod';\n\nconst result = await generateText({\n  model: openai.chat('gpt-4.1'),\n  tools: {\n    weather: tool({\n      inputSchema: z.object({ city: z.string() }),\n      execute: async ({ city }) => ({ city, temperature: 72 }),\n    }),\n  },\n  prompt: 'Weather in Paris?',\n});\n";

  test("auditor snippet: temperature in a tool's return value is not an API parameter", () => {
    const { result, plan } = run([["weather.ts", weather]]);
    expect(result.findings.filter((f) => f.ruleId === "param-temperature")).toEqual([]);
    expect(plan.manual.some((m) => m.message.includes("temperature"))).toBe(false);
  });

  test("a temperature key in a tool's JSON schema is not a parameter either", () => {
    const content =
      'client = ChatOpenAI(model="gpt-4o", tools=[{"type": "function", "function": {"name": "w", "parameters": {"properties": {"temperature": {"type": "number"}}}}}])\n';
    const { result } = run([["a.py", content]]);
    expect(result.findings.filter((f) => f.ruleId === "param-temperature")).toEqual([]);
  });

  test("still a break: a top-level temperature, and one under model_kwargs", () => {
    const top = run([["a.ts", "await generateText({ model: openai.chat('gpt-4.1'), temperature: 0.2, prompt });\n"]]);
    expect(top.result.findings.filter((f) => f.ruleId === "param-temperature").length).toBe(1);
    const kw = run([["b.py", 'llm = ChatOpenAI(model="gpt-4o", model_kwargs={"temperature": 0.2})\n']]);
    expect(kw.result.findings.filter((f) => f.ruleId === "param-temperature").length).toBe(1);
  });
});

describe("R3-13: AI SDK 5 and later send openai('id') to the Responses API", () => {
  const weather =
    "import { openai } from '@ai-sdk/openai';\nimport { generateText, tool } from 'ai';\n\nconst result = await generateText({\n  model: openai('gpt-4.1'),\n  tools: { weather },\n  prompt: 'Weather in Paris?',\n});\n";
  const pkg = (ai: string, sdk: string) => `{ "dependencies": { "ai": "${ai}", "@ai-sdk/openai": "${sdk}" } }\n`;

  test("auditor snippet: with ai ^6 the call has no Chat Completions tools finding", () => {
    const { result } = run([
      ["package.json", pkg("^6.0.0", "^3.0.0")],
      ["weather.ts", weather],
    ]);
    expect(result.findings.filter((f) => f.ruleId === "chat-tools-needs-effort-none")).toEqual([]);
    expect(models(result.findings).map((f) => f.severity)).toEqual(["breaks"]);
  });

  test("the nearest package.json counts, and workspace versions are current", () => {
    const { result } = run([
      ["package.json", '{ "dependencies": { "ai": "^4.0.0" } }\n'],
      ["examples/next/package.json", pkg("workspace:*", "workspace:*")],
      ["examples/next/weather.ts", weather],
    ]);
    expect(result.findings.filter((f) => f.ruleId === "chat-tools-needs-effort-none")).toEqual([]);
  });

  test("manual steps for an AI SDK call use providerOptions.openai.reasoningEffort, never reasoning_effort", () => {
    const content = "import { openai } from '@ai-sdk/openai';\nawait generateText({ model: openai('gpt-4o'), prompt });\n";
    for (const swapModelOnly of [false, true]) {
      const { plan } = run(
        [
          ["package.json", pkg("^5.0.0", "^2.0.0")],
          ["a.ts", content],
        ],
        { swapModelOnly },
      );
      const msgs = plan.manual.filter((m) => m.file === "a.ts").map((m) => m.message);
      expect(msgs.length).toBeGreaterThan(0);
      expect(msgs.some((m) => m.includes("providerOptions: { openai: { reasoningEffort: \"none\" } }"))).toBe(true);
      expect(msgs.some((m) => m.includes("reasoning_effort"))).toBe(false);
    }
  });

  test("still a break: old SDK versions and openai.chat(...) keep the Chat Completions tools rule", () => {
    const old = run([
      ["package.json", pkg("^4.0.0", "^1.0.0")],
      ["weather.ts", weather],
    ]);
    expect(old.result.findings.filter((f) => f.ruleId === "chat-tools-needs-effort-none").length).toBe(1);
    const chat = run([
      ["package.json", pkg("^6.0.0", "^3.0.0")],
      ["weather.ts", weather.replace("openai('gpt-4.1')", "openai.chat('gpt-4.1')")],
    ]);
    expect(chat.result.findings.filter((f) => f.ruleId === "chat-tools-needs-effort-none").length).toBe(1);
    const none = run([["weather.ts", weather]]);
    expect(none.result.findings.filter((f) => f.ruleId === "chat-tools-needs-effort-none").length).toBe(1);
  });
});

describe("R3-15: <option> entries in a <select> or <datalist> are an option list", () => {
  test("auditor snippet: HTML, Svelte datalist and JSX options are info", () => {
    // The cited mem0 lines are not the first option of their <select>; a first option with no selected one is the
    // browser's default choice (see the still-a-break test below).
    const { result } = run([
      ["options.html", '<select id="model">\n  <option value="o3">o3</option>\n  <option value="gpt-4o">GPT-4o</option>\n</select>\n'],
      ["Audio.svelte", '<datalist id="stt-list">\n\t<option value="whisper-1"></option>\n</datalist>\n'],
      ["Select.jsx", 'export const S = ({ model }) => (\n  <select name="model" value={model}>\n    <option value="gpt-4o">GPT-4o</option>\n  </select>\n);\n'],
    ]);
    expect(models(result.findings).map((f) => [f.file, f.severity])).toEqual([
      ["Audio.svelte", "info"],
      ["Select.jsx", "info"],
      ["options.html", "info"],
    ]);
    expect(models(result.findings).find((f) => f.file === "options.html")!.message).toContain("Add gpt-6-luna");
  });

  test("still a break: the selected option is the default, and a hidden input is sent", () => {
    const { result } = run([
      ["options.html", '<select id="model">\n  <option value="gpt-4o" selected>GPT-4o</option>\n  <option value="gpt-4o-mini">mini</option>\n</select>\n'],
      ["form.html", '<input type="hidden" name="model" value="gpt-4o">\n'],
    ]);
    expect(models(result.findings).map((f) => [f.file, f.line, f.severity])).toEqual([
      ["form.html", 1, "breaks"],
      ["options.html", 2, "breaks"],
      ["options.html", 3, "info"],
    ]);
  });

  test("still a break: the first option of a <select> that selects nothing is the browser's default", () => {
    const { result } = run([["options.html", '<select id="model">\n  <option value="gpt-4o">GPT-4o</option>\n  <option value="gpt-4o-mini">mini</option>\n</select>\n']]);
    expect(models(result.findings).map((f) => [f.line, f.severity])).toEqual([
      [2, "breaks"],
      [3, "info"],
    ]);
  });
});

// ---------------------------------------------------------------- recall: fixing false alarms must not hide breaks

describe("still a break: a model list used as a fallback value", () => {
  test("models[0] after a membership check is the default a call gets", () => {
    const ts = 'const models = ["gpt-4o", "gpt-4.1-mini"];\nexport function pick(m: string) {\n  return models.includes(m) ? m : models[0];\n}\n';
    const py = 'MODELS = ["gpt-4.1-mini", "gpt-4o"]\n\ndef pick(m):\n    return m if m in MODELS else MODELS[-1]\n';
    const { result } = run([
      ["pick.ts", ts],
      ["pick.py", py],
    ]);
    expect(sevOf(result.findings, "pick.ts")).toEqual([
      [1, "gpt-4o", "breaks"],
      [1, "gpt-4.1-mini", "info"],
    ]);
    expect(sevOf(result.findings, "pick.py")).toEqual([
      [1, "gpt-4.1-mini", "info"],
      [1, "gpt-4o", "breaks"],
    ]);
  });

  test("a list only checked for membership stays a catalog", () => {
    const { result } = run([["a.ts", 'const models = ["gpt-4o", "gpt-4.1-mini"];\nexport const ok = (m: string) => models.includes(m);\n']]);
    expect(models(result.findings).map((f) => f.severity)).toEqual(["info", "info"]);
  });
});

describe("still a break: the live default in a migrations folder", () => {
  const init = "CREATE TABLE settings (\n  id SERIAL PRIMARY KEY,\n  model TEXT NOT NULL DEFAULT 'gpt-4o',\n  summary_model TEXT DEFAULT 'gpt-4o-mini'\n);\nINSERT INTO settings (model) VALUES ('gpt-4o');\n";

  test("an older migration whose column default no later migration changes is the live default", () => {
    const { result } = run([
      ["db/migrations/001_init.sql", init],
      ["db/migrations/002_summary.sql", "ALTER TABLE settings ALTER COLUMN summary_model SET DEFAULT 'gpt-4.1';\n"],
      ["db/migrations/003_users.sql", "ALTER TABLE users ADD COLUMN name TEXT;\n"],
    ]);
    expect(sev(result.findings)).toEqual([
      [3, "gpt-4o", "breaks"],
      [4, "gpt-4o-mini", "info"],
      [6, "gpt-4o", "info"],
      [1, "gpt-4.1", "breaks"],
    ]);
    const live = models(result.findings).find((f) => f.line === 3)!;
    expect(live.message).not.toContain("history");
  });

  test("a later migration that sets the default again makes the older one history", () => {
    const { result } = run([
      ["supabase/migrations/20240101_init.sql", init],
      ["supabase/migrations/20240301_model.sql", "ALTER TABLE public.settings ALTER COLUMN model SET DEFAULT 'gpt-6-luna';\nALTER TABLE settings ALTER COLUMN summary_model DROP DEFAULT;\n"],
      ["supabase/migrations/20240401_x.sql", "SELECT 1;\n"],
    ]);
    expect(sev(result.findings)).toEqual([
      [3, "gpt-4o", "info"],
      [4, "gpt-4o-mini", "info"],
      [6, "gpt-4o", "info"],
    ]);
  });

  test("raw SQL in a Python migration and in an app's migration helper", () => {
    const helper =
      'def _migration_7(conn):\n    with conn.cursor() as cur:\n        cur.execute(\n            """\n            CREATE TABLE IF NOT EXISTS llm_settings (\n                id SERIAL PRIMARY KEY,\n                model VARCHAR(100) NOT NULL DEFAULT \'gpt-4o-mini\',\n                parallel_tool_calls BOOLEAN DEFAULT TRUE,\n                reasoning_effort VARCHAR(20) DEFAULT \'medium\',\n                updated_at TIMESTAMPTZ DEFAULT NOW()\n            )\n            """\n        )\n';
    const { result } = run([
      ["app/migrations/0001_init.py", 'def upgrade():\n    op.execute("ALTER TABLE settings ALTER COLUMN model SET DEFAULT \'gpt-4o\'")\n'],
      ["app/migrations/0002_x.py", "def upgrade():\n    pass\n"],
      ["utils/db_migrations.py", helper],
    ]);
    expect(sevOf(result.findings, "app/migrations/0001_init.py")).toEqual([[2, "gpt-4o", "breaks"]]);
    expect(sevOf(result.findings, "utils/db_migrations.py")).toEqual([[7, "gpt-4o-mini", "breaks"]]);
  });
});

describe("report rows the re-scan turned to info", () => {
  test("R013: a list of (model, provider) pairs that a loop sends to a call breaks", () => {
    const py =
      'async def main():\n    tests = [\n        ("gemini-3.6-flash", "Gemini"),\n        ("gpt-4o-mini", "OpenAI"),\n    ]\n    for model_name, test_name in tests:\n        await test_model(llm, model_name, test_name)\n';
    const js = 'const tests = [["gpt-4o-mini", "OpenAI"], ["gpt-4.1", "OpenAI"]];\nfor (const [modelName, label] of tests) {\n  await testModel(llm, modelName, label);\n}\n';
    const { result } = run([
      ["example.py", py],
      ["example.ts", js],
    ]);
    // gemini-3.6-flash has only a Vertex AI date, and nothing here shows Vertex: a note, whatever the line is.
    expect(sevOf(result.findings, "example.py")).toEqual([
      [3, "gemini-3.6-flash", "info"],
      [4, "gpt-4o-mini", "breaks"],
    ]);
    expect(models(result.findings).find((f) => f.match === "gemini-3.6-flash")!.message).toContain("Vertex");
    expect(sevOf(result.findings, "example.ts")).toEqual([
      [1, "gpt-4o-mini", "breaks"],
      [1, "gpt-4.1", "breaks"],
    ]);
  });

  test("R013 guard: a choices list a loop turns into form options stays a catalog", () => {
    const py = 'MODEL_CHOICES = [("gpt-4o", "GPT-4o"), ("gpt-4o-mini", "GPT-4o mini")]\nfor value, label in MODEL_CHOICES:\n    options.append(Option(value, label))\n';
    const { result } = run([["forms.py", py]]);
    expect(models(result.findings).map((f) => f.severity)).toEqual(["info", "info"]);
  });

  test("R080: DEFAULT_TIERS, a dict of default fallback lists, breaks", () => {
    const py =
      'DEFAULT_TIERS: dict[str, list[str]] = {\n    "cheap": [\n        "groq:qwen/qwen3.8-27b",\n        "openai:gpt-4o-mini",\n    ],\n    "reasoning": [\n        "openai:gpt-4o",\n        "mistral:mistral-large-latest",\n    ],\n}\n\ndef routing(tiers):\n    return {t: tiers.get(t, DEFAULT_TIERS[t]) for t in DEFAULT_TIERS}\n';
    const { result } = run([["backend/ai/llm_config.py", py]]);
    expect(sev(result.findings)).toEqual([
      [4, "gpt-4o-mini", "breaks"],
      [7, "gpt-4o", "breaks"],
    ]);
  });

  test("R041, R048, R075, R078: catalogs, option lists and allow lists stay info", () => {
    const { result } = run([
      ["core/llm/catalog_seed.py", 'MODEL_TO_PROVIDER: dict[str, str] = {\n    "gpt-4o": "openai",\n    "gpt-4.1": "openai",\n    "claude-3-haiku-20240307": "anthropic",\n}\n'],
      ["src/pages/Settings.jsx", "const MODEL_OPTIONS = [\n  { value: 'gpt-4o-mini', label: tr('cheapest') },\n  { value: 'gpt-4o', label: tr('smarter') }\n];\n"],
      ["server.js", 'const models = [ "o3-mini", "gpt-4o", "gpt-4.1"];\nfunction checkIncludes(arr, text) { for (let i = 0; i < arr.length; i++) if (text === arr[i]) return true; return false; }\nif (!checkIncludes(models, req.body.model)) res.send("no");\n'],
      ["src/config/providerCatalog.json", '{"providers": [{"id": "openai", "models": [{"id": "gpt-4.1-mini", "name": "GPT-4.1 Mini", "legacy": true}]}]}\n'],
    ]);
    const bad = models(result.findings).filter((f) => f.severity !== "info" && !/claude-3-haiku|o3-mini/.test(f.match));
    expect(bad).toEqual([]);
  });
});

describe("the new rules keep fixes idempotent", () => {
  test("fix twice gives no edits the second time", () => {
    const files: Array<[string, string]> = [
      ["package.json", '{ "dependencies": { "ai": "^6.0.0" } }\n'],
      ["a.ts", "import { openai } from '@ai-sdk/openai';\nawait generateText({ model: openai('gpt-4o'), providerOptions: { openai: { reasoningEffort: 'none' } }, prompt });\n"],
      ["b.py", 'MODELS = ["gpt-4o", "gpt-4.1-mini"]\nm = MODELS[0]\nclient.chat.completions.create(model="gpt-4o", messages=[])\n'],
    ];
    const first = run(files);
    const after = applyEdits(first.vf, first.plan.edits);
    expect(first.plan.edits.length).toBeGreaterThan(0);
    const second = run(after.map((f) => [f.path, f.content] as [string, string]));
    expect(second.plan.edits).toEqual([]);
  });
});

describe("follow-ups from the before and after scan of 25 public repos", () => {
  test("still a break: the provider package decides; ai 5 with @ai-sdk/openai 1 still calls Chat Completions", () => {
    const content = "import { openai } from '@ai-sdk/openai';\nconst r = streamText({ model: openai('gpt-4o'), messages, tools: { a } });\n";
    const { result } = run([
      ["examples/demo/package.json", '{ "dependencies": { "ai": "^5.0.52", "@ai-sdk/openai": "^1.1.15" } }\n'],
      ["examples/demo/route.ts", content],
    ]);
    expect(result.findings.filter((f) => f.ruleId === "chat-tools-needs-effort-none").length).toBe(1);
  });

  test("still a break: an options object passed to initChatModel, and prepareStep settings, carry request parameters", () => {
    const init = run([["a.ts", 'const m = await initChatModel("gpt-4o", {\n  modelProvider: "openai",\n  temperature: 0,\n});\n']]);
    expect(init.result.findings.filter((f) => f.ruleId === "param-temperature").length).toBe(1);
    const step = run([
      ["package.json", '{ "dependencies": { "ai": "^6.0.0", "@ai-sdk/openai": "^3.0.0" } }\n'],
      ["b.ts", "await generateText({\n  model: openai('gpt-4.1-mini'),\n  prompt,\n  prepareStep: ({ stepNumber }) => {\n    return { temperature: 0 };\n  },\n});\n"],
    ]);
    expect(step.result.findings.filter((f) => f.ruleId === "param-temperature").map((f) => f.line)).toEqual([5]);
  });

  test("still a break: AI SDK logprobs on a Responses model", () => {
    const { result } = run([
      ["package.json", '{ "dependencies": { "ai": "^6.0.0", "@ai-sdk/openai": "^3.0.0" } }\n'],
      ["a.ts", "await generateText({\n  model: openai('gpt-4.1-mini'),\n  prompt,\n  providerOptions: { openai: { logprobs: 2 } },\n});\n"],
    ]);
    expect(result.findings.filter((f) => f.ruleId === "param-logprobs").map((f) => f.line)).toEqual([4]);
  });

  test("a default catalog (models offered when none are configured) stays a list of names", () => {
    const { result } = run([
      ["config.ts", "export const defaultModels = {\n  google: [\n    'gemini-3.7-flash',\n    'gemini-3.8-flash',\n  ],\n};\nexport const defaultVertexModels: string[] = [\n  'gpt-4o',\n  'gpt-4.1',\n];\n"],
    ]);
    expect(models(result.findings).filter((f) => f.severity === "breaks")).toEqual([]);
  });
});

describe("R3-13 follow-up: an AI SDK model made outside a generateText call", () => {
  test("its step names providerOptions.openai.reasoningEffort, never reasoning_effort", () => {
    const { plan } = run([["a.ts", "import { openai } from '@ai-sdk/openai';\nconst model = openai.chat('gpt-4.1-mini');\n"]]);
    const msgs = plan.manual.map((m) => m.message);
    expect(msgs.length).toBeGreaterThan(0);
    expect(msgs.some((m) => m.includes("reasoningEffort"))).toBe(true);
    expect(msgs.some((m) => m.includes("reasoning_effort"))).toBe(false);
  });
});

describe("SQL in code strings: seed rows", () => {
  test("a multi-row INSERT of known models is a catalog seed; a one-row settings seed is a default", () => {
    const content =
      'cur.execute("""\n    INSERT INTO models (name, provider) VALUES\n        (\'gpt-4o\', \'openai\'),\n        (\'gpt-4.1\', \'openai\')\n""")\ncur.execute("INSERT INTO llm_settings (model, effort) VALUES (\'gpt-4o-mini\', \'medium\')")\n';
    const { result } = run([["app/seed_db.py", content]]);
    expect(sev(result.findings)).toEqual([
      [3, "gpt-4o", "info"],
      [4, "gpt-4.1", "info"],
      [6, "gpt-4o-mini", "breaks"],
    ]);
  });
});
