// Reproductions from the third-pass audit (famous public AI repos). Each block starts from the auditor's snippet.
// Real dataset, today 22 Dec 2026, so dates and replacements are the shipped ones.
import { describe, expect, test } from "vitest";
import { type Finding, type VirtualFile, binaryExtension, classifyPath, planFixes, skipReason } from "../src/index.js";
import { scanCountingChecks as scan } from "./unproven.js";

const TODAY = "2026-12-22";
const run = (files: Array<[string, string]>) => {
  const vf: VirtualFile[] = files.map(([path, content]) => ({ path, content }));
  const result = scan(vf, { today: TODAY });
  return { vf, result, plan: planFixes(vf, result, { today: TODAY }) };
};
const models = (fs: Finding[]) => fs.filter((f) => f.ruleId === "model-id" || f.ruleId === "fine-tune-id");
const breaking = (fs: Finding[]) => fs.filter((f) => f.severity === "breaks");
const brief = (fs: Finding[]) => fs.map((f) => [f.line, f.match, f.severity]);

describe("I1 and AJ1: tests that do not call the live API are not breaks", () => {
  test("a mocked Python test is info, sets no headline and gets no manual step", () => {
    const { result, plan } = run([
      ["tests/test_speech.py", 'def test_create(client):\n    client.audio.speech.create(input="input", model="gpt-4o-mini-tts", voice="alloy")\n'],
    ]);
    expect(brief(result.findings)).toEqual([[2, "gpt-4o-mini-tts", "info"]]);
    expect(result.findings[0]).toMatchObject({ context: "test", eventId: "openai-2027-01-06-gpt-4o-mini-tts" });
    expect(result.findings[0]!.message).toMatch(/test/);
    expect(result.earliest).toBeUndefined();
    expect(plan.manual).toEqual([]);
  });

  test("a vitest file with vi.fn is info", () => {
    const { result } = run([
      ["src/chat.test.ts", "const fetch = vi.fn();\nit('sends', async () => {\n  await client.chat.completions.create({ model: 'gpt-4o', messages: [] });\n});\n"],
    ]);
    expect(brief(models(result.findings))).toEqual([[3, "gpt-4o", "info"]]);
  });

  test("type tests, snapshots, fixtures and seed files are tests", () => {
    const { result } = run([
      ["src/agent.test-d.ts", "const m = 'gpt-4o';\n"],
      ["src/__snapshots__/a.snap", 'exports[`x`] = `"gpt-4o"`;\n'],
      ["src/__fixtures__/req.ts", "export const m = 'gpt-4o';\n"],
      ["src/__testfixtures__/req.ts", "export const m = 'gpt-4o';\n"],
      ["environment_tests/zod/src/test.ts", "const m = 'gpt-4o';\n"],
    ]);
    expect(models(result.findings).map((f) => [f.file, f.context, f.severity])).toEqual([
      ["environment_tests/zod/src/test.ts", "test", "info"],
      ["src/__fixtures__/req.ts", "test", "info"],
      ["src/__snapshots__/a.snap", "test", "info"],
      ["src/__testfixtures__/req.ts", "test", "info"],
      ["src/agent.test-d.ts", "test", "info"],
    ]);
  });

  test("a test that skips without an API key is live: it still breaks", () => {
    const content =
      'import os, pytest\n@pytest.mark.skipif(not os.environ.get("OPENAI_API_KEY"), reason="needs a key")\ndef test_live(client):\n    client.chat.completions.create(model="gpt-4o", messages=[])\n';
    const { result, plan } = run([["tests/test_live.py", content]]);
    expect(brief(models(result.findings))).toEqual([[4, "gpt-4o", "breaks"]]);
    expect(plan.edits).toEqual([]);
    expect(plan.manual.map((m) => m.ruleId)).toEqual(["test-data"]);
  });

  test("type tests in a live folder only compile, so they are not live", () => {
    const { result } = run([
      ["ecosystem-tests/node-ts-esm-web/types-test.ts", "const r = await client.chat.completions.create({ model: 'gpt-4o', messages: [] });\n"],
      ["ecosystem-tests/node-ts-cjs-auto/moduleResolution/nodenext/type-tests.ts", "const m = 'gpt-4o';\n"],
    ]);
    expect(models(result.findings).map((f) => f.severity)).toEqual(["info", "info"]);
  });

  test("an integration folder, an .int.test file and ecosystem-tests are live", () => {
    const call = "await client.chat.completions.create({ model: 'gpt-4o', messages: [] });\n";
    const { result } = run([
      ["tests/integration/chat.test.ts", call],
      ["src/chat.int.test.ts", call],
      ["ecosystem-tests/bun/openai.test.ts", call],
    ]);
    expect(models(result.findings).map((f) => f.severity)).toEqual(["breaks", "breaks", "breaks"]);
  });

  test("a test that reads a real key from the environment and has no mocks is live", () => {
    const live = 'import os\nfrom openai import OpenAI\nclient = OpenAI(api_key=os.environ["OPENAI_API_KEY"])\ndef test_x():\n    client.chat.completions.create(model="gpt-4o", messages=[])\n';
    const mocked = live.replace("def test_x", "@respx.mock\ndef test_x");
    expect(breaking(run([["tests/test_a.py", live]]).result.findings)).toHaveLength(1);
    expect(breaking(run([["tests/test_a.py", mocked]]).result.findings)).toHaveLength(0);
  });

  test("a live test gets one manual step per file, not one per line", () => {
    const content =
      '@pytest.mark.skipif("OPENAI_API_KEY" not in os.environ, reason="key")\ndef test_a(c):\n    c.chat.completions.create(model="gpt-4o", messages=[])\n    c.chat.completions.create(model="gpt-4.1", messages=[])\n';
    const { plan } = run([["tests/test_live.py", content]]);
    expect(plan.manual).toHaveLength(1);
  });

  test("endpoint findings in mocked tests are info too", () => {
    const { result } = run([["tests/test_audio.py", 'def test_t(client):\n    client.audio.translations.create(file=f, model="whisper-1")\n']]);
    expect(breaking(result.findings)).toEqual([]);
    expect(result.findings.length).toBeGreaterThan(0);
  });
});

describe("I2: recorded HTTP cassettes", () => {
  const cassette = `interactions:
- request:
    body: '{"messages":[{"role":"user","content":"hi"}],"model":"gpt-4o-mini"}'
    uri: https://api.openai.com/v1/chat/completions
  response:
    body:
      string: '{"id":"chatcmpl-1","object":"chat.completion","model":"gpt-4o-mini-2024-07-18","choices":[]}'
`;
  test("a cassette under tests is info with a recording message and no steps", () => {
    const { result, plan } = run([["tests/cassettes/test_basic.yaml", cassette]]);
    expect(brief(result.findings)).toEqual([
      [3, "gpt-4o-mini", "info"],
      [7, "gpt-4o-mini-2024-07-18", "info"],
    ]);
    for (const f of result.findings) expect(f.message).toMatch(/recorded/);
    expect(plan.manual).toEqual([]);
  });

  test("a cassette outside a test folder, found by its shape, is a recording too", () => {
    const { result } = run([["vcr/basic.yaml", cassette]]);
    expect(result.findings.map((f) => f.severity)).toEqual(["info", "info"]);
    expect(result.findings[0]!.message).toMatch(/recorded/);
  });
});

describe("I3 and AJ3: lists, maps and catalogs of known models", () => {
  test("auditor snippet: the list and the metadata map are info like the Literal", () => {
    const content = `from typing import Literal, TypeAlias
OpenAIModels: TypeAlias = Literal[
    "gpt-4.1",
]
OPENAI_MODELS: list[OpenAIModels] = [
    "gpt-4.1",
]
_PROFILES = {
    "gpt-4o-mini": {
        "name": "GPT-4o mini",
        "status": "deprecated",
    },
}
`;
    const { result, plan } = run([["models.py", content]]);
    expect(brief(result.findings)).toEqual([
      [3, "gpt-4.1", "info"],
      [6, "gpt-4.1", "info"],
      [9, "gpt-4o-mini", "info"],
    ]);
    expect(plan.manual).toEqual([]);
  });

  test("lists of several model IDs with no call around them are info; settings stay breaking", () => {
    const content = `MODELS = {"openai": ["gpt-4o", "gpt-4o-mini", "gpt-4.1"]}
SUPPORTED = ("gpt-4o", "gpt-4.1")
DEFAULT_MODEL = "gpt-4o"
resp = litellm.completion(model="gpt-4.1", fallbacks=["gpt-4o", "gpt-4o-mini"], messages=m)
`;
    const { result } = run([["consts.py", content]]);
    expect(models(result.findings).map((f) => [f.line, f.severity])).toEqual([
      [1, "info"],
      [1, "info"],
      [1, "info"],
      [2, "info"],
      [2, "info"],
      [3, "breaks"],
      [4, "breaks"],
      [4, "breaks"],
      [4, "breaks"],
    ]);
  });

  test("alias maps, model-to-provider maps and enum members are info", () => {
    const content = `RETIRED_ALIASES = {"gpt-4o-latest": "gpt-4o", "chatgpt-4o": "gpt-4o-2024-08-06"}
PROVIDERS = {"gpt-4o": "openai"}
ROLES = {"chat": "gpt-4o"}
class ModelName(str, enum.Enum):
    GPT4_O = "gpt-4o"
`;
    const { result } = run([["aliases.py", content]]);
    expect(models(result.findings).map((f) => [f.line, f.match, f.severity])).toEqual([
      [1, "gpt-4o", "info"],
      [1, "gpt-4o-2024-08-06", "info"],
      [2, "gpt-4o", "info"],
      [3, "gpt-4o", "breaks"],
      [5, "gpt-4o", "info"],
    ]);
  });

  test("TS catalogs, option lists and string-valued tables (AJ3 snippet)", () => {
    const content = `export const catalog = { 'codestral-latest': { documented: false, image: 'unknown', reasoningEfforts: [] } };
const opts = [{ label: 'gpt-4.1', name: 'gpt-4.1' }];
const cutoff = { 'claude-opus-4-5': '2025-05' };
export enum Model { Gpt4o = "gpt-4o" }
`;
    const { result } = run([["cat.ts", content]]);
    // one finding per model per line: label and name of one option count once
    expect(models(result.findings).map((f) => [f.line, f.match, f.severity])).toEqual([
      [1, "codestral-latest", "info"],
      [2, "gpt-4.1", "info"],
      [3, "claude-opus-4-5", "info"],
      [4, "gpt-4o", "info"],
    ]);
  });

  test("an id next to a display name is a catalog entry", () => {
    const { result } = run([["models.ts", 'export const list = [{ id: "gpt-4o", name: "GPT-4o" }];\n']]);
    expect(brief(models(result.findings))).toEqual([[1, "gpt-4o", "info"]]);
  });

  test("a catalog call with metadata keywords is info (CatalogModel(slug=...))", () => {
    const content = 'MODELS = [\n    CatalogModel(slug="gpt-4o", display_name="GPT-4o", context_window=128000, input_price=2.5),\n]\n';
    const { result } = run([["catalog.py", content]]);
    expect(brief(models(result.findings))).toEqual([[2, "gpt-4o", "info"]]);
  });

  test("YAML model records keyed by name are info; model settings inside them still break", () => {
    const content = "- name: gpt-4o-2024-08-06\n  edit_format: diff\n  weak_model_name: gpt-4o-mini\n  use_repo_map: true\n";
    const { result } = run([["resources/model-settings.yml", content]]);
    expect(brief(models(result.findings))).toEqual([
      [1, "gpt-4o-2024-08-06", "info"],
      [3, "gpt-4o-mini", "breaks"],
    ]);
  });

  test("JSON and YAML object keys are table keys", () => {
    const { result } = run([
      ["agent.json", '{\n  "llm_map": {\n    "gpt-4o": "openai"\n  }\n}\n'],
      ["limits.yaml", "limits:\n  gpt-4o:\n    rpm: 500\n"],
    ]);
    expect(models(result.findings).map((f) => [f.file, f.severity])).toEqual([
      ["agent.json", "info"],
      ["limits.yaml", "info"],
    ]);
  });
});

describe("I4 and AJ2: Azure dates apply only to lines that go to Azure", () => {
  test("auditor snippet: openai: is a non-Azure prefix and the replacement is never flagged", () => {
    const content = `_ANSWERS = {"azure": "llm='azure:<deployment>' with AZURE_OPENAI_ENDPOINT set."}
HINT = "a Pydantic AI model string such as llm='openai:gpt-6-luna'."
DEFAULT = "openai:gpt-4o"
`;
    const { result } = run([["legacy.py", content]]);
    expect(result.findings.map((f) => [f.line, f.eventId, f.severity])).toEqual([[3, "openai-2027-01-14-gpt-4o", "breaks"]]);
  });

  test("an Anthropic default beside an Azure branch gets no Azure Foundry date", () => {
    const content = `switch (provider) {
  case 'azure': return process.env.AZURE_OPENAI_MODEL;
  case 'anthropic': return process.env.ANTHROPIC_MODEL_PREF ?? 'claude-sonnet-4-6';
}
`;
    const { result } = run([["server/utils/agents/index.js", content]]);
    expect(result.findings.filter((f) => f.eventId.startsWith("azure-openai"))).toEqual([]);
  });

  test("gpt-6-luna in a config file that only mentions an Azure variable is not a finding", () => {
    const content = "EMBEDDING_AZURE_OPENAI_BASE_URL = os.getenv('X','')\nDECISIONS_MODEL = os.getenv('DECISIONS_MODEL', 'gpt-6-luna')\n";
    expect(run([["backend/config.py", content]]).result.findings).toEqual([]);
  });

  test("code that builds an Azure client still gets Azure dates and no edit", () => {
    const content = 'from openai import AzureOpenAI\nclient = AzureOpenAI(azure_endpoint=E, api_version="2024-10-21")\nclient.chat.completions.create(model="gpt-4o", messages=m)\n';
    const { result, plan } = run([["app/azure_chat.py", content]]);
    expect(models(result.findings).map((f) => f.eventId)).toEqual(["azure-openai-2027-01-14-gpt-4o"]);
    expect(plan.edits).toEqual([]);
    expect(plan.manual).toHaveLength(1);
  });

  test("a YAML block for another provider beside an Azure section gets that provider's date", () => {
    const content = `endpoints:
  azureOpenAI:
    groups:
      - group: east
        models:
          gpt-4o:
            deploymentName: gpt-4o
  custom:
    - name: anthropic
      baseURL: https://api.anthropic.com/v1
      models:
        default: ["claude-sonnet-4-6"]
`;
    const { result } = run([["librechat.yaml", content]]);
    expect(result.findings.filter((f) => f.match === "claude-sonnet-4-6")).toEqual([]);
    expect(result.findings.find((f) => f.line === 7)?.eventId).toBe("azure-openai-2027-01-14-gpt-4o");
  });

  test("files that use both clients get one finding per line, with the note in its message", () => {
    const content =
      'from openai import OpenAI, AzureOpenAI\na = OpenAI()\nb = AzureOpenAI(azure_endpoint=E)\nMODEL = "gpt-4o"\n';
    const { result } = run([["app/mixed.py", content]]);
    expect(result.findings.map((f) => f.ruleId)).toEqual(["model-id"]);
    expect(result.findings[0]!.message).toMatch(/both OpenAI and Azure OpenAI/);
  });

  test("a model only Azure lists, on a line not proven to be Azure, never breaks", () => {
    const content = 'from openai import OpenAI, AzureOpenAI\na = OpenAI()\nb = AzureOpenAI(azure_endpoint=E)\nFALLBACK = "gpt-6-luna"\n';
    const { result } = run([["app/mixed.py", content]]);
    expect(breaking(result.findings)).toEqual([]);
  });
});

describe("I5: the fixer adds reasoning effort only to real requests", () => {
  test("a typed TS state object is not edited", () => {
    const content = `interface PromptType { name: string; model: string | null; messages: { role: string; content: string }[] }
const initial = (): PromptType => ({
  name: "New prompt",
  model: "gpt-4o",
  messages: [{ role: "user", content: "Enter task" }],
});
`;
    const { plan } = run([["view.tsx", content]]);
    expect(plan.edits).toEqual([]);
    expect(plan.manual).toHaveLength(1);
  });

  test("a sample log payload in a .json file is not edited", () => {
    const { plan } = run([
      ["payload.json", '{"id":"chatcmpl-1","response_time":1.79,"model":"gpt-4o","messages":[{"role":"user","content":"hi"}]}\n'],
    ]);
    expect(plan.edits).toEqual([]);
  });

  test("a dict with response-only keys in Python is not edited", () => {
    const content = 'ROW = {"id": "x", "response_time": 1.2, "model": "gpt-4o", "messages": [], "usage_tokens": 3}\nrequests.post("https://api.openai.com/v1/chat/completions", json=ROW)\n';
    expect(run([["golden.py", content]]).plan.edits).toEqual([]);
  });

  test("a raw body posted to an OpenAI path is still fixed", () => {
    const content =
      'import requests\nr = requests.post("https://api.openai.com/v1/chat/completions", json={"model": "gpt-4o", "messages": msgs})\n';
    const { plan } = run([["raw.py", content]]);
    expect(plan.edits.map((e) => e.newText)).toEqual(["gpt-6-luna", ' "reasoning_effort": "none",']);
  });

  test("a body object with no sign of an OpenAI request is not edited", () => {
    const content = 'const draft = { model: "gpt-4o", messages: [] };\nsave(draft);\n';
    expect(run([["store.ts", content]]).plan.edits).toEqual([]);
  });

  test("SDK calls are still fixed", () => {
    const content = 'client.chat.completions.create(model="gpt-4o", messages=m)\n';
    expect(run([["sdk.py", content]]).plan.edits.length).toBe(2);
  });
});

describe("I7: Go and Rust tests", () => {
  test("a Rust #[cfg(test)] module and a Go _test.go file are test context", () => {
    const rs = `pub fn build() -> String { String::new() }
#[cfg(test)]
mod tests {
    #[test]
    fn body() { let model = "gpt-4o".to_string(); assert_eq!(model, "gpt-4o"); }
}
pub const MODEL: &str = "gpt-4o";
`;
    const { result } = run([
      ["src/images.rs", rs],
      ["resource_test.go", '  cfg := map[string]interface{}{"default_model": "gpt-4o"}\n'],
    ]);
    expect(models(result.findings).map((f) => [f.file, f.line, f.context, f.severity])).toEqual([
      ["resource_test.go", 1, "test", "info"],
      ["src/images.rs", 5, "test", "info"],
      ["src/images.rs", 7, "code", "breaks"],
    ]);
  });

  test("rstest cases, _tests.rs and src/tests.rs are tests", () => {
    const rs = '#[rstest]\n#[case("gpt-4o")]\nfn ok(#[case] m: &str) { run(m) }\n';
    const { result } = run([
      ["src/health.rs", rs],
      ["src/config/edit_tests.rs", 'let m = "gpt-4o";\n'],
      ["ext/image/src/tests.rs", 'let m = "gpt-4o";\n'],
      ["src/x_test.rs", 'let m = "gpt-4o";\n'],
    ]);
    expect(models(result.findings).map((f) => [f.file, f.context])).toEqual([
      ["ext/image/src/tests.rs", "test"],
      ["src/config/edit_tests.rs", "test"],
      ["src/health.rs", "test"],
      ["src/x_test.rs", "test"],
    ]);
  });
});

describe("I8 and I9: generated reports, logs and leaderboards are data", () => {
  test("a model name in backticks inside a markdown report string in JSON is info", () => {
    const content = '{\n  "baseline": {\n    "report": "# Brief\\n\\n- `gpt-4.1` is a strong general model.\\n"\n  }\n}\n';
    const { result } = run([["results.json", content]]);
    expect(brief(result.findings)).toEqual([[3, "gpt-4.1", "info"]]);
  });

  test(".jsonl eval logs and files under logs/ are data", () => {
    const { result } = run([
      ["evals/logs/eval_n3.jsonl", '{"model": "gpt-4.1", "score": 1}\n'],
      ["run/logs/run.json", '{"model": "gpt-4o"}\n'],
    ]);
    expect(result.findings.map((f) => f.severity)).toEqual(["info", "info"]);
  });

  test("a Batch API input file is still a request file", () => {
    const content = '{"custom_id": "1", "method": "POST", "url": "/v1/chat/completions", "body": {"model": "gpt-4o", "messages": []}}\n';
    const { result } = run([["batch/input.jsonl", content]]);
    expect(result.findings.map((f) => f.severity)).toEqual(["breaks"]);
  });

  test("Jekyll _data leaderboards are data, never the headline", () => {
    const content = "- dirname: 2024-07-18-run\n  model: gpt-4o-mini\n  pass_rate_1: 55.6\n  command: aider --model gpt-4o-mini\n";
    const { result, plan } = run([["aider/website/_data/leaderboard.yml", content]]);
    expect(brief(result.findings)).toEqual([
      [2, "gpt-4o-mini", "info"],
      [4, "gpt-4o-mini", "info"],
    ]);
    expect(result.earliest).toBeUndefined();
    expect(plan.manual).toEqual([]);
  });

  test("a YAML result record is data even outside a data folder", () => {
    const content = "- dirname: run\n  model: gpt-4o-mini\n  pass_rate_1: 55.6\n  test_cases: 133\n";
    expect(run([["bench/runs.yml", content]]).result.findings.map((f) => f.severity)).toEqual(["info"]);
  });
});

describe("I10 and AJ4: name checks, regex patterns, tokenizer fallbacks and price rows", () => {
  test("auditor snippet: == check, raw regex and tuple price row are info", () => {
    const content = `class Client:
    def check(self):
        if self.model_name and self.model_name == "gpt-4o":
            pass
FALLBACK = [
    r"(^|[/:.])gpt-4o($|[-/:])",
]
_PRICES = (
    (("gpt-4.1-mini",), 0.4, 1.6),
)
`;
    const { result } = run([["client.py", content]]);
    expect(brief(result.findings)).toEqual([
      [3, "gpt-4o", "info"],
      [6, "gpt-4o", "info"],
      [9, "gpt-4.1-mini", "info"],
    ]);
  });

  test("JS ===, !==, reversed comparisons and case labels are name checks", () => {
    const content = `if (model === 'gpt-3.5-turbo-0301') { return 4; }
if ('gpt-4o' !== model) { return 1; }
switch (model) { case 'gpt-4o': return 128000; }
if (model.startsWith('gpt-4o')) {}
`;
    const { result } = run([["chk.ts", content]]);
    expect(result.findings.map((f) => [f.line, f.severity])).toEqual([
      [1, "info"],
      [2, "info"],
      [3, "info"],
      [4, "info"],
    ]);
  });

  test("Python membership in a tuple and a returned literal in a tokenizer helper are info", () => {
    const content = `if model in ("gpt-4o", "gpt-4o-mini"):
    pass
def _tokenizer_model(model):
    if model.startswith("o"):
        return "gpt-4o"
    return model
`;
    const { result } = run([["tok.py", content]]);
    expect(result.findings.map((f) => [f.line, f.severity])).toEqual([
      [1, "info"],
      [1, "info"],
      [5, "info"],
    ]);
  });
});

describe("I12 and AJ10 (core part): binary files are found before the size check", () => {
  test("a large file with a NUL byte early is binary, not too large", () => {
    const big = "ONNX\u0000" + "x".repeat(2 * 1024 * 1024);
    expect(skipReason("model5/maskgit_v52.onnx", big, {})).toBe("binary");
    expect(skipReason("assets/blob.dat", big, {})).toBe("binary");
  });

  test("callers that read from disk can tell binary files by extension first", () => {
    expect(["demo.mp4", "images/flowise.gif", "model5/maskgit_v52.onnx", "w.safetensors"].map(binaryExtension)).toEqual([true, true, true, true]);
    expect(binaryExtension("src/app.ts")).toBe(false);
  });
});

describe("path rules for tests (I7 and AJ1)", () => {
  test.each([
    ["resource_customer_test.go", "test"],
    ["src/config/edit_tests.rs", "test"],
    ["ext/image/src/tests.rs", "test"],
    ["src/x_test.rs", "test"],
    ["src/a.test.tsx", "test"],
    ["src/a.spec.ts", "test"],
    ["src/agent.test-d.ts", "test"],
    ["src/__snapshots__/a.ts.snap", "test"],
    ["ecosystem-tests/bun/openai.ts", "test"],
    ["api/unit_tests/core/x.py", "test"],
    ["supabase/seed.sql", "test"],
    ["db/seeds/users.sql", "test"],
    ["conftest.py", "test"],
    ["src/latest/model.py", "code"],
    ["src/contest.py", "code"],
    ["db/schema.sql", "code"],
  ])("%s is %s", (path, ctx) => {
    expect(classifyPath(path)).toBe(ctx);
  });
});

describe("I13: PRAW imports are a change to check, not a break", () => {
  test("the import and dependency rules of the Reddit event are severity changes", () => {
    const { result } = run([
      ["reddit.py", "import praw\nfrom praw.models import Comment, MoreComments, Submission\nreddit = praw.Reddit(client_id=CID, client_secret=SECRET)\n"],
      ["requirements.txt", "praw==7.8.1\n"],
    ]);
    const reddit = result.findings.filter((f) => f.eventId === "reddit-2027-01-12-data-api-unregistered");
    expect(reddit.map((f) => [f.file, f.line, f.severity])).toEqual([
      ["reddit.py", 1, "changes"],
      ["reddit.py", 2, "changes"],
      ["requirements.txt", 1, "changes"],
    ]);
  });

  test("a call to oauth.reddit.com stays a break", () => {
    const { result } = run([["r.py", 'URL = "https://oauth.reddit.com/api/v1/me"\n']]);
    expect(result.findings.map((f) => f.severity)).toEqual(["breaks"]);
  });
});

describe("AJ5: locale strings, sentences and generic IDs", () => {
  test("sentences are prose whatever the key, and locale folders are prose", () => {
    const { result } = run([
      ["locales/en/modelProvider.json", '{ "providerModels.item.modelConfig.id.placeholder": "Please enter the model ID, e.g., gpt-4o or claude-3.5-sonnet" }\n'],
      ["src/x.json", `{ "x": "Supports OpenAI's latest voice model gpt-4o-mini-tts." }\n`],
      ["changelog/v1.json", '{ "notes": "gpt-4o" }\n'],
    ]);
    expect(result.findings.map((f) => [f.file, f.severity])).toEqual([
      ["changelog/v1.json", "info"],
      ["locales/en/modelProvider.json", "info"],
      ["src/x.json", "info"],
    ]);
  });

  test("model-router is reported only in a clear model setting", () => {
    const content = 'const T = { providers: { azure_openai: {} }, "model-router": { title: "Model Routers" } };\n';
    expect(breaking(run([["common.js", content]]).result.findings)).toEqual([]);
    const az = "from openai import AzureOpenAI\nc = AzureOpenAI()\nROUTE = \"model-router\"\nc.chat.completions.create(model=\"model-router\", messages=m)\n";
    expect(run([["router.py", az]]).result.findings.map((f) => f.line)).toEqual([4]);
  });

  test("a model setting cue still makes a sentence-like value breaking", () => {
    const { result } = run([["run.py", 'CMD = "aider --model gpt-4o --yes"\n']]);
    expect(result.findings.map((f) => f.severity)).toEqual(["breaks"]);
  });
});

describe("AJ7: package.json scripts, comments in env-style files and generic IDs in paths", () => {
  test("package.json script names are not findings", () => {
    const { result } = run([["examples/ai-sdk/package.json", '{ "scripts": { "start:gpt-5": "node gpt-5.ts" } }\n']]);
    expect(result.findings).toEqual([]);
  });

  test("a # line in a .defaults file is a comment", () => {
    const { result } = run([["docker/envs/api-worker.defaults", "# Example: llm:langgenius/openai/openai:gpt-4o-mini\nLLM=openai:gpt-4o-mini\n"]]);
    expect(result.findings.map((f) => f.line)).toEqual([2]);
  });

  test("whisper inside a path or a _DIR variable is not a model", () => {
    const content = "AZURE_OPENAI_ENDPOINT=os.getenv('A')\nWHISPER_MODEL_DIR = os.getenv('W', f'{CACHE_DIR}/whisper/models')\nWHISPER_MODEL = os.getenv('M', 'whisper')\n";
    const { result } = run([["backend/config.py", content]]);
    expect(result.findings.map((f) => f.line)).toEqual([]);
  });
});

describe("AJ8: SQL seed data and old migrations", () => {
  test("seed.sql is test data and old migrations are history; the newest migration still counts", () => {
    const row = "INSERT INTO workspaces (name, default_model) VALUES ('Workspace 1', 'gpt-4o');\n";
    const alter = "ALTER TABLE workspaces ALTER COLUMN default_model SET DEFAULT 'gpt-4o';\n";
    const { result } = run([
      ["supabase/seed.sql", row],
      ["supabase/migrations/20240108234541_add_profiles.sql", alter],
      ["supabase/migrations/20250301000000_default_model.sql", alter],
    ]);
    expect(models(result.findings).map((f) => [f.file, f.context, f.severity])).toEqual([
      ["supabase/migrations/20240108234541_add_profiles.sql", "code", "info"],
      ["supabase/migrations/20250301000000_default_model.sql", "code", "breaks"],
      ["supabase/seed.sql", "test", "info"],
    ]);
  });
});

describe("AJ9: the SDK version step names the manifest that governs the edited file", () => {
  test("a pin in another workspace is not cited", () => {
    const files: Array<[string, string]> = [
      ["packages/a/package.json", '{ "dependencies": { "openai": "^7.65.0" } }\n'],
      ["packages/a/src/chat.ts", 'await client.chat.completions.create({ model: "gpt-4o", messages });\n'],
      ["packages/b/pnpm-lock.yaml", "packages:\n  /openai@4.20.0:\n    resolution: {}\n"],
    ];
    const { plan } = run(files);
    expect(plan.edits.length).toBe(2);
    expect(plan.manual.filter((m) => m.ruleId === "sdk-version")).toEqual([]);
  });

  test("the governing old pin is cited", () => {
    const files: Array<[string, string]> = [
      ["packages/a/package.json", '{ "dependencies": { "openai": "^7.65.0" } }\n'],
      ["packages/b/package.json", '{ "dependencies": { "openai": "4.20.0" } }\n'],
      ["packages/b/src/chat.ts", 'await client.chat.completions.create({ model: "gpt-4o", messages });\n'],
    ];
    const steps = run(files).plan.manual.filter((m) => m.ruleId === "sdk-version");
    expect(steps.map((m) => m.file)).toEqual(["packages/b/package.json"]);
  });
});

describe("guards: real settings stay breaking after the audit fixes", () => {
  test("a loop over a list of models still breaks, and its membership check is a name check", () => {
    const content = 'for m in ["gpt-4o", "gpt-4.1"]:\n    client.chat.completions.create(model=m, messages=x)\nif name in ["gpt-4o", "gpt-4.1"]:\n    pass\n';
    const { result } = run([["loop.py", content]]);
    expect(result.findings.map((f) => [f.line, f.severity])).toEqual([
      [1, "breaks"],
      [1, "breaks"],
      [3, "info"],
      [3, "info"],
    ]);
    expect(result.findings[2]!.message).toMatch(/check model names/);
  });

  test("a model setting next to a label in an object stays breaking", () => {
    const { result } = run([["cfg.ts", 'export const config = { model: "gpt-4o", label: "Main" };\n']]);
    expect(result.findings.map((f) => f.severity)).toEqual(["breaks"]);
  });

  test("a --model flag in a long JSON string stays breaking", () => {
    const cmd = `${"x ".repeat(110)}--model gpt-4o`;
    const { result } = run([["tasks.json", `{ "run": "${cmd}" }\n`]]);
    expect(result.findings.map((f) => f.severity)).toEqual(["breaks"]);
  });

  test("ChatOpenAI with an Azure base URL gets Azure dates; a plain one does not", () => {
    const az = 'llm = ChatOpenAI(model="gpt-4o", base_url="https://x.openai.azure.com/openai/v1")\n';
    const plain = 'llm = ChatOpenAI(model="gpt-4o")\n';
    expect(run([["a.py", az]]).result.findings.map((f) => f.eventId)).toEqual(["azure-openai-2027-01-14-gpt-4o"]);
    expect(run([["b.py", plain]]).result.findings.map((f) => f.eventId)).toEqual(["openai-2027-01-14-gpt-4o"]);
  });

  test("Django migrations: __init__.py is not a migration, so the numbered newest one still counts", () => {
    const row = 'field = models.CharField(default="gpt-4o", max_length=64)\n';
    const { result } = run([
      ["app/migrations/__init__.py", ""],
      ["app/migrations/0001_initial.py", row],
      ["app/migrations/0002_default.py", row],
    ]);
    expect(models(result.findings).map((f) => [f.file, f.severity])).toEqual([
      ["app/migrations/0001_initial.py", "info"],
      ["app/migrations/0002_default.py", "breaks"],
    ]);
  });

  test("Prisma keeps one folder per migration; Alembic revisions are all history", () => {
    const sql = "ALTER TABLE w ALTER COLUMN m SET DEFAULT 'gpt-4o';\n";
    const { result } = run([
      ["prisma/migrations/20240101_init/migration.sql", sql],
      ["prisma/migrations/20250101_default/migration.sql", sql],
      ["alembic/versions/ab12cd_add.py", 'op.add_column("w", sa.Column("m", server_default="gpt-4o"))\n'],
    ]);
    expect(models(result.findings).map((f) => [f.file, f.severity])).toEqual([
      ["alembic/versions/ab12cd_add.py", "info"],
      ["prisma/migrations/20240101_init/migration.sql", "info"],
      ["prisma/migrations/20250101_default/migration.sql", "breaks"],
    ]);
  });

  test("a Rust test that reads an API key and has no mocks is live", () => {
    const rs = '#[cfg(test)]\nmod tests {\n    #[tokio::test]\n    async fn live() { let key = std::env::var("OPENAI_API_KEY").unwrap(); call("gpt-4o", key).await; }\n}\n';
    const { result } = run([["src/client.rs", rs]]);
    expect(models(result.findings).map((f) => [f.context, f.severity])).toEqual([["test", "breaks"]]);
  });

  test("a != check is a name check", () => {
    expect(run([["a.py", 'if model != "gpt-4o":\n    pass\n']]).result.findings.map((f) => f.severity)).toEqual(["info"]);
  });

  test("the ScanResult headline carries the event's confidence", () => {
    const { result } = run([["a.py", 'client.chat.completions.create(model="gpt-4o", messages=m)\n']]);
    expect(result.earliest).toMatchObject({ eventId: "openai-2027-01-14-gpt-4o", confidence: "official" });
  });
});

describe("found on a re-scan of crewAI and openai-python with the fixed core", () => {
  test("each Python test is judged on its own: a key-gated test is live, recorded and mocked ones are not", () => {
    const content = `from unittest.mock import MagicMock, patch
import pytest

@pytest.mark.vcr()
def test_recorded():
    LLM(model="gpt-4o").call("hi")

def test_open_router():
    if not os.getenv("OPEN_ROUTER_API_KEY"):
        pytest.skip("OPEN_ROUTER_API_KEY not set; skipping test.")
    LLM(model="gpt-4o-mini").call("hi")

def test_mocked():
    with patch("litellm.completion") as m:
        LLM(model="gpt-4.1").call("hi")
`;
    const { result } = run([["lib/crewai/tests/test_llm.py", content]]);
    expect(models(result.findings).map((f) => [f.line, f.severity])).toEqual([
      [6, "info"],
      [11, "breaks"],
      [15, "info"],
    ]);
  });

  test("(id, label) pairs in a provider map are a catalog, and an azure branch does not make the others Azure", () => {
    const content = `_PROVIDER_MODELS: dict[str, list[tuple[str, str]]] = {
    "openai": [
        ("gpt-6-luna", "GPT-6 Luna"),
        ("gpt-4o", "GPT-4o"),
    ],
    "azure": [
        ("gpt-6-luna", "GPT-6 Luna"),
    ],
}
`;
    const { result } = run([["create_json_crew.py", content]]);
    expect(breaking(result.findings)).toEqual([]);
    expect(result.findings.filter((f) => f.eventId.startsWith("azure-openai") && f.line < 6)).toEqual([]);
  });

  test("a provider map sends each branch to its own provider", () => {
    const content = 'CONFIG = {\n    "openai": {"model": "gpt-4o"},\n    "azure": {"deployment": "x", "model": "gpt-4o"},\n}\n';
    const { result } = run([["providers.py", content]]);
    expect(models(result.findings).map((f) => [f.line, f.eventId])).toEqual([
      [2, "openai-2027-01-14-gpt-4o"],
      [3, "azure-openai-2027-01-14-gpt-4o"],
    ]);
  });

  test("examples, Annotated metadata, (model, limit) tables and help text are info", () => {
    const content = `class Spec(BaseModel):
    model: str = Field(description="Model identifier.", examples=["openai/gpt-4o-mini"])
    model_name: Annotated[Literal["gpt-4o"], "gpt-4.1"]
_LIMITS = [
    ("gpt-4o", 16384),
    ("gpt-4.1", 32768),
]
HELP = 'list of provider/model, e.g. "openai/gpt-4o-mini,anthropic/claude-haiku-4-5". '
`;
    const { result } = run([["spec.py", content]]);
    // "anthropic/claude-haiku-4-5" routes to Anthropic's API, where the model does not retire: Vertex AI's date does not
    // apply, so line 8 has one finding (wf4 round 1 changed this: the prefix names the route).
    expect(models(result.findings).map((f) => [f.line, f.severity])).toEqual([
      [2, "info"],
      [3, "info"],
      [3, "info"],
      [5, "info"],
      [6, "info"],
      [8, "info"],
    ]);
  });
});

describe("Python tests judged one by one (re-scan of crewAI)", () => {
  const content = `import os
import pytest

@pytest.mark.vcr()
@pytest.mark.parametrize(
    "model", ["gpt-4.1", "gpt-4.1-mini-2025-04-14"]
)
def test_gpt_4_1(model):
    LLM(model=model).call("hi")

@pytest.mark.vcr()
def test_streaming(
    schema, mock_emit
):
    llm = LLM(model="openai/gpt-4o", stream=True)

def test_constants():
    assert LLM._validate("gpt-4o", "azure") is True

def test_open_router():
    if not os.getenv("OPEN_ROUTER_API_KEY"):
        pytest.skip("OPEN_ROUTER_API_KEY not set")
    LLM(model="openrouter/gpt-4o-mini").call("hi")
`;
  test("a parametrize list in a recorded test, a multi-line signature and a plain test are not live", () => {
    const { result } = run([["tests/test_llm.py", content]]);
    expect(models(result.findings).map((f) => [f.line, f.severity])).toEqual([
      [6, "info"],
      [6, "info"],
      [15, "info"],
      [18, "info"],
      [23, "breaks"],
    ]);
  });
});

describe("sample text: examples and example constants (re-scan of crewAI)", () => {
  test("values inside examples, at any depth, and constants named as examples are info", () => {
    const content = `class Def(BaseModel):
    llm: Any = Field(examples=["gpt-4o-mini", {"model": "openai/gpt-4o-mini", "max_tokens": 4096}])
    agents: dict = Field(default_factory=dict, examples=[{"llm": "openai/gpt-4o-mini"}])
MODELS_EXAMPLE = '--models "openai/gpt-4o-mini,anthropic/claude-haiku-4-5"'
DEFAULT_MODEL = "gpt-4o-mini"
`;
    const { result } = run([["defs.py", content]]);
    // anthropic/claude-haiku-4-5 on line 4 routes to Anthropic, which does not retire it: no Vertex AI note (wf4 round 1).
    expect(models(result.findings).map((f) => [f.line, f.severity])).toEqual([
      [2, "info"],
      [3, "info"],
      [4, "info"],
      [5, "breaks"],
    ]);
  });

  test("a requires_* mark about a missing package does not make a test file live", () => {
    const content = 'requires_gemini = pytest.mark.skipif(not HAS_GEMINI, reason="google-genai not installed")\nPROVIDERS = [Provider(build=lambda: OpenAICompletion(model="gpt-4o", api_key="test-key"))]\n';
    expect(run([["tests/llms/test_contract.py", content]]).result.findings.map((f) => f.severity)).toEqual(["info"]);
  });
});
