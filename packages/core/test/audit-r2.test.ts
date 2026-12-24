// Reproductions from the fourth audit (famous public AI repos, third build pass). Each block starts from the auditor's
// snippet, written as a failing test before the fix. Real dataset, today 22 Dec 2026.
import { describe, expect, test } from "vitest";
import { type Finding, type VirtualFile, classifyPath, planFixes, skipReason } from "../src/index.js";
import { scanCountingChecks as scan } from "./unproven.js";

const TODAY = "2026-12-22";
const run = (files: Array<[string, string]>, includeDocs = false) => {
  const vf: VirtualFile[] = files.map(([path, content]) => ({ path, content }));
  const result = scan(vf, { today: TODAY, includeDocs });
  return { vf, result, plan: planFixes(vf, result, { today: TODAY }) };
};
const models = (fs: Finding[]) => fs.filter((f) => f.ruleId === "model-id" || f.ruleId === "fine-tune-id");
const breaking = (fs: Finding[]) => fs.filter((f) => f.severity === "breaks");
const sev = (fs: Finding[]) => models(fs).map((f) => [f.line, f.match, f.severity]);

describe("live-folder-heuristic and JS2-01: folder and file names alone do not make a mocked test live", () => {
  test("auditor snippet: a plugin folder named integrations is not a live test folder", () => {
    const { result, plan } = run([
      ["tests/unit/integrations/test_otel.py", 'def test_span_name():\n    logger.log_pre_api_call(model="gpt-4o", messages=[])\n'],
    ]);
    expect(sev(result.findings)).toEqual([[2, "gpt-4o", "info"]]);
    expect(result.earliest).toBeUndefined();
    expect(plan.manual).toEqual([]);
  });

  test("auditor snippet: a live folder with a fake server and no key is not live", () => {
    const { result } = run([
      ["tests/lib/live/test_roles.py", 'def test_roles(fake_server):\n    fake_server.send({"session": {"model": "gpt-4o-mini"}})\n'],
    ]);
    expect(sev(result.findings)).toEqual([[2, "gpt-4o-mini", "info"]]);
  });

  test("auditor snippet: a component test named .integration.test renders UI, it does not call the API", () => {
    const bare = 'render(<TeamInfo userModels={["gpt-4o"]} />)\n';
    const real = 'import { render, screen } from "@testing-library/react";\nit("shows", () => {\n  ' + bare + "});\n";
    expect(breaking(run([["src/components/Team.integration.test.tsx", bare]]).result.findings)).toEqual([]);
    expect(breaking(run([["src/components/Team.integration.test.tsx", real]]).result.findings)).toEqual([]);
  });

  test("openai-python tests/lib/live: the Live API feature folder with a local script_server is not live", () => {
    const content = `from websockets.sync.server import ServerConnection
from ..responses.test_websocket_session import script_server

def test_roles() -> None:
    session = {"id": "live_fixture", "model": "gpt-4o-mini", "status": "active"}
    def script(socket: ServerConnection) -> None:
        socket.send(session)
    with script_server(script) as url:
        client.live.connect(model="gpt-4o-mini", base_url=url)
`;
    const { result } = run([["tests/lib/live/test_websocket_roles.py", content]]);
    expect(breaking(result.findings)).toEqual([]);
    expect(models(result.findings).length).toBe(2);
  });

  test("LiteLLM tests/integration: a test on an owned local upstream (wire_server) is not live", () => {
    const content = `import pytest
from integration._support.wire import Reply, Request, Wire, wire_server

_API_KEY = "synthetic-ollama-key"

def _server():
    return wire_server(lambda request: Reply(body=b"{}"))

def test_custom_prompt_template(gateway):
    with _server() as wire, gateway.scenario() as scenario:
        scenario.model(model="openai/gpt-4o", api_base=wire.url, api_key=_API_KEY)
`;
    const { result } = run([["tests/integration/providers/test_custom_prompt_template_wire.py", content]]);
    expect(sev(result.findings)).toEqual([[11, "gpt-4o", "info"]]);
    expect(result.earliest).toBeUndefined();
  });

  test("JS2-01 snippets: mocked fetch, a local WebSocketServer and MongoMemoryServer beat the path", () => {
    const { result } = run([
      [
        "integrations/plug/tests/provider.test.ts",
        "const mockFetch = jest.fn();\nglobal.fetch = mockFetch;\nit('builds', () => { const model = provider('gpt-4o'); });\n",
      ],
      [
        "src/live/session.test.ts",
        "const server = new WebSocketServer({ host: '127.0.0.1' });\nit('x', () => { session({ model: 'gpt-4o' }); });\n",
      ],
      [
        "admin/config.integration.spec.ts",
        "const mongo = await MongoMemoryServer.create();\nconst fn = jest.fn();\nit('x', async () => { await save({ model: 'gpt-4o' }); });\n",
      ],
    ]);
    expect(models(result.findings).map((f) => [f.file, f.severity])).toEqual([
      ["admin/config.integration.spec.ts", "info"],
      ["integrations/plug/tests/provider.test.ts", "info"],
      ["src/live/session.test.ts", "info"],
    ]);
    expect(result.earliest).toBeUndefined();
  });

  test("still live: an integration folder with no mocks, and a live folder that reads or gates on a key", () => {
    const call = "await client.chat.completions.create({ model: 'gpt-4o', messages: [] });\n";
    const { result } = run([
      ["tests/integration/chat.test.ts", call],
      ["src/live/chat.test.ts", `const client = new OpenAI({ apiKey: process.env.OPENAI_API_KEY });\n${call}`],
      [
        "tests/live/test_chat.py",
        '@pytest.mark.skipif(not os.getenv("OPENAI_API_KEY"), reason="key")\ndef test_x(c):\n    c.chat.completions.create(model="gpt-4o", messages=[])\n',
      ],
    ]);
    expect(models(result.findings).map((f) => [f.file, f.severity])).toEqual([
      ["src/live/chat.test.ts", "breaks"],
      ["tests/integration/chat.test.ts", "breaks"],
      ["tests/live/test_chat.py", "breaks"],
    ]);
  });
});

describe("key-read-heuristic: deleting, saving, restoring or faking a key is not a live call", () => {
  test("auditor snippet (simonw/llm): a key with a literal fallback and an httpx2_mock fixture", () => {
    const content =
      'API_KEY = os.environ.get("PYTEST_OPENAI_API_KEY", None) or "badkey"\ndef test_body(httpx2_mock):\n    Responses("gpt-4.1").prompt("hi", key=API_KEY)\n';
    const { result } = run([["tests/test_responses.py", content]]);
    expect(sev(result.findings)).toEqual([[3, "gpt-4.1", "info"]]);
  });

  test("a literal fallback alone makes the read fake, even with no mock in sight", () => {
    const py = 'API_KEY = os.environ.get("PYTEST_OPENAI_API_KEY", None) or "badkey"\ndef test_x():\n    Responses("gpt-4.1").prompt("hi", key=API_KEY)\n';
    const py2 = 'def test_x():\n    c = OpenAI(api_key=os.getenv("OPENAI_API_KEY", "sk-test-123"))\n    c.chat.completions.create(model="gpt-4o", messages=[])\n';
    const js = "const client = new OpenAI({ apiKey: process.env.OPENAI_API_KEY ?? 'test-key' });\nit('x', () => client.chat.completions.create({ model: 'gpt-4o', messages: [] }));\n";
    const { result } = run([
      ["tests/test_a.py", py],
      ["tests/test_b.py", py2],
      ["src/c.test.ts", js],
    ]);
    expect(breaking(result.findings)).toEqual([]);
  });

  test("auditor snippet (langchain): setting and then deleting the key is not a read", () => {
    const content =
      'def test_load():\n    os.environ["OPENAI_API_KEY"] = "env_variable"\n    llm = OpenAI(model="gpt-4o-mini")\n    del os.environ["OPENAI_API_KEY"]\n';
    expect(sev(run([["tests/test_load.py", content]]).result.findings)).toEqual([[3, "gpt-4o-mini", "info"]]);
  });

  test("auditor snippet (crewAI): a read kept only to restore the key later", () => {
    const short = 'def test_x():\n    original = os.environ.get("OPENAI_API_KEY")\n    os.environ["OPENAI_MODEL_NAME"] = "gpt-4o"\n';
    const full = `def test_agent_llm_creation_with_env_vars():
    original_api_key = os.environ.get("OPENAI_API_KEY")
    os.environ["OPENAI_API_KEY"] = "test_api_key"
    os.environ["OPENAI_MODEL_NAME"] = "gpt-4o"
    agent = Agent(role="r", goal="g", backstory="b")
    del os.environ["OPENAI_API_KEY"]
    if original_api_key:
        os.environ["OPENAI_API_KEY"] = original_api_key
`;
    expect(sev(run([["tests/test_agent.py", short]]).result.findings)).toEqual([[3, "gpt-4o", "info"]]);
    expect(sev(run([["tests/agents/test_agent.py", full]]).result.findings)).toEqual([[4, "gpt-4o", "info"]]);
  });

  test("autogen: a dummy-key fixture does not make validation tests live; the key-gated tests stay live", () => {
    const content = `import os
import pytest

@pytest.fixture(autouse=True)
def set_dummy_openai_key(monkeypatch):
    if not os.getenv("OPENAI_API_KEY"):
        monkeypatch.setenv("OPENAI_API_KEY", "sk-test-dummy-key")

skip_if_no_real_openai_key = pytest.mark.skipif(
    os.getenv("OPENAI_API_KEY", "") in ("", "sk-test-dummy-key"),
    reason="No real OPENAI_API_KEY provided; skipping integration test.",
)

@pytest.fixture
def openai_client():
    return AsyncOpenAI(api_key=os.getenv("OPENAI_API_KEY", ""))

@pytest.mark.parametrize("tool_name,model", [("web_search_preview", "gpt-4o")])
async def test_builtin_tool_string_validation(tool_name, model, openai_client):
    OpenAIAgent(name="t", client=openai_client, model=model, tools=[tool_name])

@skip_if_no_real_openai_key
async def test_integration_with_openai_api():
    client = AsyncOpenAI()
    agent = OpenAIAgent(name="i", client=client, model="gpt-4.1", tools=["web_search_preview"])
`;
    const { result } = run([["python/packages/autogen-ext/tests/agents/test_openai_agent_builtin_tool_validation.py", content]]);
    expect(sev(result.findings)).toEqual([
      [18, "gpt-4o", "info"],
      [25, "gpt-4.1", "breaks"],
    ]);
  });

  test("llama_index whisper: a module flag read from the key counts only for the tests that use it", () => {
    const content = `import os
OPENAI_AVAILABLE = os.getenv("OPENAI_API_KEY") is not None

def test_get_file_or_bytes():
    reader = WhisperReader(model="gpt-4o-transcribe", api_key="test")

@pytest.mark.skipif(not OPENAI_AVAILABLE, reason="OpenAI API key not available")
def test_load_data():
    reader = WhisperReader(model="gpt-4o-transcribe")
`;
    const { result } = run([["readers-whisper/tests/test_readers_whisper.py", content]]);
    expect(sev(result.findings)).toEqual([
      [5, "gpt-4o-transcribe", "info"],
      [9, "gpt-4o-transcribe", "breaks"],
    ]);
  });

  test("still live: a module client built from the real key, a fixture that reads it, and a test that skips without it", () => {
    const moduleClient = 'import os\nclient = OpenAI(api_key=os.environ["OPENAI_API_KEY"])\ndef test_x():\n    client.chat.completions.create(model="gpt-4o", messages=[])\n';
    const fixture = `@pytest.fixture
def client():
    return OpenAI(api_key=os.environ["OPENAI_API_KEY"])

def test_x(client):
    client.chat.completions.create(model="gpt-4o", messages=[])
`;
    const { result } = run([
      ["tests/test_a.py", moduleClient],
      ["tests/test_b.py", fixture],
    ]);
    expect(models(result.findings).map((f) => [f.file, f.severity])).toEqual([
      ["tests/test_a.py", "breaks"],
      ["tests/test_b.py", "breaks"],
    ]);
  });

  test("a test marked to always skip never runs, whatever key it reads", () => {
    const content =
      '@pytest.mark.skip(reason="Requires OpenRouter API key")\ndef test_or():\n    llm = LLM(model="openrouter/gpt-4o", api_key=os.getenv("OPENROUTER_API_KEY"))\n';
    expect(sev(run([["tests/test_llm.py", content]]).result.findings)).toEqual([[3, "gpt-4o", "info"]]);
  });
});

describe("bulk-yaml-catalog: the catalog check survives the bulk speed guard", () => {
  const entries = (n: number) => Array.from({ length: n }, (_, i) => `  - name: vendor${i}/gpt-4o\n    weak_model_name: gpt-4o-mini\n`).join("");

  test("auditor snippet: 251 entries (502 mentions) report '- name' lines as info, like 240 entries do", () => {
    const small = run([["resources/model-settings.yml", entries(240)]]).result;
    const big = run([["resources/model-settings.yml", entries(251)]]).result;
    const names = (fs: Finding[]) => models(fs).filter((f) => f.match === "gpt-4o");
    const weak = (fs: Finding[]) => models(fs).filter((f) => f.match === "gpt-4o-mini");
    expect(new Set(names(small.findings).map((f) => f.severity))).toEqual(new Set(["info"]));
    expect(new Set(names(big.findings).map((f) => f.severity))).toEqual(new Set(["info"]));
    expect(names(big.findings)).toHaveLength(251);
    // weak_model_name is a setting in both sizes
    expect(new Set(weak(small.findings).map((f) => f.severity))).toEqual(new Set(["breaks"]));
    expect(new Set(weak(big.findings).map((f) => f.severity))).toEqual(new Set(["breaks"]));
  });

  test("a model ID used as a YAML key is a table or catalog key in a bulk file too", () => {
    const rows = Array.from({ length: 260 }, (_, i) => `gpt-4o:\n  max_tokens: ${i}\ngpt-4.1:\n  input_cost: ${i}\n`).join("");
    const { result } = run([["prices.yml", rows]]);
    expect(breaking(result.findings)).toEqual([]);
  });
});

describe("issue-templates-config: GitHub issue and discussion templates are docs", () => {
  const tmpl = 'body:\n  - type: input\n    attributes:\n      label: LLM Model\n      placeholder: "e.g. gpt-4.1-mini, gemini-3-flash-preview, etc."\n';

  test("auditor snippet: skipped by default, like other docs", () => {
    for (const p of [
      ".github/ISSUE_TEMPLATE/bug.yml",
      ".github/ISSUE_TEMPLATE/config.yml",
      ".github/DISCUSSION_TEMPLATE/ideas.yml",
      ".github/PULL_REQUEST_TEMPLATE/feature.yml",
      ".github/pull_request_template.yml",
      "docs/ISSUE_TEMPLATE.yml",
    ]) {
      expect(classifyPath(p)).toBe("docs");
      expect(skipReason(p, tmpl, {})).toBe("docs");
    }
    const { result } = run([[".github/ISSUE_TEMPLATE/bug.yml", tmpl]]);
    expect(result.findings).toEqual([]);
    expect(result.filesSkipped).toBe(1);
  });

  test("workflows and other .github files are still config", () => {
    expect(classifyPath(".github/workflows/ci.yml")).toBe("config");
    expect(classifyPath(".github/dependabot.yml")).toBe("config");
  });
});

describe("azure-only-gets-openai-date: Azure deployment names and Azure-only clients take Azure dates", () => {
  const azureEvent = (fs: Finding[]) => models(fs).map((f) => [f.line, f.eventId, f.severity]);

  test("auditor snippet: a value set on an AZURE_*DEPLOYMENT* variable", () => {
    const { result, plan } = run([["setup_env.py", 'import os\nos.environ["AZURE_OPENAI_DEPLOYMENT_NAME"] = "gpt-4o-2024-08-06"\n']]);
    expect(azureEvent(result.findings)).toEqual([[2, "azure-openai-2027-04-14-gpt-4o-2024-08-06", "breaks"]]);
    expect(plan.edits).toEqual([]);
    expect(plan.manual.map((m) => m.ruleId)).toEqual(["azure-deployment"]);
    expect(plan.manual[0]!.message).toMatch(/deployment name/);
    expect(plan.manual[0]!.message).not.toMatch(/by hand/);
  });

  test("auditor snippet: a file that imports azure.ai.agents (or azure.ai.projects) talks to Azure", () => {
    const agents = 'from azure.ai.agents.aio import AgentsClient\nclass AzureFoundryAgent:\n    def __init__(self, endpoint, model: str = "gpt-4o-mini"):\n        self.model = model\n';
    const projects = agents.replace("azure.ai.agents.aio import AgentsClient", "azure.ai.projects import AIProjectClient");
    for (const content of [agents, projects]) {
      const { result } = run([["foundry_agent.py", content]]);
      const ids = models(result.findings).map((f) => f.eventId);
      expect(ids).toHaveLength(1);
      expect(ids[0]).toMatch(/^azure-openai-/);
    }
  });

  test("a getenv default for an AZURE_*DEPLOY* variable takes the Azure date (llama_index conftest)", () => {
    const { result } = run([["src/settings.py", 'import os\nMODEL = os.environ.get("AZURE_LLM_DEPLOYMENT", "gpt-5-mini")\n']]);
    const ids = models(result.findings).map((f) => f.eventId);
    expect(ids).toHaveLength(1);
    expect(ids[0]).toMatch(/^azure-openai-/);
    expect(result.findings[0]!.message).not.toMatch(/already stopped/);
  });

  test("deployment= arguments and JS env defaults named AZURE_*DEPLOYMENT* are Azure", () => {
    const { result } = run([
      ["a.py", 'llm = Thing(deployment="gpt-4o-2024-08-06")\n'],
      ["b.ts", 'const deployment = process.env.AZURE_OPENAI_DEPLOYMENT ?? "gpt-4o-2024-08-06";\n'],
    ]);
    expect(models(result.findings).map((f) => [f.file, f.eventId])).toEqual([
      ["a.py", "azure-openai-2027-04-14-gpt-4o-2024-08-06"],
      ["b.ts", "azure-openai-2027-04-14-gpt-4o-2024-08-06"],
    ]);
  });

  test("notebooks: an Azure client in a later cell makes the whole notebook Azure (autogen cookbook)", () => {
    const nb = JSON.stringify({
      cells: [
        {
          cell_type: "code",
          metadata: {},
          outputs: [],
          source: ['import os\n', 'os.environ["AZURE_OPENAI_ENDPOINT"] = "https://x.openai.azure.com/"\n', 'model_name = "gpt-4o-2024-08-06"'],
        },
        {
          cell_type: "code",
          metadata: {},
          outputs: [],
          source: [
            "from autogen_ext.models.openai import AzureOpenAIChatCompletionClient\n",
            'client = AzureOpenAIChatCompletionClient(azure_deployment=os.getenv("AZURE_OPENAI_DEPLOYMENT_NAME"), model=model_name)',
          ],
        },
      ],
      metadata: { kernelspec: { language: "python" } },
      nbformat: 4,
      nbformat_minor: 5,
    });
    const { result } = run([["cookbook/structured-output-agent.ipynb", nb]]);
    expect(models(result.findings).map((f) => f.eventId)).toEqual(["azure-openai-2027-04-14-gpt-4o-2024-08-06"]);
  });
});

describe("JS2-03: e2e, specs, mocks and __data__ folders, and fixture or fake files, are tests", () => {
  test("auditor snippets are test context and info", () => {
    const files: Array<[string, string]> = [
      ["e2e/specs/mock/agents.ts", "route.fulfill({ json: { provider: 'openAI', model: 'gpt-4o' } });\n"],
      ["e2e/src/mocks/llm.ts", "export const m = { id: 'msg_mock', model: 'gpt-4o-mini', role: 'assistant' };\n"],
      ["api/import/__data__/export.json", '{ "model": "gpt-4o" }\n'],
      ["api/clients/specs/FakeClient.js", "const model = modelOptions.model || 'gpt-4o-mini';\n"],
      ["client/src/components/Chat/Menus/Models/fakeData.ts", "export const d = { model: 'gpt-4o' };\n"],
      ["e2e/discord/fixture.mjs", "export const x = { model: 'gpt-4o' };\n"],
      ["src/performance/chatFixture.ts", "export const x = { model: 'gpt-4o' };\n"],
      ["src/llm.mock.ts", "export const x = { model: 'gpt-4o' };\n"],
      ["src/testing/helpers.ts", "export const x = { model: 'gpt-4o' };\n"],
    ];
    for (const [p] of files) expect(classifyPath(p)).toBe("test");
    const { result } = run(files);
    expect(breaking(result.findings)).toEqual([]);
    expect(models(result.findings)).toHaveLength(files.length);
  });

  test("ordinary names that only contain the words are not tests", () => {
    for (const p of ["src/mocker.py", "src/fakeredis_client.py", "src/specialist.ts", "src/prefixtures.ts", "app/e2e_config.py"]) {
      expect(classifyPath(p)).toBe("code");
    }
  });
});

describe("JS2-04: a list of models that a loop sends to the API keeps the event severity", () => {
  test("auditor snippet: for...of over a const array into chat.completions.create", () => {
    const content =
      "const models = ['gpt-4o', 'gpt-4.1-mini'];\nfor (const modelId of models) {\n  await client.chat.completions.create({ model: modelId, messages });\n}\n";
    expect(sev(run([["a.ts", content]]).result.findings)).toEqual([
      [1, "gpt-4o", "breaks"],
      [1, "gpt-4.1-mini", "breaks"],
    ]);
  });

  test("vercel example: each ID is wrapped in a provider call; .map and Python for...in too", () => {
    const vercel =
      "const models = [\n  'gpt-4o',\n  'gpt-4.1',\n];\nfor (const modelId of models) {\n  const result = await generateText({ model: openai(modelId), prompt });\n}\n";
    const map = "const MODELS = ['gpt-4o', 'gpt-4.1'];\nawait Promise.all(MODELS.map(async (m) => client.responses.create({ model: m, input })));\n";
    const py = 'MODELS = ["gpt-4o", "gpt-4.1"]\nfor m in MODELS:\n    client.chat.completions.create(model=m, messages=[])\n';
    const { result } = run([
      ["vercel.ts", vercel],
      ["map.ts", map],
      ["loop.py", py],
    ]);
    expect(new Set(models(result.findings).map((f) => f.severity))).toEqual(new Set(["breaks"]));
    expect(models(result.findings)).toHaveLength(6);
  });

  test("a list that a loop only prints or checks stays a catalog", () => {
    const content = "const models = ['gpt-4o', 'gpt-4.1'];\nfor (const m of models) console.log(m);\n";
    expect(breaking(run([["a.ts", content]]).result.findings)).toEqual([]);
  });
});

describe("JS2-05: model settings in YAML stored in a JSON string", () => {
  test("auditor snippet (dify recommended apps): name under a model block is a setting, not text", () => {
    const yaml = "workflow:\n  graph:\n    nodes:\n    - data:\n        model:\n          completion_params:\n            temperature: 0.7\n          name: gpt-4o\n          provider: openai\n";
    const content = JSON.stringify({ app1: { export_data: yaml } }, null, 2) + "\n";
    const { result, plan } = run([["api/constants/recommended_apps.json", content]]);
    const fs = models(result.findings);
    expect(fs.map((f) => [f.match, f.severity, f.eventId])).toEqual([["gpt-4o", "breaks", "openai-2027-01-14-gpt-4o"]]);
    expect(fs[0]!.message).not.toMatch(/appears in text/);
    expect(plan.edits).toEqual([]);
    expect(plan.manual.length).toBeGreaterThan(0);
  });

  test("YAML in a JSON string that only describes models stays info", () => {
    const yaml = "models:\n  - name: gpt-4o\n    label: GPT-4o\n  - name: gpt-4.1\n    label: GPT-4.1\n";
    const content = JSON.stringify({ catalog: yaml }) + "\n";
    expect(breaking(run([["catalog.json", content]]).result.findings)).toEqual([]);
  });
});

describe("JS2-06: an OpenAI-compatible client with a custom endpoint", () => {
  test("auditor snippet (anything-llm): base URL from a generic env var makes model lines info", () => {
    const content =
      "const openai = new OpenAI({ apiKey: process.env.TTS_KEY, baseURL: process.env.TTS_OPEN_AI_COMPATIBLE_ENDPOINT });\nthis.model = process.env.TTS_OPEN_AI_COMPATIBLE_MODEL ?? 'tts-1';\n";
    const { result } = run([["server/utils/TextToSpeech/openAiGeneric/index.js", content]]);
    expect(sev(result.findings)).toEqual([[2, "tts-1", "info"]]);
    expect(result.findings[0]!.message).toMatch(/only if this endpoint is api\.openai\.com/);
    expect(result.earliest).toBeUndefined();
  });

  test("a local server (Lemonade, Ollama) is a custom endpoint too", () => {
    const content =
      'const { OpenAI: OpenAIApi } = require("openai");\nthis.openai = new OpenAIApi({ baseURL: "http://localhost:8000/api/v1", apiKey: "none" });\nthis.model = process.env.STT_LEMONADE_MODEL_PREF ?? "whisper-1";\n';
    const py = 'client = OpenAI(base_url="http://127.0.0.1:11434/v1", api_key="ollama")\nclient.chat.completions.create(model="gpt-4o", messages=[])\n';
    const { result } = run([
      ["server/utils/SpeechToText/lemonade/index.js", content],
      ["local.py", py],
    ]);
    expect(breaking(result.findings)).toEqual([]);
  });

  test("OpenAI's own base URL variable, or no base URL, still breaks", () => {
    const own = "const openai = new OpenAI({ apiKey: process.env.OPENAI_API_KEY, baseURL: process.env.OPENAI_BASE_URL });\nthis.model = 'tts-1';\n";
    const none = "const openai = new OpenAI({ apiKey: process.env.OPENAI_API_KEY });\nthis.model = process.env.TTS_MODEL ?? 'tts-1';\n";
    const fallback = "const openai = new OpenAI({ baseURL: process.env.LLM_ENDPOINT || 'https://api.openai.com/v1' });\nthis.model = 'tts-1';\n";
    const { result } = run([
      ["own.js", own],
      ["none.js", none],
      ["fallback.js", fallback],
    ]);
    expect(models(result.findings).map((f) => [f.file, f.severity])).toEqual([
      ["fallback.js", "breaks"],
      ["none.js", "breaks"],
      ["own.js", "breaks"],
    ]);
  });
});

describe("JS2-14: catalog descriptors and allow-lists are info and never set the headline", () => {
  test("auditor snippet (chatbot-ui): an LLM descriptor with pricing and a display name", () => {
    const content =
      'const GPT4o: LLM = {\n  modelId: "gpt-4o", modelName: "GPT-4o", provider: "openai",\n  hostedId: "gpt-4o", pricing: { inputCost: 5, outputCost: 15 }\n};\n';
    const { result } = run([["lib/models/llm/openai-llm-list.ts", content]]);
    expect(sev(result.findings)).toEqual([
      [2, "gpt-4o", "info"],
      [3, "gpt-4o", "info"],
    ]);
    expect(result.earliest).toBeUndefined();
  });

  test("values inside an entry keyed by a model ID (vercel bedrock and vertex catalogs)", () => {
    const { result } = run([
      ["packages/google-vertex/src/google-vertex-model-matrix.ts", "export const defs = {\n  'gemini-2.5-pro': { googleModelId: 'gemini-2.5-pro' },\n  'gpt-4o': { googleModelId: 'gpt-4o' },\n};\n"],
      [
        "packages/amazon-bedrock/src/amazon-bedrock-model-catalog.ts",
        "export const catalog = {\n  'anthropic.claude-x-v1:0': {\n    image: true,\n    claude: true,\n    anthropicModelId: 'gpt-4o',\n    strictTools: true,\n  },\n};\n",
      ],
    ]);
    expect(breaking(result.findings)).toEqual([]);
  });

  test("an array turned into a table with Object.fromEntries (vercel azure catalog)", () => {
    const content =
      "export const azureDeploymentModelCatalog = {\n  ...Object.fromEntries(\n    [\n      'tts-1',\n      'tts-1-hd',\n      'gpt-4o-mini-tts',\n    ].map(id => [id, openaiModelCatalog[id]]),\n  ),\n};\n";
    expect(breaking(run([["packages/azure/src/azure-deployment-model-catalog.ts", content]]).result.findings)).toEqual([]);
  });

  test("a deployment name nested in a descriptor (lobe-chat model bank)", () => {
    const content =
      "const azureChatModels = [\n  {\n    abilities: { functionCall: true },\n    config: {\n      deploymentName: 'gpt-4o',\n    },\n    contextWindowTokens: 128_000,\n    displayName: 'GPT-4o',\n    id: 'gpt-4o',\n    pricing: { units: [] },\n    type: 'chat',\n  },\n];\n";
    expect(breaking(run([["packages/model-bank/src/aiModels/azure.ts", content]]).result.findings)).toEqual([]);
  });

  test("a list of {id} options returned as available models (open-webui)", () => {
    const content =
      "async def get_available_models(request):\n    available_models = []\n    if engine == 'openai':\n        available_models = [{'id': 'tts-1'}, {'id': 'tts-1-hd'}]\n    return available_models\n";
    expect(breaking(run([["backend/open_webui/routers/audio/__init__.py", content]]).result.findings)).toEqual([]);
  });

  test("a comma-separated allow-list, written as joined strings (dify hosted service)", () => {
    const content = `class HostedOpenAiConfig(BaseSettings):
    HOSTED_OPENAI_TRIAL_MODELS: str = Field(
        description="Comma-separated list of available models for trial access",
        default="gpt-4.1,"
        "gpt-4.1-mini,"
        "gpt-4o,"
        "gpt-5-nano",
    )
    HOSTED_OPENAI_PAID_MODELS: str = Field(default="gpt-4o,gpt-4o-mini,gpt-4.1")
`;
    const { result } = run([["api/configs/feature/hosted_service/__init__.py", content]]);
    expect(breaking(result.findings)).toEqual([]);
    expect(models(result.findings).length).toBe(7);
  });

  test("a real request next to a display name is still a request", () => {
    const content = "await client.chat.completions.create({ model: 'gpt-4o', messages, user: 'GPT-4o test' });\nconst llm = new ChatOpenAI({ modelName: 'gpt-4o', temperature: 0 });\n";
    expect(models(run([["a.ts", content]]).result.findings).map((f) => f.severity)).toEqual(["breaks", "breaks"]);
  });
});

describe("Python tests: a value on a def line belongs to that test, not to the one above it", () => {
  test("a default argument after a key-gated sibling test is judged on its own", () => {
    const content = `@pytest.mark.skipif(not os.getenv("OPENAI_API_KEY"), reason="key")
def test_live(c):
    c.chat.completions.create(model="gpt-4.1", messages=[])

def test_default(model="gpt-4o"):
    assert model
`;
    expect(sev(run([["tests/test_models.py", content]]).result.findings)).toEqual([
      [3, "gpt-4.1", "breaks"],
      [5, "gpt-4o", "info"],
    ]);
  });
});

describe("key reads with an empty fallback", () => {
  test("process.env.KEY ?? '' in a test with no mocks is still a live read (a TypeScript idiom)", () => {
    const js = "const client = new OpenAI({ apiKey: process.env.OPENAI_API_KEY ?? '' });\nit('x', () => client.chat.completions.create({ model: 'gpt-4o', messages: [] }));\n";
    expect(models(run([["src/chat.e2e-live.test.ts", js]]).result.findings).map((f) => f.severity)).toEqual(["breaks"]);
  });

  test("the same read in a file that sets a dummy key is fake", () => {
    const js =
      "vi.stubEnv('OPENAI_API_KEY', 'sk-dummy');\nconst client = new OpenAI({ apiKey: process.env.OPENAI_API_KEY ?? '' });\nit('x', () => client.chat.completions.create({ model: 'gpt-4o', messages: [] }));\n";
    const py = 'def test_x(monkeypatch):\n    monkeypatch.setenv("OPENAI_API_KEY", "sk-dummy")\n    c = OpenAI(api_key=os.getenv("OPENAI_API_KEY", ""))\n    c.chat.completions.create(model="gpt-4o", messages=[])\n';
    const { result } = run([
      ["src/chat.test.ts", js],
      ["tests/test_chat.py", py],
    ]);
    expect(breaking(result.findings)).toEqual([]);
  });
});

describe("shapes found when re-running the fixed CLI on the cited files", () => {
  test("anything-llm: the base URL is read into this.endpoint first", () => {
    const content = `class GenericOpenAiTTS {
  constructor() {
    const { OpenAI: OpenAIApi } = require("openai");
    this.endpoint = process.env.TTS_OPEN_AI_COMPATIBLE_ENDPOINT;
    this.openai = new OpenAIApi({
      apiKey: process.env.TTS_OPEN_AI_COMPATIBLE_KEY || null,
      baseURL: this.endpoint,
    });
    this.model = process.env.TTS_OPEN_AI_COMPATIBLE_MODEL ?? "tts-1";
  }
}
`;
    const { result } = run([["server/utils/TextToSpeech/openAiGeneric/index.js", content]]);
    expect(sev(result.findings)).toEqual([[9, "tts-1", "info"]]);
  });

  test("vercel bedrock: entries keyed by cross-region IDs (us.anthropic...) are catalog entries too", () => {
    const content = `export const catalog = {
  'us.anthropic.claude-3-sonnet-20240229-v1:0': {
    image: true,
    functionTools: ['streaming'],
    claude: true,
    anthropicModelId: 'claude-3-sonnet-20240229',
  },
};
`;
    expect(breaking(run([["packages/amazon-bedrock/src/amazon-bedrock-model-catalog.ts", content]]).result.findings)).toEqual([]);
  });
});
