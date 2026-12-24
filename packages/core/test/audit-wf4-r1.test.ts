// Reproductions from the wf4 round 1 audits (Python repos, JS repos, regressions). Each block starts from the
// auditor's repro, written as a failing test before the fix, and keeps a "still a break" guard for the nearest real
// break. Real dataset, today 22 Dec 2026.
import { describe, expect, test } from "vitest";
import { type Finding, type VirtualFile, classifyPath, planFixes, skipReason } from "../src/index.js";
import { scanCountingChecks as scan } from "./unproven.js";

const TODAY = "2026-12-22";
const run = (files: Array<[string, string]>) => {
  const vf: VirtualFile[] = files.map(([path, content]) => ({ path, content }));
  const result = scan(vf, { today: TODAY });
  return { vf, result, plan: planFixes(vf, result, { today: TODAY }) };
};
const models = (fs: Finding[]) => fs.filter((f) => f.ruleId === "model-id" || f.ruleId === "fine-tune-id");
const breaking = (fs: Finding[]) => fs.filter((f) => f.severity === "breaks");
const sev = (fs: Finding[]) => models(fs).map((f) => [f.line, f.match, f.severity]);
const sevOf = (files: Array<[string, string]>) => sev(run(files).result.findings);

// ---------------------------------------------------------------- file classification

describe("pyr1-prose-yaml: release notes and docs index YAML are text", () => {
  const note = [
    "---",
    "upgrade:",
    "  - |",
    "    The default OpenAI model has been changed from `gpt-4o-mini` to `gpt-6-luna` for `OpenAIChatGenerator`.",
    '    If you rely on the old default, set ``model="gpt-4o-mini"`` explicitly.',
    "features:",
    "  - |",
    "    Agents can now pause for a human. Example:",
    "",
    "    .. code:: python",
    "",
    '        agent = Agent(chat_generator=OpenAIChatGenerator(model="gpt-4.1"))',
    "",
  ].join("\n");
  const sitemap = [
    "blog/posts/caching.md:",
    "  keywords:",
    "  - prompt caching",
    "  - gpt-4o",
    "  summary: Prompt caching works automatically for models like gpt-4o and gpt-4o-mini",
    "    with prefix matching, requiring no code changes.",
    "",
  ].join("\n");

  test("auditor repro: reno notes and a sitemap give no breaks", () => {
    const { result, plan } = run([
      ["releasenotes/notes/change-default-model-0123456789abcdef.yaml", note],
      ["sitemap.yaml", sitemap],
    ]);
    expect(models(result.findings).length).toBeGreaterThan(0);
    expect(breaking(result.findings)).toEqual([]);
    expect(result.earliest).toBeUndefined();
    expect(plan.manual).toEqual([]);
  });

  test("a sentence in a block scalar is text; an error_message value is text", () => {
    const yaml = "steps:\n  notes: |\n    We moved from gpt-4o to a newer model last week.\n  error_message: 'The requested model gpt-4o was not found.'\n";
    expect(breaking(run([["ci/config.yaml", yaml]]).result.findings)).toEqual([]);
  });

  test("still a break: a model key, and a run block that passes --model", () => {
    const yaml = "model: gpt-4o\njobs:\n  eval:\n    steps:\n      - run: |\n          python eval.py --model gpt-4o-mini\n";
    expect(sevOf([["config.yaml", yaml]])).toEqual([
      [1, "gpt-4o", "breaks"],
      [6, "gpt-4o-mini", "breaks"],
    ]);
  });
});

describe("pyr1-probe-results-yaml: recorded error_message strings are text", () => {
  const yaml = [
    "provider: openai",
    "models:",
    "  tts-1:",
    "    owned_by: system",
    "    features:",
    "      responses_api:",
    "        status: error",
    "        error_message: 'Error code: 400 - {''error'': {''message'': \"The requested model, ''tts-1'' was not found.\", ''type'':",
    "          ''invalid_request_error'', ''param'': ''model''}}'",
    "",
  ].join("\n");
  test("auditor repro: no break, the model key stays a note", () => {
    const { result } = run([["scripts/model_features/data/openai.yaml", yaml]]);
    expect(sev(result.findings)).toEqual([
      [3, "tts-1", "info"],
      [8, "tts-1", "info"],
    ]);
  });
});

describe("pyr1-typechecking-files: a static type-check suite never sends a request", () => {
  const call = 'from mirascope import llm\n\ndef test_call():\n    expect_call(llm.call("openai/gpt-5-mini")(prompt))\n';
  test("auditor repro: python/typechecking/call.py is not a break", () => {
    expect(classifyPath("python/typechecking/call.py")).toBe("test");
    const { result } = run([["python/typechecking/call.py", call]]);
    expect(models(result.findings).length).toBe(1);
    expect(breaking(result.findings)).toEqual([]);
  });
  test("still a break: the same call in source code", () => {
    expect(sevOf([["python/mirascope/app.py", call.replace("def test_call", "def run_call")]])).toEqual([[4, "gpt-5-mini", "breaks"]]);
  });
});

describe("JS4-02-vitest-suffix and R3-10: test files by other names are tests", () => {
  const vt = 'import { vi } from "vitest";\nvi.mock("openai");\nconst llm = new OpenAI({ apiKey: "test", model: "gpt-4o" });\n';
  test("*.vitest.ts, vitest.setup.ts, test-utils/ and test-fixtures/ are test files", () => {
    for (const p of [
      "core/llm/OpenAI.vitest.ts",
      "vitest.setup.ts",
      "jest.setup.js",
      "core/llm/llms/test-utils/openai-test-utils.ts",
      "stores/_test-utils/index.ts",
      "extensions/cli/test-fixtures/model-switch.yaml",
    ]) {
      expect([p, classifyPath(p)]).toEqual([p, "test"]);
    }
    expect(breaking(run([["core/llm/OpenAI.vitest.ts", vt]]).result.findings)).toEqual([]);
  });
  test("smoke scripts stay code: they usually call the real API", () => {
    expect(classifyPath("scripts/telemetry-smoke.ts")).toBe("code");
  });
  test("still a break: the same line in core/llm/OpenAI.ts", () => {
    // vi.mock and an import from vitest make any file a test, whatever its name: the guard uses plain source code.
    const src = vt.replace(/^import .*\n/, "import { OpenAI } from \"openai\";\n").replace(/^vi\.mock.*\n/m, "\n");
    expect(sevOf([["core/llm/OpenAI.ts", src]])).toEqual([[3, "gpt-4o", "breaks"]]);
    expect(sevOf([["core/llm/OpenAI.ts", vt]])).toEqual([[3, "gpt-4o", "info"]]);
  });
});

describe("JS4-03-swift-xctest: Swift tests, regex patterns and preset lists", () => {
  const tests = 'import XCTest\nfinal class ClientTests: XCTestCase {\n    func testDefaultModel() {\n        let cfg = ClientConfig(modelId: "gpt-4o-mini-tts")\n    }\n}\n';
  const src = [
    "public enum Provider {",
    "    public var presetModels: [String] {",
    '        return ["gpt-4o-mini", "gpt-6-luna"]',
    "    }",
    '    public static let reasoningPattern = try! NSRegularExpression(pattern: #"^(?:o\\d|gpt-5(?!.*-chat))"#)',
    '    let client = Client(model: "gpt-4o-mini")',
    "}",
    "",
  ].join("\n");
  test("auditor repro: Tests/ files are tests, a regex and a preset list are notes", () => {
    expect(classifyPath("Tests/AppTests/ClientTests.swift")).toBe("test");
    expect(classifyPath("app/src/test/java/com/acme/ClientTest.java")).toBe("test");
    const { result } = run([
      ["Tests/AppTests/ClientTests.swift", tests],
      ["Sources/App/Client.swift", src],
    ]);
    expect(sev(result.findings)).toEqual([
      [3, "gpt-4o-mini", "info"],
      [5, "gpt-5", "info"],
      [6, "gpt-4o-mini", "breaks"],
      [4, "gpt-4o-mini-tts", "info"],
    ]);
  });
});

describe("JS4-04-storybook: stories and story data are not app code", () => {
  const story = 'export const Default = {\n  args: { initial: { provider: "openai", model: "gpt-4o-mini" } },\n};\n';
  test("*.stories.tsx and *-story-data.ts are test files", () => {
    expect(classifyPath("src/TaskHeader.stories.tsx")).toBe("test");
    expect(classifyPath("src/model-picker-story-data.ts")).toBe("test");
    expect(breaking(run([["src/TaskHeader.stories.tsx", story]]).result.findings)).toEqual([]);
  });
  test("still a break: the same object in a component", () => {
    expect(sevOf([["src/TaskHeader.tsx", story]])).toEqual([[2, "gpt-4o-mini", "breaks"]]);
  });
});

describe("I2: recorded LLM traffic in JSON is a recording", () => {
  const rec = '[\n  {\n    "request": {\n      "url": "https://api.openai.com/v1/responses",\n      "body": { "model": "gpt-4o-mini", "input": [] }\n    }\n  }\n]\n';
  const lc = '[\n  [["supervisor:1"],[{"kwargs":{"content":"hi"}},{"ls_provider":"openai","ls_model_name":"gpt-4o-mini"}]]\n]\n';
  test("auditor repro: __recordings__ and recorded_messages files are notes", () => {
    const { result } = run([
      ["packages/memory/__recordings__/weather.json", rec],
      ["libs/supervisor/resources/recorded_messages_supervisor.json", lc],
    ]);
    expect(models(result.findings).length).toBe(2);
    expect(breaking(result.findings)).toEqual([]);
  });
  test("still a break: the same body in a request file", () => {
    expect(sevOf([["src/requests/weather.json", rec]])).toEqual([[5, "gpt-4o-mini", "breaks"]]);
  });
});

describe("JS4-01: comments in .proto, .prisma, .lua and .graphql files", () => {
  test("auditor repro: comments give no findings", () => {
    const { result } = run([
      ["models.proto", 'syntax = "proto3";\n// key: canonical model id (e.g., "openai/gpt-4o-mini")\nmessage C {\n  /* default was "gpt-4o" before */\n  optional string e = 2;\n}\n'],
      ["schema.prisma", '// default model was "gpt-4o-mini"\nmodel Chat {\n  id Int @id\n}\n'],
      ["app.lua", '-- We used "gpt-4o-mini" here before\n--[[ and "gpt-4o"\n  too ]]\nprint("hi")\n'],
      ["schema.graphql", '# The model, for example "gpt-4o-mini"\ntype Query { model: String }\n'],
    ]);
    expect(models(result.findings)).toEqual([]);
  });
  test("still a break: a model default in a Prisma schema, a model string in Lua", () => {
    expect(
      sevOf([
        ["schema.prisma", 'model Chat {\n  model String @default("gpt-4o-mini")\n}\n'],
        ["app.lua", 'local model = "gpt-4o"\n'],
      ]),
    ).toEqual([
      [1, "gpt-4o", "breaks"],
      [2, "gpt-4o-mini", "breaks"],
    ]);
  });
});

describe("JS4-20: the text of a .prompt file is prose, its front matter is config", () => {
  test("auditor repro: a model named in the instructions is a note", () => {
    const body = '---\nname: update-llm-info\n---\n\nUpdate the model list. Copy the exact ID (e.g. "gemini-2.5-pro-preview-05-06").\nmodel: gpt-4o is an example.\n';
    const s = sevOf([[".continue/prompts/update-llm-info.prompt", body], ["prompts/plain.prompt", "Answer like gpt-4o would.\n"]]);
    expect(s.length).toBe(3);
    expect(s.every((x) => x[2] === "info")).toBe(true);
  });
  test("still a break: the model in the front matter of a dotprompt file", () => {
    const dot = "---\nmodel: openai/gpt-4o\nconfig:\n  temperature: 0.2\ninput:\n  schema:\n    text: string\n---\n\nSummarise {{text}}\n";
    expect(sevOf([["prompts/summarise.prompt", dot]])).toEqual([[2, "gpt-4o", "breaks"]]);
  });
});

describe("pyr1-gh-aw-lock: generated gh-aw workflows", () => {
  const lock = [
    "# This file was automatically generated by gh-aw. DO NOT EDIT.",
    'name: "Bug hunter"',
    "jobs:",
    "  agent:",
    "    steps:",
    "      - name: Write firewall config",
    "        run: |",
    '          printf \'%s\\n\' "{\\"models\\":{\\"coding\\":[\\"openai/gpt-5*codex*\\",\\"gpt-5-codex\\"],\\"research\\":[\\"openai/o3-deep-research*\\"]}}" > /tmp/awf.json',
    "      - uses: actions/github-script@v7",
    "        with:",
    "          script: |",
    "            // A model actually called `claude-sonnet-4-5` there has to arrive as that.",
    "            const model = requestedModel;",
    "",
  ].join("\n");
  test("auditor repro: allow-list globs and script comments in a generated lock file are notes", () => {
    const { result, plan } = run([[".github/workflows/bug-hunter.lock.yml", lock]]);
    expect(models(result.findings).length).toBeGreaterThan(0);
    expect(breaking(result.findings)).toEqual([]);
    expect(plan.manual).toEqual([]);
  });
  test("still a break: a hand-written workflow that runs with --model", () => {
    const ci = "jobs:\n  eval:\n    steps:\n      - run: python eval.py --model gpt-4o-mini\n";
    expect(sevOf([[".github/workflows/eval.yml", ci]])).toEqual([[4, "gpt-4o-mini", "breaks"]]);
  });
});

// ---------------------------------------------------------------- code roles

describe("I10-tuple-tables: lookup tables built from tuples", () => {
  const windows = [
    "def _model_context_windows(names: tuple[str, ...], window: int) -> dict[str, int]:",
    "    return {name: window for name in names}",
    "",
    "_MODEL_CONTEXT_WINDOWS: dict[str, int] = {",
    "    **_model_context_windows(",
    "        (",
    '            "gpt-4o",',
    '            "gpt-4o-mini",',
    "        ),",
    "        128_000,",
    "    ),",
    "}",
    "",
  ].join("\n");
  const deps = [
    "OPENAI_MODEL_DEPRECATIONS: dict[str, ModelDeprecation] = {",
    "    model_id: deprecation",
    "    for model_ids, deprecation in (",
    "        (",
    '            ("gpt-4o-2024-05-13",),',
    "            ModelDeprecation(",
    '                source_url="https://developers.openai.com/api/docs/deprecations",',
    "                retirement_date=date(2026, 10, 23),",
    '                replacement="gpt-4o",',
    "            ),",
    "        ),",
    "    )",
    "    for model_id in model_ids",
    "}",
    "",
    "_TOOL_MIME_TYPES: tuple[tuple[str, frozenset[str]], ...] = (",
    '    ("gemini-3-pro-preview", frozenset(("LOW", "HIGH"))),',
    ")",
    "",
  ].join("\n");
  test("auditor repro: a names tuple given to a table helper, a deprecation table and capability pairs are notes", () => {
    const { result } = run([
      ["src/agents/compaction.py", windows],
      ["providers/_model_deprecations.py", deps],
    ]);
    expect(models(result.findings).length).toBe(5);
    expect(breaking(result.findings)).toEqual([]);
    expect(result.earliest).toBeUndefined();
  });
  test("still a break: names given to a call that is not a table, and pairs a loop sends to the API", () => {
    const code = [
      'run_models(("gpt-4o", "gpt-4o-mini"), client)',
      'CASES = [("gpt-4.1", Settings(temperature=0))]',
      "for name, settings in CASES:",
      "    client.chat.completions.create(model=name, messages=[])",
      "",
    ].join("\n");
    expect(sevOf([["app.py", code]])).toEqual([
      [1, "gpt-4o", "breaks"],
      [1, "gpt-4o-mini", "breaks"],
      [2, "gpt-4.1", "breaks"],
    ]);
  });
});

describe("pyr1-price-change-not-set: model classes, generic Agent calls and typed defaults set the model", () => {
  const agno = 'from agno.models.google import Gemini\nagent = Agent(\n    model=Gemini(id="gemini-3.6-flash"),\n)\n';
  const pyd = "agent = Agent[None, str](\n    'google:gemini-4-hydrogen',\n)\n\ndef chat(messages, model: str = \"gemini-4-helium\"):\n    return client.models.generate_content(model=model, contents=messages)\n";
  const priceFindings = (fs: Finding[]) => fs.filter((f) => /price|cache-write/.test(f.eventId)).map((f) => [f.line, f.match, f.severity]);
  test("auditor repro: Gemini(id=...), Agent[...]('google:...') and model: str = ... count", () => {
    const a = priceFindings(run([["cookbook/00_quickstart/agent_with_tools.py", agno]]).result.findings);
    expect(a.length).toBeGreaterThan(0);
    expect(a.every((x) => x[2] !== "info")).toBe(true);
    const b = priceFindings(run([["examples/sql_gen.py", pyd]]).result.findings);
    expect(b.map((x) => x[0])).toEqual([2, 5]);
    expect(b.every((x) => x[2] !== "info")).toBe(true);
  });
  test("still a note: a price table keyed by the model", () => {
    const a = priceFindings(run([["prices.py", 'PRICES = {"gemini-3.6-flash": 0.3, "gemini-4-argon": 1.2}\n']]).result.findings);
    expect(a.length).toBeGreaterThan(0);
    expect(a.every((x) => x[2] === "info")).toBe(true);
  });
});

describe("azure-leak-openai-line and azure-only-gets-openai-date: the line's own provider wins", () => {
  test("OpenAIChat(id=...) in a file that also builds AzureOpenAI gets OpenAI's date", () => {
    const code = 'from agno.models.azure import AzureOpenAI\nfrom agno.models.openai import OpenAIChat\nm1 = OpenAIChat(id="gpt-5")\nm2 = AzureOpenAI(id="gpt-4o")\n';
    const fs = models(run([["cookbook/agent_os_registry.py", code]]).result.findings);
    const l3 = fs.filter((f) => f.line === 3);
    expect(l3.length).toBe(1);
    expect(l3[0]!.eventId.startsWith("openai-")).toBe(true);
    expect(l3[0]!.severity).toBe("breaks");
    const l4 = fs.filter((f) => f.line === 4);
    expect(l4.every((f) => f.eventId.startsWith("azure-"))).toBe(true);
  });
  test("an azure_openai/ provider string gets Azure's date", () => {
    const fs = models(run([["instructor/v2/core/provider_specs.py", 'SPEC = from_provider("azure_openai/gpt-4o-mini")\n']]).result.findings);
    expect(fs.length).toBe(1);
    expect(fs[0]!.eventId.startsWith("azure-")).toBe(true);
  });
  test("still OpenAI's date: an openai/ provider string", () => {
    const fs = models(run([["app.py", 'SPEC = from_provider("openai/gpt-4o-mini")\n']]).result.findings);
    expect(fs[0]!.eventId).toBe("openai-2027-01-14-gpt-4o-mini");
  });
});

// ---------------------------------------------------------------- live tests

describe("pyr1-aws-creds-live-test: a live Bedrock test that reads AWS credentials", () => {
  const live = [
    "import os",
    "import anthropic",
    "import instructor",
    "",
    "def test_client_anthropic_bedrock_response():",
    "    client = anthropic.AnthropicBedrock(",
    '        aws_access_key=os.getenv("AWS_ACCESS_KEY_ID"),',
    '        aws_secret_key=os.getenv("AWS_SECRET_ACCESS_KEY"),',
    "    )",
    '    ic = instructor.from_anthropic(client, model="anthropic.claude-3-haiku-20240307-v1:0")',
    '    user = ic.messages.create(messages=[{"role": "user", "content": "Jason is 10"}])',
    "",
  ].join("\n");
  test("auditor repro: the retired Bedrock model is a break", () => {
    expect(sevOf([["tests/llm/test_bedrock/test_anthropic_public_client.py", live]])).toEqual([[10, "anthropic.claude-3-haiku-20240307-v1:0", "breaks"]]);
  });
  test("still a note: AWS credentials read for S3 in a test that calls no model", () => {
    const s3 = 'import os, boto3\n\ndef test_upload():\n    s3 = boto3.client("s3", aws_access_key_id=os.getenv("AWS_ACCESS_KEY_ID"))\n    meta = {"model": "anthropic.claude-3-haiku-20240307-v1:0"}\n    s3.put_object(Bucket="b", Key="k", Body=str(meta))\n';
    expect(sevOf([["tests/test_s3.py", s3]])).toEqual([[5, "anthropic.claude-3-haiku-20240307-v1:0", "info"]]);
  });
});

describe("key-read-heuristic and helper-live-propagation: a key that is only asserted is not a live call", () => {
  test("auditor repro: assert the key is unset, assert the key equals a pasted value", () => {
    const unset = 'import os\nimport pytest\n\ndef test_missing_key(monkeypatch):\n    monkeypatch.delenv("OPENAI_API_KEY", raising=False)\n    assert os.getenv("OPENAI_API_KEY") is None\n    with pytest.raises(ValueError):\n        Agent(model="gpt-4")\n';
    const pasted = 'import os\n\ndef missing_key(name="OPENAI_API_KEY"):\n    return MissingAPIKeyError(name, "gpt-4.1-mini")\n\ndef test_pasted_key_is_saved(monkeypatch):\n    monkeypatch.delenv("OPENAI_API_KEY", raising=False)\n    run_app(error=missing_key(), answer="sk-pasted")\n    assert os.environ["OPENAI_API_KEY"] == "sk-pasted"\n';
    const { result } = run([
      ["tests/test_config.py", unset],
      ["lib/cli/tests/test_run_usage.py", pasted],
    ]);
    expect(models(result.findings).length).toBe(2);
    expect(breaking(result.findings)).toEqual([]);
  });
  test("a live test that passes its own model= does not make the helper's default live", () => {
    const code = [
      "import os",
      "import pytest",
      "",
      "def make_ctx(**kwargs):",
      '    base = {"session_id": "s1", "model": "gpt-4o-mini"}',
      "    return SessionContext(**{**base, **kwargs})",
      "",
      'LIVE_KEY = os.environ.get("LITELLM_PROXY_API_KEY", "")',
      "",
      '@pytest.mark.skipif(not LIVE_KEY, reason="LITELLM_PROXY_API_KEY not set")',
      "async def test_live_gateway():",
      '    model = os.environ.get("LIVE_MODEL", "gpt-4.1-mini")',
      "    ctx = make_ctx(model=model, api_key=LIVE_KEY)",
      '    await run_turn(ctx, "hi")',
      "",
    ].join("\n");
    expect(sevOf([["tests/unit/harness/test_handler.py", code]])).toEqual([
      [5, "gpt-4o-mini", "info"],
      [12, "gpt-4.1-mini", "breaks"],
    ]);
  });
  test("a test that only talks to a local server fixture is not live", () => {
    const code = [
      "import pytest",
      "from litellm import Router",
      "",
      "@pytest.fixture",
      "def upstream():",
      '    server = ThreadingHTTPServer(("127.0.0.1", 0), Handler)',
      '    yield f"http://127.0.0.1:{server.server_address[1]}"',
      "",
      "async def test_stream_cut(upstream):",
      '    router = Router(model_list=[{"model_name": "g", "litellm_params": {"model": "openai/gpt-4o", "api_base": upstream}}])',
      '    await router.acompletion(model="g", messages=[])',
      "",
    ].join("\n");
    expect(sevOf([["tests/integration/test_router_real_io.py", code]])).toEqual([[10, "gpt-4o", "info"]]);
  });
  test("still a break: a live test that reads the key and calls the API", () => {
    const code = 'import os\nfrom openai import OpenAI\n\ndef test_live():\n    client = OpenAI(api_key=os.environ["OPENAI_API_KEY"])\n    client.chat.completions.create(model="gpt-4o", messages=[])\n';
    expect(sevOf([["tests/test_live.py", code]])).toEqual([[6, "gpt-4o", "breaks"]]);
  });
});

describe("live-folder-heuristic: mock LLM servers and tool-provider keys", () => {
  test("auditor repro: an aimock server in integration-tests, and a Composio key skip, are not live", () => {
    const aimock = 'import { createOpenAI } from "@ai-sdk/openai";\nimport { LLMock } from "@copilotkit/aimock";\nconst llm = new LLMock();\nit("keeps the window", async () => {\n  const model = createOpenAI({ apiKey: "test-key", baseURL: `${llm.url}/v1` }).chat("gpt-4o");\n  await run(model);\n});\n';
    const composio = 'describe("editor tools", () => {\n  it("stores the agent", () => {\n    const agent = { name: "a", model: { provider: "openai", name: "gpt-4" } };\n    expect(save(agent)).toBe(true);\n  });\n});\ndescribe.skipIf(!process.env.COMPOSIO_API_KEY)("Composio e2e", () => {\n  it("lists", async () => {\n    const p = new ComposioToolProvider({ apiKey: process.env.COMPOSIO_API_KEY! });\n  });\n});\n';
    const { result } = run([
      ["packages/memory/integration-tests/src/memory-window.test.ts", aimock],
      ["packages/editor/src/editor-integration-tools.test.ts", composio],
    ]);
    expect(models(result.findings).length).toBe(2);
    expect(breaking(result.findings)).toEqual([]);
  });
  test("still a break: an OpenAI key skip in the same shape", () => {
    const code = 'describe.skipIf(!process.env.OPENAI_API_KEY)("live", () => {\n  it("calls", async () => {\n    await generateText({ model: openai("gpt-4o"), prompt: "hi" });\n  });\n});\n';
    expect(sevOf([["src/live.test.ts", code]])).toEqual([[3, "gpt-4o", "breaks"]]);
  });
});

describe("JS4-14-skipped-live-tests: live tests marked skip", () => {
  test("auditor repro: testLLM(..., { skip: true }) lines are notes, the unskipped one stays", () => {
    const code = [
      'import { describe, test } from "vitest";',
      "function testLLM(llm, opts) {",
      '  (opts.skip ? test.skip : test)("works", async () => { await llm.chat("hi"); });',
      "}",
      'describe("live", () => {',
      '  testLLM(new OpenAI({ apiKey: process.env.OPENAI_API_KEY, model: "gpt-4o-mini" }), { skip: false });',
      '  testLLM(new Gemini({ apiKey: process.env.GEMINI_API_KEY, model: "gemini-2.0-flash-exp" }), { skip: true });',
      '  it.skip("old", async () => { await new OpenAI({ model: "gpt-4.1" }).chat("hi"); });',
      "});",
      "",
    ].join("\n");
    expect(sevOf([["core/llm/llm.test.ts", code]])).toEqual([
      [6, "gpt-4o-mini", "breaks"],
      [7, "gemini-2.0-flash-exp", "info"],
      [8, "gpt-4.1", "info"],
    ]);
  });
});

describe("JS2-04-loop-list-is-info: models sent from a comprehension or a parametrize list", () => {
  test("auditor repro: a comprehension that calls the API, and a PROVIDERS list fed to a live parametrized test", () => {
    const comp = 'from openai import OpenAI\nclient = OpenAI()\nresults = [client.chat.completions.create(model=m, messages=[]) for m in ("gpt-4o-mini", "gpt-4.1")]\n';
    const par = [
      "import os",
      "import pytest",
      "import instructor",
      "",
      "PROVIDERS = [",
      '    "openai/gpt-4o-mini",',
      '    "anthropic/claude-haiku-5-5",',
      "]",
      "",
      '@pytest.mark.parametrize("provider_string", PROVIDERS)',
      "def test_user_extraction_sync(provider_string):",
      '    if not os.getenv("OPENAI_API_KEY"):',
      '        pytest.skip("no key")',
      "    client = instructor.from_provider(provider_string)",
      '    client.create(messages=[{"role": "user", "content": "Ivan is 28"}])',
      "",
    ].join("\n");
    expect(sevOf([["eval_models.py", comp]])).toEqual([
      [3, "gpt-4o-mini", "breaks"],
      [3, "gpt-4.1", "breaks"],
    ]);
    expect(sevOf([["tests/providers/test_auto_client.py", par]])).toEqual([[6, "gpt-4o-mini", "breaks"]]);
  });
  test("still a note: a list of known names nothing loops over", () => {
    expect(sevOf([["models.py", 'KNOWN_MODELS = ["gpt-4o-mini", "gpt-4.1"]\n']])).toEqual([
      [1, "gpt-4o-mini", "info"],
      [1, "gpt-4.1", "info"],
    ]);
  });
});

describe("ts-ignore-hides-calls: @ts-ignore does not make a call a type test", () => {
  test("auditor repro: production code and a live test under @ts-ignore are breaks", () => {
    const app = 'const client = new OpenAI();\nconst r = await client.chat.completions.create({\n  // @ts-ignore\n  model: "gpt-4o",\n  messages: [],\n});\n';
    expect(sevOf([["src/app.ts", app]])).toEqual([[4, "gpt-4o", "breaks"]]);
  });
  test("still a note: a call under @ts-expect-error", () => {
    const t = 'const client = new OpenAI();\n// @ts-expect-error\nclient.chat.completions.create({ model: "gpt-4o", messages: 1 });\n';
    expect(sevOf([["src/types.ts", t]])).toEqual([[3, "gpt-4o", "info"]]);
  });
});

describe("live-integration-tests-hidden: integration tests that call through a helper, a chain or a base class", () => {
  const py = [
    '"""Standard LangChain interface tests"""',
    "from langchain_tests.integration_tests import ChatModelIntegrationTests",
    "from langchain_openai import ChatOpenAI",
    "",
    "class TestOpenAIStandard(ChatModelIntegrationTests):",
    "    @property",
    "    def chat_model_params(self) -> dict:",
    '        return {"model": "gpt-4o-mini"}',
    "",
    "def test_rerank() -> None:",
    '    reranker = LLMListwiseRerank.from_llm(llm=ChatOpenAI(model="gpt-4.1-mini"), top_n=3)',
    '    assert reranker.compress_documents([], "q") == []',
    "",
    "def test_cache_read():",
    '    llm = ChatOpenAI(model="gpt-4.1", stream_usage=True)',
    '    return _invoke(llm, "hello")',
    "",
    "def _invoke(llm, input_):",
    "    return llm.invoke(input_)",
    "",
  ].join("\n");
  const js = 'import { test } from "vitest";\nimport { OpenAI } from "@langchain/openai";\ntest("Test loadQAStuffChain", async () => {\n  const model = new OpenAI({ modelName: "gpt-3.5-turbo-instruct" });\n  const chain = loadQAStuffChain(model);\n  const res = await chain.call({ input_documents: [], question: "Whats up" });\n});\n';
  test("auditor repro: all are live breaks", () => {
    const { result } = run([
      ["libs/partners/openai/tests/integration_tests/test_base_standard.py", py],
      ["libs/langchain-classic/src/chains/tests/load.int.test.ts", js],
    ]);
    expect(sev(result.findings)).toEqual([
      [4, "gpt-3.5-turbo-instruct", "breaks"],
      [8, "gpt-4o-mini", "breaks"],
      [11, "gpt-4.1-mini", "breaks"],
      [15, "gpt-4.1", "breaks"],
    ]);
  });
  test("still a note: a mocked test in an integration folder, and the message names the folder", () => {
    const mocked = 'from unittest.mock import patch\n\ndef test_router():\n    with patch("litellm.completion") as m:\n        litellm.completion(model="gpt-4o", messages=[])\n';
    const fs = models(run([["tests/integration_tests/test_router.py", mocked]]).result.findings);
    expect(fs.map((f) => f.severity)).toEqual(["info"]);
    const plain = models(run([["tests/integration_tests/test_cfg.py", 'CFG = {"model": "gpt-4o"}\n']]).result.findings);
    expect(plain[0]!.message).not.toMatch(/no live or integration folder/);
  });
});

// ---------------------------------------------------------------- providers and platforms

describe("vertex-prefix-ignored: Vertex AI evidence in YAML, proxy configs and imports", () => {
  test("auditor repro: an unquoted vertex_ai/ prefix gives the Vertex date on every line", () => {
    const yaml = "- name: vertex_ai/claude-sonnet-4-5@20250929\n  edit_format: diff\n  weak_model_name: vertex_ai/claude-haiku-4-5@20251001\n  editor_model_name: vertex_ai/claude-sonnet-4-5@20250929\n";
    const fs = models(run([["aider/resources/model-settings.yml", yaml]]).result.findings);
    const l3 = fs.find((f) => f.line === 3)!;
    expect(l3.eventId).toMatch(/^google-vertex-/);
    expect(l3.severity).toBe("breaks");
    expect(l3.message).not.toMatch(/Nothing here shows/);
  });
  test("vertex_project and vertex_location keys, and llama_index.llms.vertex, show Vertex AI", () => {
    const yaml = "model_list:\n- model_name: text-embedding\n  litellm_params:\n    model: textembedding-gecko-multilingual@001\n    vertex_project: my-project-9d5c\n    vertex_location: us-central1\n";
    const py = 'from llama_index.llms.vertex import Vertex\n\nllm = Vertex(model="gemini-1.5-flash-002", project="my-project")\n';
    const { result } = run([
      ["proxy/config.yaml", yaml],
      ["docs_examples/demo.py", py],
    ]);
    const fs = models(result.findings);
    expect(fs.map((f) => [f.line, f.severity])).toEqual([
      [3, "breaks"],
      [4, "breaks"],
    ]);
    expect(fs.every((f) => !/Nothing here shows/.test(f.message))).toBe(true);
  });
  test("still the Gemini API: a gemini/ prefix in a file that also names vertex_ai/", () => {
    const yaml = "- name: vertex_ai/claude-sonnet-4-5@20250929\n- name: gemini/gemini-2.5-pro\n  weak_model_name: gemini/gemini-2.5-flash\n";
    const fs = models(run([["model-settings.yml", yaml]]).result.findings);
    const l3 = fs.find((f) => f.line === 3)!;
    expect(l3.eventId).toMatch(/^google-2026-12-01-/);
    expect(l3.severity).toBe("changes");
  });
});

describe("R3-02: redirects in bulk files are changes, not breaks", () => {
  test("a Gemini API redirect in a file with more than 500 mentions", () => {
    const rows: string[] = [];
    for (let i = 0; i < 300; i++) rows.push(`- name: openai/gpt-4o-mini-${i}x\n  weak_model_name: gpt-4o-mini`);
    rows.push("- name: gemini/gemini-2.5-pro\n  weak_model_name: gemini/gemini-2.5-flash");
    for (let i = 0; i < 300; i++) rows.push(`- name: x${i}\n  weak_model_name: gpt-4.1-mini`);
    const fs = models(run([["model-settings.yml", rows.join("\n") + "\n"]]).result.findings);
    const g = fs.filter((f) => f.match === "gemini-2.5-flash");
    expect(g.length).toBe(1);
    expect(g[0]!.severity).toBe("changes");
    expect(g[0]!.message).toMatch(/answered by/);
    expect(g[0]!.message).not.toMatch(/stops earlier/);
    // still a break in the same bulk file: a retiring OpenAI model
    expect(fs.find((f) => f.match === "gpt-4.1-mini")!.severity).toBe("breaks");
  });
});

describe("vertex-hint-from-comment and R3-03: comments do not move a file onto Vertex AI", () => {
  test("a commented-out vertex block and a code comment naming VertexAI", () => {
    const yaml = "endpoints:\n  # vertex:\n  #   region: 'us-east5'\n  anthropic:\n    baseURL: https://api.anthropic.com\n    titleModel: claude-3-5-haiku\n";
    const ts = 'export class Gemini {\n  // should be public for use within VertexAI\n  static defaultOptions = {\n    apiBase: "https://generativelanguage.googleapis.com/v1beta/",\n    model: "gemini-2.5-flash",\n  };\n}\n';
    const { result } = run([
      ["librechat.example.yaml", yaml],
      ["core/llm/llms/Gemini.ts", ts],
    ]);
    const fs = models(result.findings);
    expect(fs.every((f) => !f.eventId.startsWith("google-vertex"))).toBe(true);
    expect(fs.find((f) => f.match === "gemini-2.5-flash")!.severity).toBe("changes");
  });
  test("still Vertex AI: a real vertexai import", () => {
    const fs = models(run([["app.py", 'import vertexai\nfrom vertexai.generative_models import GenerativeModel\nm = GenerativeModel("gemini-2.5-flash")\n']]).result.findings);
    expect(fs.some((f) => f.eventId.startsWith("google-vertex"))).toBe(true);
  });
});

describe("detect-rule-in-docstrings: module-path rules skip docstrings and messages", () => {
  const py = [
    '"""Google Vertex AI embeddings provider.',
    "",
    "This module supports the deprecated",
    "vertexai.language_models module for backwards compatibility.",
    '"""',
    "import warnings",
    "",
    "class VertexEmbedding:",
    "    def _init_legacy_client(self) -> None:",
    '        """Initialize using the deprecated vertexai.language_models SDK."""',
    "        warnings.warn(",
    '            "This model uses the deprecated vertexai.language_models SDK "',
    '            "which will be removed after June 24, 2026.",',
    "            DeprecationWarning,",
    "        )",
    "        from vertexai.language_models import TextEmbeddingModel",
    "",
  ].join("\n");
  test("auditor repro: only the real import is reported", () => {
    const fs = run([["rag/embeddings/providers/google/vertex.py", py]]).result.findings.filter((f) => f.ruleId === "endpoint");
    expect(fs.map((f) => [f.line, f.severity])).toEqual([[16, "breaks"]]);
  });
});

// ---------------------------------------------------------------- catalogs, schemas and tokenizers

describe("JS4-05 and bulk-yaml-catalog: JSON capability lists and big registries are catalogs", () => {
  test("auditor repro: lists under temperature and structuredOutput keys are notes", () => {
    const caps = '{\n  "attachment": ["acme-vision-1"],\n  "temperature": [\n    "gpt-4o-mini",\n    "codestral-2508"\n  ],\n  "structuredOutput": [\n    "gpt-4o-mini"\n  ]\n}\n';
    const { result } = run([["packages/core/src/llm/model/capabilities/acme.json", caps]]);
    expect(models(result.findings).length).toBe(3);
    expect(breaking(result.findings)).toEqual([]);
  });
  test("auditor repro: a registry with more than 500 mentions keeps the catalog check", () => {
    const providers: string[] = [];
    for (let i = 0; i < 260; i++) providers.push(`    "p${i}": {\n      "name": "P${i}",\n      "models": [\n        "gpt-4o-mini",\n        "codestral-2508",\n        "gpt-6-luna"\n      ]\n    }`);
    const json = `{\n  "providers": {\n${providers.join(",\n")}\n  }\n}\n`;
    const { result, plan } = run([["packages/core/src/llm/model/provider-registry.json", json]]);
    expect(models(result.findings).length).toBe(520);
    expect(breaking(result.findings)).toEqual([]);
    expect(plan.manual).toEqual([]);
  });
  test("still a break: a request body in JSON, and a default model in a bulk file", () => {
    expect(sevOf([["request.json", '{ "model": "gpt-4o-mini", "temperature": 0, "messages": [] }\n']])).toEqual([[1, "gpt-4o-mini", "breaks"]]);
  });
});

describe("JS4-07-defaultModelId-hidden: a provider's default model is not catalog metadata", () => {
  test("auditor repro: defaultModelId next to description and capabilities is a break", () => {
    const ts = 'export const openAiCompatible = {\n  id: "openai-compatible",\n  description: "OpenAI-compatible chat completions endpoint",\n  capabilities: ["tools"],\n  defaultModelId: "gpt-4o",\n  defaults: { baseUrl: "https://api.openai.com/v1" },\n};\n';
    expect(sevOf([["sdk/packages/llms/src/providers/builtins.ts", ts]])).toEqual([[5, "gpt-4o", "breaks"]]);
  });
  test("still a note: the id of the same described entry", () => {
    const ts = 'export const m = {\n  id: "gpt-4o",\n  description: "Fast model",\n  capabilities: ["tools"],\n  contextWindow: 128000,\n};\n';
    expect(sevOf([["src/catalog.ts", ts]])).toEqual([[2, "gpt-4o", "info"]]);
  });
});

describe("JS4-19-json-schema-default: JSON Schema defaults are editor hints", () => {
  const schema = [
    "{",
    '  "$schema": "http://json-schema.org/draft-07/schema#",',
    '  "type": "object",',
    '  "properties": {',
    '    "models": {',
    '      "title": "Models",',
    '      "default": [',
    '        { "title": "Claude 3.7 Sonnet", "provider": "anthropic", "model": "claude-3-7-sonnet-latest" }',
    "      ],",
    '      "type": "array"',
    "    },",
    '    "embeddingsProvider": {',
    '      "type": "object",',
    '      "properties": { "model": { "type": "string", "default": "gpt-4o-mini" } }',
    "    }",
    "  }",
    "}",
    "",
  ].join("\n");
  test("auditor repro: both defaults are notes", () => {
    const { result } = run([["extensions/vscode/config_schema.json", schema]]);
    expect(models(result.findings).length).toBe(2);
    expect(breaking(result.findings)).toEqual([]);
  });
  test("still a break: a default key in a config that is not a schema", () => {
    expect(sevOf([["settings.json", '{ "llm": { "default": "gpt-4o-mini", "model": "gpt-4o" } }\n']]).filter((x) => x[1] === "gpt-4o")).toEqual([[1, "gpt-4o", "breaks"]]);
  });
});

describe("tokenizer-param-default: names that only pick a tiktoken encoding", () => {
  test("auditor repro: a variable and a parameter default used only for tokenizers are notes", () => {
    const py = [
      "import tiktoken",
      "",
      "def get_encoder(model_name: str):",
      '    default_tokenizer = "gpt-4o"',
      "    try:",
      "        encoder = tiktoken.encoding_for_model(model_name)",
      "    except Exception:",
      "        encoder = tiktoken.encoding_for_model(default_tokenizer)",
      "    return encoder",
      "",
      'def count_text_tokens(text: str, model_id: str = "gpt-4o") -> int:',
      "    return len(tiktoken.encoding_for_model(model_id).encode(text))",
      "",
    ].join("\n");
    const ts = 'import { _encodingForModel } from "js-tiktoken";\nlet gptEncoding = _encodingForModel("gpt-4");\n';
    const { result } = run([
      ["src/khoj/utils/helpers.py", py],
      ["core/llm/countTokens.ts", ts],
    ]);
    expect(models(result.findings).length).toBe(3);
    expect(breaking(result.findings)).toEqual([]);
  });
  test("still a break: a name that picks a tokenizer and is also sent as the model", () => {
    const py = 'import tiktoken\nMODEL = "gpt-4o"\nenc = tiktoken.encoding_for_model(MODEL)\nclient.chat.completions.create(model=MODEL, messages=[])\n';
    expect(sevOf([["app.py", py]])).toEqual([[2, "gpt-4o", "breaks"]]);
  });
});

describe("AJ5-i18n-prose: locale descriptions in other scripts are text", () => {
  test("auditor repro: ja, ru and zh-CN copies are notes like the English one", () => {
    const key = '"settings.vsCodeLmModelSelector.family.description"';
    const { result } = run([
      ["src/package.nls.json", `{\n\t${key}: "The family of the language model (e.g. gpt-4)"\n}\n`],
      ["src/package.nls.ja.json", `{\n\t${key}: "言語モデルのファミリー（例：gpt-4）"\n}\n`],
      ["src/package.nls.ru.json", `{\n\t${key}: "Семейство языковой модели (например, gpt-4)"\n}\n`],
      ["src/package.nls.zh-CN.json", `{\n\t${key}: "语言模型系列（例如：gpt-4）"\n}\n`],
    ]);
    expect(models(result.findings).length).toBe(4);
    expect(breaking(result.findings)).toEqual([]);
  });
  test("still a break: a bare model value in a JSON setting", () => {
    expect(sevOf([["settings.json", '{ "llm": { "model": "gpt-4" } }\n']])).toEqual([[1, "gpt-4", "breaks"]]);
  });
});

describe("JS2-14 (JS): schema enums and allow-lists used only in name checks", () => {
  test("auditor repro: z.enum values and an includes()-only allow-list are notes", () => {
    const zod = 'export const inputSchema = z.object({\n  model: z\n    .enum(["omni-moderation-latest", "text-moderation-latest", "text-moderation-stable"])\n    .optional(),\n});\n';
    const allow = 'const FREE_MODEL_EXCEPTIONS = ["minimax-m2", "devstral-2512", "arcee-ai/trinity-large"];\nexport function isFree(id: string) {\n  return FREE_MODEL_EXCEPTIONS.includes(id.trim());\n}\n';
    const { result } = run([
      ["packages/connect/src/providers/openai/tools/create-moderation.ts", zod],
      ["apps/vscode/src/shared/utils/model-filters.ts", allow],
    ]);
    expect(models(result.findings).length).toBe(3);
    expect(breaking(result.findings)).toEqual([]);
  });
  test("still a break: a list a loop sends to the API", () => {
    const ts = 'const MODELS_TO_TRY = ["devstral-2512"];\nfor (const id of MODELS_TO_TRY) await client.chat.completions.create({ model: id, messages });\n';
    expect(sevOf([["src/try.ts", ts]])).toEqual([[1, "devstral-2512", "breaks"]]);
  });
});

describe("JS4-13-vibe-ts-dialect: a TypeScript dialect with an unknown extension", () => {
  test("auditor repro: .vibe files get the TypeScript rules", () => {
    const chat = 'import { x } from "./x";\nconst re = /^(?:o\\d|gpt-5(?!.*-chat))/;\nexport function isO200k(modelName: string): boolean {\n  const n = modelName.trim();\n  return n.includes("gpt-5") || n.includes("gpt-4.1");\n}\n';
    const model = 'export interface DeepResearchParams {\n  model?: "o3-deep-research" | "o4-mini-deep-research"\n}\n';
    const { result } = run([
      ["src/packages/core/src/chat.vibe", chat],
      ["src/packages/core/src/model.vibe", model],
    ]);
    expect(models(result.findings).length).toBe(4);
    expect(breaking(result.findings)).toEqual([]);
  });
  test("still a break: a call in a .vibe file", () => {
    const v = 'import OpenAI from "openai";\nconst client: OpenAI = new OpenAI();\nexport const r = await client.chat.completions.create({ model: "gpt-4.1", messages: [] });\n';
    expect(sevOf([["src/app.vibe", v]])).toEqual([[3, "gpt-4.1", "breaks"]]);
  });
});

describe("JS4-15-local-runtime-names: models run by Ollama or LM Studio", () => {
  test("auditor repro: an LM Studio default and an Ollama config are notes", () => {
    const { result } = run([
      ["packages/types/src/providers/lm-studio.ts", 'export const lMStudioDefaultModelId = "mistralai/devstral-small-2505";\n'],
      ["src/ollama.ts", 'export const ollamaDefaults = { baseUrl: "http://localhost:11434", model: "devstral-small-2505" };\n'],
    ]);
    const fs = models(result.findings);
    expect(fs.length).toBe(2);
    expect(breaking(result.findings)).toEqual([]);
    expect(fs[0]!.message).toMatch(/local model server/);
  });
  test("still a break: the same model on Mistral's API, and a LiteLLM proxy on localhost:4000", () => {
    expect(
      sevOf([
        ["src/mistral.ts", 'export const mistralDefaults = { baseUrl: "https://api.mistral.ai/v1", model: "devstral-small-2505" };\n'],
        ["src/proxy.ts", 'export const proxy = { baseUrl: "http://localhost:4000", model: "devstral-small-2505" };\n'],
      ]),
    ).toEqual([
      [1, "devstral-small-2505", "breaks"],
      [1, "devstral-small-2505", "breaks"],
    ]);
  });
});

describe("name-checks-substring and py3-cue-in-message-strings: patterns and links in text", () => {
  test("auditor repro: substring loops, a JS includes() in HTML, a VHS regex and a docs link are notes", () => {
    const py = [
      "def is_reasoning_model(model_id: str) -> bool:",
      '    return any(s in model_id.lower() for s in ("deepseek", "o1", "gpt-5", "reasoning"))',
      "",
      "_OPENROUTER_FALLBACK_SUBSTRINGS = (",
      '    "o3",',
      '    "gpt-5",',
      ")",
      "",
      "def is_reasoning(model_id: str) -> bool:",
      "    return any(s in model_id for s in _OPENROUTER_FALLBACK_SUBSTRINGS)",
      "",
    ].join("\n");
    const html = "<script>\nfunction family(lower) {\n  if (lower.includes('gpt-5') || lower.includes('gpt5')) return 'gpt_5_2';\n}\n</script>\n";
    const tape = 'Type "pax model set gpt-6"\nWait+Screen /gpt-5\\.2\\s+Saved model/\n';
    const err = 'raise NotImplementedError(\n    "Token counting is not presently "\n    "implemented. See https://platform.openai.com/docs/models/gpt-4"\n    " for information about openai chat models."\n)\n';
    const { result } = run([
      ["libs/agno/agno/reasoning/azure_ai_foundry.py", py],
      ["camel_log_viewer.html", html],
      ["scripts/screenshots/tapes/setup.tape", tape],
      ["camel/utils/token_counting.py", err],
    ]);
    expect(models(result.findings).length).toBeGreaterThanOrEqual(5);
    expect(breaking(result.findings)).toEqual([]);
  });
  test("still a break: a loop that sends each name to the API", () => {
    const py = 'for m in ("gpt-5", "o3"):\n    client.chat.completions.create(model=m, messages=[])\n';
    expect(sevOf([["run.py", py]])).toEqual([[1, "gpt-5", "breaks"]]);
  });
});

describe("JS2-06-non-openai-provider: an OpenAI route on a Groq client", () => {
  const groq = 'from groq import Groq\n\nclass GroqAudioTools:\n    def __init__(self):\n        self.client = Groq()\n\n    def translate(self, f):\n        return self.client.audio.translations.create(file=f, model="whisper-large-v3")\n';
  test("auditor repro: audio.translations on a Groq client is a note", () => {
    const fs = run([["libs/agno/agno/tools/models/groq.py", groq]]).result.findings.filter((f) => f.ruleId === "endpoint");
    expect(fs.length).toBe(1);
    expect(fs[0]!.severity).toBe("info");
    expect(fs[0]!.message).toMatch(/Groq/);
  });
  test("still a break: the same call on an OpenAI client", () => {
    const fs = run([["tools/openai.py", groq.replace("from groq import Groq", "from openai import OpenAI").replace("Groq()", "OpenAI()")]]).result.findings.filter((f) => f.ruleId === "endpoint");
    expect(fs.map((f) => f.severity)).toEqual(["breaks"]);
  });
});

describe("wf4 r1 measurement: provider prefixes beat file-level platform signs", () => {
  test("openrouter/anthropic/ and bare names keep the maker's date in a file that also lists vertex_ai/ models", () => {
    const yaml = [
      "- name: vertex_ai/claude-sonnet-4-5@20250929",
      "  weak_model_name: vertex_ai/claude-haiku-4-5@20251001",
      "- name: openrouter/anthropic/claude-3-opus",
      "  weak_model_name: openrouter/anthropic/claude-3-5-haiku",
      "- name: anthropic/claude-sonnet-4-5",
      "  editor_model_name: claude-sonnet-4-5",
      "",
    ].join("\n");
    const fs = models(run([["aider/resources/model-settings.yml", yaml]]).result.findings);
    expect(fs.filter((f) => f.line >= 3).every((f) => !f.eventId.startsWith("google-vertex"))).toBe(true);
    expect(fs.find((f) => f.line === 2)!.eventId).toMatch(/^google-vertex-/);
  });
  test("a litellm entry with vertex_project is Vertex AI; another entry in the same file is not", () => {
    const yaml = "model_list:\n- model_name: claude-3-5-sonnet\n  litellm_params:\n    model: claude-3-haiku-20240307\n- model_name: vertex-gemini\n  litellm_params:\n    model: gemini-2.5-flash\n    vertex_project: p\n    vertex_location: us-central1\n";
    const fs = models(run([["proxy/config.yaml", yaml]]).result.findings);
    // line 2 names a model only Vertex AI lists: it stays a platform note, never a break
    expect(fs.filter((f) => f.line <= 4 && f.eventId.startsWith("google-vertex")).map((f) => f.severity)).toEqual(["info"]);
    expect(fs.find((f) => f.line === 4)!.eventId).toMatch(/^anthropic-/);
    expect(fs.find((f) => f.line === 7)!.eventId).toMatch(/^google-vertex-/);
  });
  test("an agent.run() in an integration folder is a live call, asyncio.run() alone is not", () => {
    const live = 'from agno.agent import Agent\nfrom agno.models.openai import OpenAIChat\n\ndef test_basic():\n    agent = Agent(model=OpenAIChat(id="gpt-4o-mini"))\n    agent.run("hi")\n';
    const notLive = 'import asyncio\n\ndef test_cfg():\n    cfg = {"model": "gpt-4o-mini"}\n    asyncio.run(save(cfg))\n';
    expect(sevOf([["libs/agno/tests/integration/agent/test_basic.py", live]])).toEqual([[5, "gpt-4o-mini", "breaks"]]);
    expect(sevOf([["libs/agno/tests/integration/agent/test_cfg.py", notLive]])).toEqual([[4, "gpt-4o-mini", "info"]]);
  });
});

describe("wf4 r1 measurement: deprecation tables with groups of names, gh-aw headers after metadata lines", () => {
  test("the first name of a multi-name group is a table key too", () => {
    const py = "DEPS = {\n    m: d\n    for ms, d in (\n        (\n            (\n                'claude-sonnet-4-5-20250929',\n                'claude-sonnet-4-5',\n            ),\n            ModelDeprecation(retirement_date=date(2026, 11, 30), replacement='claude-sonnet-5-5'),\n        ),\n    )\n    for m in ms\n}\n";
    const fs = models(run([["providers/_model_deprecations.py", py]]).result.findings);
    expect(fs.length).toBe(2);
    expect(breaking(fs)).toEqual([]);
  });
  test("a gh-aw lock file whose DO NOT EDIT line follows long metadata comments", () => {
    const lock = `# gh-aw-metadata: {"schema_version":"v4","x":"${"a".repeat(3000)}"}\n# gh-aw-manifest: {"version":1}\n# This file was automatically generated by gh-aw (v1.3.1). DO NOT EDIT.\njobs:\n  a:\n    steps:\n      - run: echo '{"models":["gpt-5-codex"]}'\n`;
    const { result } = run([[".github/workflows/x.lock.yml", lock]]);
    expect(models(result.findings).length).toBe(1);
    expect(breaking(result.findings)).toEqual([]);
  });
});

describe("composed-reason-wording: a type cast is not text joined to the model name", () => {
  test("auditor repro: model: \"gpt-4o-mini\" as ModelType gets the plain step", () => {
    const ts = 'type ModelType = string;\nexport const DEFAULT_CONFIG = {\n  modelConfig: {\n    model: "gpt-4o-mini" as ModelType,\n  },\n};\nexport const key = (m: { name: string }, p: string) => `${m.name}@${p}`;\n';
    const { result, plan } = run([["app/store/config.ts", ts]]);
    expect(sev(result.findings)).toEqual([[4, "gpt-4o-mini", "breaks"]]);
    expect(plan.manual.some((s) => /joined with other text/.test(s.message))).toBe(false);
  });
  test("still composed: a name built with a template", () => {
    const ts = 'const model = `gpt-4o-mini${suffix}`;\nawait client.chat.completions.create({ model, messages });\n';
    const { plan } = run([["app/x.ts", ts]]);
    expect(plan.manual.some((s) => /joined with other text/.test(s.message))).toBe(true);
  });
});

describe("I10-tuple-tables (pydantic-ai shapes): name-prefix tuples with a constant, rows after a comment", () => {
  test("auditor repro: realtime/azure.py and profiles/google.py rows are table keys", () => {
    const azure = "_AZURE_REALTIME_API_BASES: tuple[tuple[tuple[str, ...], frozenset[str]], ...] = (\n    (\n        (\n            'gpt-4o-realtime',\n            'gpt-4o-mini-realtime',\n        ),\n        _AZURE_OPENAI,\n    ),\n    (\n        (\n            'gpt-4o',\n            'gpt-4.1',\n        ),\n        _VOICE_LIVE,\n    ),\n)\n";
    const google = "_MODEL_THINKING_LEVELS: tuple[tuple[str, frozenset[str]], ...] = (\n    ('gemini-3.7-flash', frozenset(('LOW', 'MEDIUM', 'HIGH'))),\n    # The level set is from Google's documented thinking table.\n    ('gemini-3-pro-preview', frozenset(('LOW', 'HIGH'))),\n    ('gemini-4-argon', _NATIVE_LEVELS),\n)\n";
    const { result } = run([
      ["pydantic_ai_slim/pydantic_ai/realtime/azure.py", azure],
      ["pydantic_ai_slim/pydantic_ai/profiles/google.py", google],
    ]);
    expect(models(result.findings).length).toBeGreaterThanOrEqual(5);
    expect(breaking(result.findings)).toEqual([]);
  });
  test("still a break: a method chain split across lines", () => {
    const py = "resp = (\n    client.chat\n    .completions.create(model='gpt-4o', messages=[])\n)\n";
    expect(sevOf([["app.py", py]])).toEqual([[3, "gpt-4o", "breaks"]]);
  });
});

describe("key-read-heuristic (pydantic-ai shape): a key named far from a skip in one module statement", () => {
  test("a mocked test is not live because another test sets a fake key", () => {
    const py = [
      "import pytest",
      "",
      "class TestSampling:",
      "    async def test_cost(self):",
      '        toolset.set_sampling_model(FunctionModel(sample, model_name="gpt-4o"))',
      "        await agent.run('Hello')",
      "",
      "    def test_text(self):",
      '        s = """',
      "line at column 0 inside a string",
      '"""',
      "",
      "    @pytest.mark.skipif(not openai_imports_successful(), reason='openai not installed')",
      "    def test_openai(self, monkeypatch):",
      "        x = 1",
      "        y = 2",
      "        z = 3",
      "        w = 4",
      "        v = 5",
      "        u = 6",
      "        monkeypatch.setenv('OPENAI_API_KEY', 'test')",
      "",
    ].join("\n");
    expect(sevOf([["tests/test_mcp.py", py]])).toEqual([[5, "gpt-4o", "info"]]);
  });
  test("still live: a multi-line skipif on a missing key", () => {
    const py = 'import os\nimport pytest\n\nrequires_key = pytest.mark.skipif(\n    not os.getenv("OPENAI_API_KEY"), reason="no key"\n)\n\n@requires_key\ndef test_live():\n    Agent(model="gpt-4o").run_sync("hi")\n';
    expect(sevOf([["tests/test_live.py", py]])).toEqual([[10, "gpt-4o", "breaks"]]);
  });
});

// ---------------------------------------------------------------- shapes left over on the audited repos

describe("JS4-05 (mastra lowrouter.json): names behind two router prefixes", () => {
  test("auditor repro: a capability list of auto/openai/... names is a catalog", () => {
    const json = JSON.stringify({ reasoning: ["auto/openai/gpt-4o", "auto/openai/gpt-5"], temperature: ["auto/mistralai/codestral-2508", "auto/openai/gpt-4.1"] }, null, 2);
    const s = sevOf([["src/llm/capabilities/lowrouter.json", json]]);
    expect(s.length).toBe(4);
    expect(s.every((x) => x[2] === "info")).toBe(true);
  });
  test("still a break: the same name as a model setting", () => {
    expect(sevOf([["config.json", '{ "model": "auto/openai/gpt-4o" }\n']])).toEqual([[1, "gpt-4o", "breaks"]]);
  });
});

describe("JS4-19 (continue config_schema.json): a property node with only a default", () => {
  test('auditor repro: "model": { "default": ... } inside "properties" is an editor hint', () => {
    const json = JSON.stringify({ $schema: "http://json-schema.org/draft-07/schema#", properties: { rows: { then: { properties: { model: { default: "gpt-4o-mini" } } } } } }, null, 2);
    expect(sevOf([["config_schema.json", json]]).map((x) => x[2])).toEqual(["info"]);
  });
  test('still a break: "model": { "default": ... } in a config that is not a schema', () => {
    expect(sevOf([["config.json", '{ "chat": { "model": { "default": "gpt-4o-mini" } } }\n']]).map((x) => x[2])).toEqual(["breaks"]);
  });
});

describe("JS2-14 (cline model-filters.ts): an allow-list used only in substring checks", () => {
  test("auditor repro: LIST.some((token) => id.includes(token))", () => {
    const ts = [
      'const FREE_MODEL_EXCEPTIONS = ["minimax-m2", "devstral-2512", "arcee-ai/trinity-large"]',
      "",
      "function isFree(modelId: string): boolean {",
      "  const id = modelId.toLowerCase()",
      "  return FREE_MODEL_EXCEPTIONS.some((token) => id.includes(token))",
      "}",
      "",
    ].join("\n");
    expect(sevOf([["src/model-filters.ts", ts]]).map((x) => x[2])).toEqual(["info"]);
  });
  test("still a break: a list whose items are sent to the API", () => {
    const ts = 'const EVAL_MODELS = ["gpt-4o"]\nawait Promise.all(EVAL_MODELS.map((m) => client.responses.create({ model: m, input: "hi" })))\n';
    expect(sevOf([["src/eval.ts", ts]]).map((x) => x[2])).toEqual(["breaks"]);
  });
});

describe("catalog-maps-toml and JS2-14: catalog entries that also list an output limit", () => {
  test("auditor repro: CatalogModel(slug=..., max_output_tokens=...) and { id, name, contextWindow, maxTokens, pricing }", () => {
    const py = [
      "CATALOG = [",
      "    CatalogModel(",
      '        slug="o1-mini",',
      '        display_name="O1 Mini",',
      '        provider="openai",',
      "        context_window=128000,",
      "        max_output_tokens=65536,",
      "    ),",
      "]",
      "",
    ].join("\n");
    const ts = [
      "const MODELS: Record<string, ModelInfo> = {",
      '  "openai/gpt-5": {',
      '    id: "openai/gpt-5",',
      '    name: "GPT-5",',
      "    contextWindow: 400_000,",
      "    maxTokens: 16_384,",
      '    capabilities: ["tools", "streaming"],',
      "    pricing: { input: 1.25, output: 10 },",
      "  },",
      "};",
      "",
    ].join("\n");
    const s = [...sevOf([["llm_registry/catalog.py", py]]), ...sevOf([["plugins/openrouter-provider.ts", ts]])];
    expect(s.length).toBeGreaterThanOrEqual(2);
    expect(s.every((x) => x[2] === "info")).toBe(true);
  });
  test("still a break: a user config entry that sets the model with its limits, and a request", () => {
    const cfg = '{ "models": [{ "title": "GPT-4o", "provider": "openai", "model": "gpt-4o", "contextLength": 128000, "maxTokens": 4096 }] }\n';
    expect(sevOf([["config.json", cfg]]).filter((x) => x[2] === "breaks").length).toBe(1);
    const py = 'llm = OpenAI(model="gpt-4o", context_window=128000, max_tokens=1000)\n';
    expect(sevOf([["app.py", py]]).map((x) => x[2])).toEqual(["breaks"]);
  });
});

describe("I10 (pydantic-ai _model_deprecations.py): a dict comprehension keyed by the loop variable", () => {
  test("auditor repro: { model_id: Record(...) for model_id in (names) } is a table", () => {
    const py = 'D = {\n    model_id: ModelDeprecation(retirement_date=date(2026, 10, 20), replacement="gemini-3.8-flash")\n    for model_id in ("gemini-2.5-pro", "gemini-2.5-flash")\n}\n';
    const { result } = run([["_model_deprecations.py", py]]);
    expect(models(result.findings).length).toBeGreaterThan(0);
    expect(models(result.findings).every((f) => f.severity === "info")).toBe(true);
  });
  test("still a break: a dict comprehension whose value calls the model", () => {
    const py = 'out = {\n    m: client.chat.completions.create(model=m, messages=[])\n    for m in ("gpt-4o", "gpt-4.1")\n}\n';
    expect(sevOf([["eval.py", py]]).map((x) => x[2])).toEqual(["breaks", "breaks"]);
  });
});

describe("tokenizer-param-default (agno, SuperAGI, AutoGPT): functions that count tokens", () => {
  test("auditor repro: a default model of a token counting function, and a name only given to one", () => {
    const py = [
      "def count_schema_tokens(",
      "    schema: dict,",
      '    model_id: str = "gpt-4o",',
      ") -> int:",
      "    return count_text_tokens(str(schema), model_id)",
      "",
      "class TokenCounter:",
      '    def token_limit(self, model: str = "gpt-3.5-turbo-0301") -> int:',
      "        return LIMITS[model]",
      "",
      "def before_run(owner, messages, tools):",
      '    model_id = getattr(owner.model, "id", None) or "gpt-4o"',
      "    return count_tokens(messages, tools=tools, model_id=model_id)",
      "",
    ].join("\n");
    const { result } = run([["utils/tokens.py", py]]);
    expect(models(result.findings).map((f) => [f.line, f.severity])).toEqual([
      [3, "info"],
      [8, "info"],
      [12, "info"],
    ]);
  });
  test("still a break: a function that calls the model, and a token count made by the provider's API", () => {
    const py = [
      "async def compress_context(messages, client: AsyncOpenAI, *, model: str = \"gpt-4o\"):",
      "    n = estimate_token_count(messages, model=model)",
      "    return await client.chat.completions.create(model=model, messages=messages)",
      "",
      'def count_tokens_remote(client, messages, model: str = "claude-3-5-sonnet-20241022"):',
      "    return client.messages.count_tokens(model=model, messages=messages)",
      "",
    ].join("\n");
    expect(sevOf([["utils/prompt.py", py]]).map((x) => [x[0], x[2]])).toEqual([
      [1, "breaks"],
      [5, "breaks"],
    ]);
  });
});

describe("R3-10 (cline telemetry-smoke.ts): a model named in a telemetry event", () => {
  test("auditor repro: captureTaskCreated(telemetry, { model }) and posthog.capture are notes", () => {
    const ts = [
      'captureTaskCreated(asTelemetry(t), { ulid: "smoke-1", provider: "anthropic", model: "claude-sonnet-4-5" });',
      'posthog.capture("chat_started", { properties: { model: "gpt-4o" } });',
      "",
    ].join("\n");
    const s = sevOf([["scripts/telemetry-smoke.ts", ts]]);
    expect(s.map((x) => x[2])).toEqual(["info", "info"]);
  });
  test("still a break: an object that sets the model of an agent or a request", () => {
    const ts = 'const a = createAgent({ provider: "openai", model: "gpt-4o" });\nconst b = captureOutput({ model: "gpt-4o", messages });\n';
    expect(sevOf([["src/agent.ts", ts]]).map((x) => x[2])).toEqual(["breaks", "breaks"]);
  });
});

describe("JS2-14 (SuperAGI AgentCreate.js): an option list held in React state", () => {
  test("auditor repro: useState([...names]) is a list of options", () => {
    const js = "const [modelsArray, setModelsArray] = useState(['gpt-4', 'gpt-3.5-turbo']);\n";
    expect(sevOf([["gui/AgentCreate.js", js]]).map((x) => x[2])).toEqual(["info", "info"]);
  });
  test("still a break: one model held in state, and a list of models the page calls", () => {
    expect(sevOf([["a.js", "const [model, setModel] = useState('gpt-4o');\n"]]).map((x) => x[2])).toEqual(["breaks"]);
    const js = "const [selectedModels, setSelected] = useState(['gpt-4o', 'gpt-4.1']);\n";
    expect(sevOf([["b.js", js]]).map((x) => x[2])).toEqual(["breaks", "breaks"]);
  });
});

describe("pyr1-probe-results-yaml (Mirascope google.yaml): a quoted error message over several lines", () => {
  test("auditor repro: the continuation lines of error_message are text", () => {
    const yaml = [
      "models:",
      "  one:",
      "    error_message: '429 RESOURCE_EXHAUSTED. {''error'': {''details'': [{''message'': ''Quota.",
      "      For more information on this error, head to:",
      "      head to: https://ai.example.dev/rate-limits'', ''quotaMetric'': ''per_minute'',",
      "      ''quotaId'': ''PerModelPerMinute'', ''quotaDimensions'': {''model'': ''gpt-4o'',",
      "      ''location'': ''global''}}, {''quotaDimensions'': {''location'': ''global'', ''model'':",
      "      ''gpt-4o-mini''}}, {''quotaMetric'': ''per_day''}]}}'",
      "",
    ].join("\n");
    const s = sevOf([["data/google.yaml", yaml]]);
    expect(s.length).toBe(2);
    expect(s.every((x) => x[2] === "info")).toBe(true);
  });
  test("still a break: the key after a closed quoted message, and a JSON body in a quoted value", () => {
    const yaml = "error_message: 'It''s over\n  two lines'\nmodel: gpt-4o\n";
    expect(sevOf([["config.yaml", yaml]]).map((x) => [x[0], x[2]])).toEqual([[3, "breaks"]]);
  });
});

describe("vertex-prefix-ignored (llama_index azure_inference.ipynb): Azure AI model classes are Azure", () => {
  test("auditor repro: AzureAICompletionsModel takes Azure's date", () => {
    const py = 'from llama_index.llms.azure_inference import AzureAICompletionsModel\nllm = AzureAICompletionsModel(endpoint=url, credential=key, model_name="gpt-4o")\n';
    const fs = models(run([["app.py", py]]).result.findings);
    expect(fs.map((f) => [f.severity, f.eventId.split("-").slice(0, 2).join("-")])).toEqual([["breaks", "azure-openai"]]);
    // The class sends every model it is given to Azure, other makers' models included.
    const other = models(run([["app.py", py.replace("gpt-4o", "mistral-large")]]).result.findings);
    expect(other.map((f) => [f.severity, f.eventId.split("-").slice(0, 2).join("-")])).toEqual([["breaks", "azure-openai"]]);
    // The class decides, even when a neighbour that reads an AZURE_ variable is only a weak sign.
    const env = 'llm = AzureAICompletionsModel(\n    endpoint=os.environ["AZURE_INFERENCE_ENDPOINT"],\n    model_name="mistral-large",\n)\n';
    expect(models(run([["app.py", env]]).result.findings).map((f) => f.severity)).toEqual(["breaks"]);
  });
});

describe("live-folder-heuristic and helper-live-propagation: local fetch handlers and fixture servers", () => {
  test("auditor repro: a test that passes its own fetch is not live", () => {
    const ts = [
      "const localFetch = async (url) => Response.json({ candidates: [] });",
      "const settings = { apiKey: 'dummy-key', fetch: localFetch };",
      "const model = createGoogle(settings)('gpt-4o');",
      "await generateText({ model, prompt: 'hi' });",
      "",
    ].join("\n");
    expect(sevOf([["tools/integration-tests/src/tool-order.integration.test.ts", ts]]).map((x) => x[2])).toEqual(["info"]);
  });
  test("auditor repro: a key's allowed models, for a client of a server the fixture starts", () => {
    const py = [
      "from openai import OpenAI",
      "",
      "def _restricted_key(gateway, scenario) -> str:",
      '    return scenario.key(models=["gpt-4", "gpt-4o"])',
      "",
      "def test_bad_model(gateway) -> None:",
      "    with OpenAI(api_key=_restricted_key(gateway, None), base_url=str(gateway.client.base_url)) as client:",
      '        client.chat.completions.create(model="non-existent-model", messages=[])',
      "",
    ].join("\n");
    expect(sevOf([["tests/integration/test_errors.py", py]]).map((x) => x[2])).toEqual(["info", "info"]);
  });
  test("still a break: an integration test on OpenAI's own endpoint", () => {
    const py = 'from openai import OpenAI\n\ndef test_live(settings) -> None:\n    client = OpenAI()\n    client.chat.completions.create(model="gpt-4o", messages=[])\n';
    expect(sevOf([["tests/integration/test_live.py", py]]).map((x) => x[2])).toEqual(["breaks"]);
  });
});

describe("JS2-04 (instructor test_auto_client.py): tests marked as live by a pytest mark", () => {
  const body = (mark: string, extra = "") =>
    [
      "import pytest",
      "from instructor.auto_client import from_provider",
      "",
      'PROVIDERS = ["openai/gpt-4o-mini", "anthropic/claude-haiku-5-5"]',
      "",
      '@pytest.mark.parametrize("provider", PROVIDERS)',
      mark,
      `def test_extract(provider${extra}):`,
      "    client = from_provider(provider)",
      "    client.chat.completions.create(messages=[])",
      "",
    ].join("\n");
  test("auditor repro: @pytest.mark.llm on a test that calls the API", () => {
    expect(sevOf([["tests/providers/test_auto_client.py", body("@pytest.mark.llm")]]).map((x) => x[2])).toEqual(["breaks"]);
  });
  test("still a note: no mark, or a mocked test with the mark", () => {
    expect(sevOf([["tests/providers/test_auto_client.py", body("@pytest.mark.asyncio")]]).map((x) => x[2])).toEqual(["info"]);
    expect(sevOf([["tests/providers/test_auto_client.py", body("@pytest.mark.llm", ", mock_client")]]).map((x) => x[2])).toEqual(["info"]);
  });
});

describe("JS2-06 (agno gandr.py): another vendor's own API that reuses the name tts-1", () => {
  const tool = (host: string, model = "tts-1") =>
    `class Tools:\n    def __init__(self, api_key=None, model_id: str = "${model}", base_url: str = "https://${host}"):\n        self.model_id = model_id\n`;
  test("auditor repro: a base URL on another host next to the name is a note that names the host", () => {
    const fs = models(run([["tools/gandr.py", tool("tts.gandr.ai")]]).result.findings);
    expect(fs.map((f) => f.severity)).toEqual(["info"]);
    expect(fs[0]!.message).toContain("tts.gandr.ai");
  });
  test("still a break: OpenAI's host, a router, and a gpt model on any host", () => {
    expect(sevOf([["a.py", tool("api.openai.com/v1")]]).map((x) => x[2])).toEqual(["breaks"]);
    expect(sevOf([["b.py", tool("openrouter.ai/api/v1")]]).map((x) => x[2])).toEqual(["breaks"]);
    expect(sevOf([["c.py", tool("api.example-router.com", "gpt-4o")]]).map((x) => x[2])).toEqual(["breaks"]);
  });
});

describe("AJ9: the SDK upgrade step names the workspace's own lockfile entry", () => {
  const app = 'import OpenAI from "openai";\nconst openai = new OpenAI();\nawait openai.chat.completions.create({\n  messages: [],\n  model: "gpt-4o-mini",\n});\n';
  const pnpm = [
    "lockfileVersion: '9.0'",
    "",
    "importers:",
    "",
    "  examples/openai:",
    "    dependencies:",
    "      openai:",
    "        specifier: 'catalog:'",
    "        version: 5.8.2(zod@3.25.75)",
    "",
    "  legacy/dexter:",
    "    dependencies:",
    "      openai:",
    "        specifier: ^4.104.0",
    "        version: 4.104.0(zod@3.25.75)",
    "",
    "packages:",
    "",
    "  openai@4.104.0:",
    "    resolution: {integrity: sha512-aaaa}",
    "",
    "  openai@5.8.2:",
    "    resolution: {integrity: sha512-bbbb}",
    "",
  ].join("\n");
  test("auditor repro: pnpm importers, each with its own version", () => {
    const { plan } = run([["pnpm-lock.yaml", pnpm], ["examples/openai/bin/weather.ts", app]]);
    const st = plan.manual.filter((m) => m.ruleId === "sdk-version" || /npm package/.test(m.message));
    expect(st.map((m) => [m.file, m.line])).toEqual([["pnpm-lock.yaml", 9]]);
  });
  test("a workspace whose own version is new enough gets no step, even when a sibling is old", () => {
    const { plan } = run([["pnpm-lock.yaml", pnpm.replace("version: 5.8.2(zod", "version: 6.10.0(zod").replace("openai@5.8.2", "openai@6.10.0")], ["examples/openai/bin/weather.ts", app]]);
    expect(plan.manual.filter((m) => /npm package/.test(m.message))).toEqual([]);
  });
  test("package-lock: a nested install governs its workspace", () => {
    const lock = JSON.stringify({ lockfileVersion: 3, packages: { "node_modules/openai": { version: "6.10.0" }, "apps/old/node_modules/openai": { version: "4.104.0" } } }, null, 2);
    const { plan } = run([["package-lock.json", lock], ["apps/old/src/a.ts", app], ["apps/new/src/a.ts", app]]);
    const st = plan.manual.filter((m) => /npm package/.test(m.message));
    expect(st.map((m) => [m.file, m.line])).toEqual([["package-lock.json", 7]]);
  });
});

// ---------------------------------------------------------------- guards for the rules above: real settings near them

describe("wf4 r1 guards: a setting near one of the new note rules is still a break", () => {
  const one = (path: string, text: string) => sevOf([[path, text]]).map((x) => x[2]);
  test("shell and other languages: a value with a variable, a sed replacement and a bracket suffix are not patterns", () => {
    expect(one("run.sh", 'export MODEL="gpt-4o$SUFFIX"\n')).toEqual(["breaks"]);
    expect(one("run.sh", "sed -i 's|__MODEL__|gpt-4o|' config.yaml\n")).toEqual(["breaks"]);
    expect(one("main.go", 'var model = "$PROVIDER/gpt-4o"\n')).toEqual(["breaks"]);
    expect(one("Client.java", 'String model = "gpt-4o[1m]";\n')).toEqual(["breaks"]);
  });
  test("still a pattern: an anchored regex, an alternation, a glob", () => {
    for (const s of ["^gpt-4o$", "^(?:o\\\\d|gpt-4o)", "(gpt-4o|gpt-4.1)", "gpt-4o*", "gpt-4o.*"]) {
      expect(one("Client.java", `Pattern p = compile("${s}");\n`).every((x) => x === "info")).toBe(true);
    }
  });
  test("another language: a list a loop sends to the API is not a preset list", () => {
    expect(one("eval.rb", 'MODELS = ["gpt-4o", "gpt-4.1"]\nMODELS.each { |m| client.chat(parameters: { model: m }) }\n')).toEqual(["breaks", "breaks"]);
    expect(one("Eval.swift", 'let models = ["gpt-4o", "gpt-4.1"]\nfor m in models { try await client.chat(model: m) }\n')).toEqual(["breaks", "breaks"]);
    expect(one("Presets.swift", 'let presetModels = ["gpt-4o", "gpt-4.1"]\n')).toEqual(["info", "info"]);
  });
  test("a line that names Ollama does not make an OpenAI model local", () => {
    expect(one("a.ts", 'const model = useOllama ? "llama3.2" : "gpt-4o";\n')).toEqual(["breaks"]);
    expect(one("b.py", 'OLLAMA_FALLBACK_MODEL = "gpt-4o"\n')).toEqual(["breaks"]);
  });
  test("an app folder named recording, and a Java class named ...Spec, are app code", () => {
    expect(one("src/recording/config.json", '{ "model": "whisper-1" }\n')).toEqual(["breaks"]);
    expect(one("src/main/java/ai/ChatModelSpec.java", 'class ChatModelSpec { String model = "gpt-4o"; }\n')).toEqual(["breaks"]);
    expect(classifyPath("src/test/scala/ChatSpec.scala")).toBe("test");
  });
  test("YAML: a bare model under text: or a list under it is a setting, a sentence is not", () => {
    expect(one("llm.yaml", "llm:\n  text: gpt-4o\n  vision: gpt-4.1\n")).toEqual(["breaks", "breaks"]);
    expect(one("docs.yaml", "card:\n  text: We run gpt-4o for every request here\n")).toEqual(["info"]);
  });
  test("a big JSON file: a fallback list is what calls use", () => {
    const rows = Array.from({ length: 520 }, (_, i) => `"r${i}": { "models": ["gpt-4o", "gpt-4.1"] }`).join(",\n");
    const s = sevOf([["registry.json", `{\n"fallbacks": ["gpt-4o"],\n${rows}\n}\n`]]);
    expect(s[0]).toEqual([2, "gpt-4o", "breaks"]);
    expect(s.slice(1).every((x) => x[2] === "info")).toBe(true);
  });
});

describe("live-integration-tests-hidden (langchainjs, langchain, agno): more ways an integration test calls the model", () => {
  const one = (path: string, text: string) => sevOf([[path, text]]).map((x) => x[2]);
  test("auditor repro: a .int.test.ts file that builds a model client and awaits a call on it", () => {
    const browser = [
      'import { ChatOpenAI, OpenAIEmbeddings } from "@langchain/openai";',
      'test("summary", async () => {',
      '  const model = new ChatOpenAI({ model: "gpt-4o-mini" });',
      "  const browser = new WebBrowser({ model, embeddings: new OpenAIEmbeddings() });",
      '  const result = await browser.call("https://example.com,summarise");',
      "});",
      "",
    ].join("\n");
    expect(one("src/tools/tests/webbrowser.int.test.ts", browser)).toEqual(["breaks"]);
    const suite = [
      'import { ChatModelIntegrationTests } from "@langchain/standard-tests";',
      "class S extends ChatModelIntegrationTests<X, Y> {",
      '  constructor() { super({ Cls: ChatX, constructorArgs: { model: "gpt-4o-mini" } }); }',
      "}",
      "const testClass = new S();",
      "testClass.runTests();",
      "",
    ].join("\n");
    expect(one("src/tests/chat_models.standard.int.test.ts", suite)).toEqual(["breaks"]);
  });
  test("auditor repro: a suite built on another suite, agent.run by any name, and an eval run", () => {
    const suite = 'class TestResponsesStandard(TestOpenAIStandard):\n    @property\n    def chat_model_params(self) -> dict:\n        return {"model": "gpt-4o-mini"}\n';
    expect(one("tests/integration_tests/test_responses_standard.py", suite)).toEqual(["breaks"]);
    const writer = 'async def test_custom():\n    writer = CustomAgent(model=OpenAIChat(id="gpt-4o-mini"))\n    await writer.arun("Hello", session_id="1")\n';
    expect(one("tests/integration/agent/test_custom.py", writer)).toEqual(["breaks"]);
    const ev = 'async def test_eval():\n    evaluation = AccuracyEval(model=OpenAIChat(id="gpt-4o-mini"), input="What is 3+3?")\n    await evaluation.arun(print_summary=False)\n';
    expect(one("tests/integration/agent/test_metrics.py", ev)).toEqual(["breaks"]);
  });
  test("still a note: a mocked client, a client nobody calls, a server run, saved metrics", () => {
    const mocked = 'import { ChatOpenAI } from "@langchain/openai";\nconst fetchMock = vi.fn();\ntest("x", async () => { const m = new ChatOpenAI({ model: "gpt-4o-mini" }); await m.invoke("hi"); });\n';
    expect(one("src/tests/chat.int.test.ts", mocked)).toEqual(["info"]);
    const ctor = 'def test_accepts_model():\n    agent = Agent(model=OpenAIChat(id="gpt-4o"))\n    assert agent.model.id == "gpt-4o"\n';
    expect(one("tests/integration/agent/test_new_models.py", ctor).every((x) => x === "info")).toBe(true);
    const server = 'def test_server():\n    cfg = Config(model="gpt-4o")\n    uvicorn.run("app:app", port=1)\n    subprocess.run("ls")\n';
    expect(one("tests/integration/test_server.py", server)).toEqual(["info"]);
    const unit = 'class TestStore(TestCase):\n    def test_row(self):\n        self.assertEqual(Row(model="gpt-4o").cost, 0)\n';
    expect(one("tests/integration/test_store.py", unit)).toEqual(["info"]);
    const rows = 'def _run(db):\n    db.upsert(Metric(model_id="gpt-4o", tokens=3))\n\ndef test_metrics(db):\n    _run(db)\n    assert db.get()\n';
    expect(one("tests/integration/db/test_metrics.py", rows)).toEqual(["info"]);
  });
});

describe("wf4 r1 measurement: real calls next to text and mock signs", () => {
  test("a curl request body in a workflow's run block is a request, whatever its messages say", () => {
    const yml = [
      "jobs:",
      "  smoke:",
      "    steps:",
      "      - run: |",
      "          curl -sS --header 'Content-Type: application/json' \\",
      `            --data '{"model":"gpt-4o","messages":[{"role":"system","content":"You are a helpful assistant."}]}' \\`,
      '            "${base_url}/chat/completions"',
      "",
    ].join("\n");
    expect(sevOf([[".github/workflows/smoke.yml", yml]])).toEqual([[6, "gpt-4o", "breaks"]]);
  });
  test("integration tests that point api_base at a server they start, or only seed rows, are not live", () => {
    const py = [
      "def _responses_model(scenario, response):",
      '    identity, handle = register(scenario, "audit", response)',
      '    return scenario.model(model="openai/gpt-4o-mini", api_base=handle.api_base(), api_key=identity), identity',
      "",
      "def _seed(tag, days):",
      "    connection.execute(",
      '        "INSERT INTO spend (tag, model) VALUES (%s, %s)",',
      '        (tag, "gpt-4o"),',
      "    )",
      "",
      "def _completion_id(gateway, model):",
      '    return gateway.chat(model, text="hi")["id"]',
      "",
      "def test_output(gateway, scenario):",
      "    model, identity = _responses_model(scenario, RESPONSE)",
      '    _seed("t", 3)',
      "    assert _completion_id(gateway, model)",
      "",
      "def test_guardrail(rig):",
      "    candidate, provider = rig",
      '    model = candidate.model(model="gpt-4.1", api_base=provider.url + "/v1", api_key="synthetic")',
      "    assert _completion_id(candidate, model)",
      "",
    ].join("\n");
    expect(sevOf([["tests/integration/test_status.py", py]]).map((x) => [x[1], x[2]])).toEqual([
      ["gpt-4o-mini", "info"],
      ["gpt-4o", "info"],
      ["gpt-4.1", "info"],
    ]);
  });
  test("still live: a base URL from settings or the environment", () => {
    const py = 'def test_live():\n    client = OpenAI(base_url=settings.base_url)\n    client.chat.completions.create(model="gpt-4o", messages=[])\n';
    expect(sevOf([["tests/integration/test_live.py", py]]).map((x) => x[2])).toEqual(["breaks"]);
  });
  test("a client fixture that runs with a mock and with the real API, skipped without a key, is live", () => {
    const py = [
      "import os",
      "import pytest",
      "",
      '@pytest.fixture(params=["openai", "mock"])',
      "def client(request):",
      '    if request.param == "mock":',
      "        return create_mock_openai_client()",
      '    api_key = os.getenv("OPENAI_API_KEY")',
      "    if api_key:",
      "        return AsyncOpenAI(api_key=api_key)",
      '    pytest.skip("OPENAI_API_KEY not set in environment variables.")',
      "",
      "async def test_on_reset(client) -> None:",
      "    thread = await client.beta.threads.create()",
      '    agent = AssistantAgent(model="gpt-4.1-nano", client=client, thread_id=thread.id)',
      '    await agent.run("hi")',
      "",
    ].join("\n");
    expect(sevOf([["tests/test_openai_assistant_agent.py", py]]).map((x) => x[2])).toEqual(["breaks"]);
  });
});
