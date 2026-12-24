// Causes of wrong warnings found on 22 Dec 2026 in 60 public repos the rules had not been tuned on (45 ordinary, 15
// famous). Each block keeps a "still a break" guard for the nearest real break. Real dataset, today 22 Dec 2026.
import { describe, expect, test } from "vitest";
import { type Finding, type VirtualFile, classifyPath, planFixes } from "../src/index.js";
import { scanCountingChecks as scan } from "./unproven.js";

const TODAY = "2026-12-22";
const run = (files: Array<[string, string]>) => {
  const vf: VirtualFile[] = files.map(([path, content]) => ({ path, content }));
  const result = scan(vf, { today: TODAY });
  return { result, plan: planFixes(vf, result, { today: TODAY }) };
};
const models = (fs: Finding[]) => fs.filter((f) => f.ruleId === "model-id" || f.ruleId === "fine-tune-id");
/** [line, severity] of each model named in one file. */
const sev = (path: string, text: string) => models(run([[path, text]]).result.findings).map((f) => [f.line, f.severity]);
const breaks = (path: string, text: string) => run([[path, text]]).result.findings.filter((f) => f.severity === "breaks").map((f) => f.line);
const message = (path: string, text: string) => run([[path, text]]).result.findings[0]!.message;

describe("whole files that send nothing", () => {
  test("a Drizzle schema snapshot repeats a column default that the .sql migration sets", () => {
    const snap = '{\n  "id": "a",\n  "prevId": "b",\n  "version": "7",\n  "dialect": "postgresql",\n  "tables": {\n    "model": { "default": "\'gpt-4o\'" }\n  }\n}\n';
    expect(breaks("packages/db/migrations/meta/0052_snapshot.json", snap)).toEqual([]);
    expect(breaks("packages/db/migrations/0052_x.sql", `ALTER TABLE "chat" ADD COLUMN "model" text DEFAULT 'gpt-4o' NOT NULL;\n`)).toEqual([1]);
  });
  test("a trace export is a recording", () => {
    const trace = '[{\n  "traceId": "1", "spanId": "2", "startTime": "2025-06-11T10:00:00Z", "endTime": "2025-06-11T10:00:01Z",\n  "input": { "model": "gpt-4o-mini" }\n}]\n';
    expect(breaks("seeder/agno.json", trace)).toEqual([]);
    expect(breaks("runs/one.traj", '{\n  "model": { "name": "gpt-4o" }\n}\n')).toEqual([]);
    expect(breaks("config/agent.json", '{\n  "model": "gpt-4o"\n}\n')).toEqual([2]);
  });
  test("package metadata and caches are generated", () => {
    expect(breaks("sdk/src/app.egg-info/PKG-INFO", 'Name: app\n\n    agent(model="gpt-4o-mini")\n')).toEqual([]);
    expect(breaks("app/resources/plugin_cache.json", '{\n  "evaluator_model_name": "gpt-4o"\n}\n')).toEqual([]);
  });
  test("a JSON price table is data", () => {
    const rows = [1, 2, 3, 4].map((i) => `  {\n    "id": "${i}",\n    "modelName": "gpt-4o",\n    "matchPattern": "(?i)^(gpt-4o)$",\n    "pricingTiers": [{ "name": "Standard", "prices": { "input": 0.00000${i}, "output": 0.0000${i} } }]\n  }`);
    expect(breaks("src/constants/default-model-prices.json", `[\n${rows.join(",\n")}\n]\n`)).toEqual([]);
  });
  test("code named for prices or tokens that calls no model keeps working", () => {
    const src = "export function modelFor(tool: string) {\n  switch (tool) {\n    case 'codex': return 'gpt-4.1';\n  }\n  return 'gpt-6-luna';\n}\n";
    expect(breaks("src/budget/pricing.ts", src)).toEqual([]);
    expect(message("src/budget/pricing.ts", src)).toMatch(/works out prices or counts tokens/);
    expect(breaks("src/budget/router.ts", src)).toEqual([3]);
    const calls = `import OpenAI from "openai";\nconst client = new OpenAI();\nawait client.chat.completions.create({ model: "gpt-4o", messages });\n`;
    expect(breaks("src/cost_estimator.ts", calls)).toEqual([3]);
  });
});

describe("test files by other names", () => {
  const suite = 'import { describe, it } from "vitest";\ndescribe("x", () => { it("y", () => { check({ model: "gpt-4o" }); }); });\n';
  test("names and folders", () => {
    for (const p of ["web/src/a.servertest.ts", "web/src/a.clienttest.tsx", "web/src/__e2e__/a.ts", "gateway/benches/request.rs"]) {
      expect([p, classifyPath(p)]).toEqual([p, "test"]);
    }
  });
  test("a file that imports a test runner is a test whatever its name", () => {
    expect(breaks("src/lib/usage.integration.ts", suite)).toEqual([]);
  });
  test("still a break: an eval that calls the API, and a module called test-agent.ts", () => {
    const evalFile = 'import { describe, it } from "vitest";\nimport OpenAI from "openai";\nconst c = new OpenAI();\ndescribe("x", () => { it("y", async () => {\n  await c.chat.completions.create({ model: "gpt-4o", messages });\n}); });\n';
    expect(breaks("evals/quality.ts", evalFile)).toEqual([5]);
    const agent = "import { Agent } from '@mastra/core/agent';\nexport const agent = new Agent({\n  name: 'Chat',\n  model: 'openai/gpt-4o-mini',\n});\n";
    expect(breaks("src/agents/test-agent.ts", agent)).toEqual([4]);
  });
});

describe("lists of names in Go, Java, Kotlin and C#", () => {
  test("returned or stored as a whole", () => {
    expect(breaks("a.go", 'func (b *B) ListModels() ([]string, error) {\n\treturn []string{\n\t\t"gpt-4o",\n\t\t"gpt-4o-mini",\n\t}, nil\n}\n')).toEqual([]);
    expect(breaks("b.go", 'var defaults = []string{\n\t"us.anthropic.claude-3-5-sonnet-20240620-v1:0",\n\t"us.meta.llama3-3-70b-instruct-v1:0",\n}\n')).toEqual([]);
    expect(breaks("A.java", 'class A {\n  static final List<String> MODELS = List.of("gpt-4o", "gpt-4.1");\n}\n')).toEqual([]);
    expect(breaks("A.kt", 'val models = listOf("gpt-4o", "gpt-4.1")\n')).toEqual([]);
  });
  test("still a break: a loop that tries each, and one constant", () => {
    expect(breaks("a.go", 'var models = []string{"gpt-4o", "gpt-4.1"}\n\nfunc f() {\n\tfor _, m := range models {\n\t\tcall(m)\n\t}\n}\n')).toEqual([1, 1]);
    expect(breaks("A.kt", 'const val MODEL_FAST = "openai/gpt-3.5-turbo"\n')).toEqual([1]);
  });
});

describe("names that are compared, not sent", () => {
  test("a grep pattern in a shell script", () => {
    expect(breaks("audit.sh", "STALE='GPT-4|GPT-3|gpt-4|gpt-3|text-davinci'\ngrep -E \"$STALE\" file\n")).toEqual([]);
    expect(breaks("run.sh", 'MODEL="gpt-4"\nask --model "$MODEL"\n')).toEqual([1]);
  });
  test("a condition on a model field", () => {
    expect(sev("a.ts", "const b = {\n  condition: { field: 'model', value: 'dall-e-3' },\n  also: { field: 'model', value: ['gpt-4o', 'gpt-4.1'] },\n};\n").every(([, s]) => s === "info")).toBe(true);
    expect(breaks("a.ts", "const b = { field: 'llm', model: 'gpt-4o' };\n")).toEqual([1]);
  });
  test("a prefix constant, and an ID the code tidies", () => {
    expect(breaks("a.ts", 'const O3_MODEL_PREFIX = "o3-mini";\n')).toEqual([]);
    expect(breaks("a.ts", 'const model = id.startsWith("o3-mini") ? "o3-mini" : id;\n')).toEqual([]);
    expect(breaks("a.ts", 'const model = fast ? "gpt-4o-mini" : id;\n')).toEqual([1]);
  });
});

describe("tokenizer settings", () => {
  test("a parameter, an environment default, a dataclass field, a tokenizer class and a counting call", () => {
    expect(breaks("a.py", 'def chunk(text, tokenizer_model: str = "gpt-4o-mini"):\n    return text\n')).toEqual([]);
    expect(breaks("b.py", 'import os\nname = os.getenv("TIKTOKEN_MODEL_NAME", "gpt-4o-mini")\n')).toEqual([]);
    expect(breaks("c.py", '@dataclass\nclass C:\n    tiktoken_model_name: str = field(default="gpt-4o-mini")\n')).toEqual([]);
    expect(breaks("d.py", 'tok = TiktokenTokenizer("gpt-4o-mini")\n')).toEqual([]);
    expect(breaks("e.py", 'n = count_message_tokens(messages, model="gpt-3.5-turbo-0125")\n')).toEqual([]);
  });
  test("still a break: the model setting next to it", () => {
    expect(breaks("a.py", '@dataclass\nclass C:\n    llm_model_name: str = field(default="gpt-4o-mini")\n')).toEqual([3]);
    expect(breaks("b.py", 'import os\nname = os.getenv("LLM_MODEL", "gpt-4o-mini")\n')).toEqual([2]);
  });
});

describe("entries of a model list", () => {
  test("a row with prices, a described entry, a record under its own ID, an ID with its label and limits", () => {
    expect(breaks("a.ts", 'const r = [{ name: "X", slug: "gpt-4o", input: 43.75, output: 350 }];\n')).toEqual([]);
    expect(breaks("b.ts", "const m = with('openai', { id: 'o4-mini', name: 'o4-mini', contextWindow: 200000 });\n")).toEqual([]);
    expect(breaks("c.py", "MODELS = {\n    'gpt-4o': LLMModel(Provider.OPENAI, 'gpt-4o'),\n}\n")).toEqual([]);
    expect(breaks("d.ts", 'const c = chat("gpt-4o", "GPT 4o", 1_048_576, 65_536);\n')).toEqual([]);
    expect(breaks("e.ts", 'const p = flat("openai", ["gpt-4o", "gpt-4.1"], OPENAI, 0.25, 0.025, 1.5);\n')).toEqual([]);
  });
  test("still a break: a request, a client under the model's name, an agent definition", () => {
    expect(breaks("a.ts", 'ask({ name: "gpt-4o", input: "hello", output: "text" });\nrun({ model: "gpt-4o", input: "hi" });\n')).toContain(2);
    expect(breaks("b.py", "CLIENTS = {\n    'gpt-4o': ChatOpenAI(model='gpt-4o'),\n}\n")).toEqual([2]);
    expect(breaks("c.py", 'requests.post(url, json={\n    "name": "F1", "role": "custom", "model_id": "gpt-4o",\n    "system_prompt": "Say hello"\n})\n')).toEqual([2]);
  });
});

describe("text and links", () => {
  test("a maker's name before the model, a trace step, a chip and markup built in code", () => {
    expect(breaks("A.kt", 'val c = Config(modelName = "OpenAI o1")\n')).toEqual([]);
    expect(breaks("a.ts", 'const span = { name: "chat gpt-4o" };\n')).toEqual([]);
    expect(breaks("a.ts", 'const parts = [{ kind: "chip", text: "gpt-4o" }];\n')).toEqual([]);
    expect(breaks("a.js", "const h = '<input class=\"m\" placeholder=\"e.g. gpt-4o\" />';\n")).toEqual([]);
    expect(breaks("a.tsx", 'const F = () => <input placeholder={local ? "llama" : "gpt-4o"} />;\n')).toEqual([]);
  });
  test("pages of the app and report files named after a model", () => {
    expect(breaks("next.config.ts", "const r = { destination: `${DOCS_URL}/models/openai/gpt-4o` };\n")).toEqual([]);
    expect(breaks("a.ts", "await check(['/models/openai/gpt-4o', '/pricing']);\n")).toEqual([]);
    expect(breaks("a.json", '{\n  "files": ["reports/gpt-4o/report.jsonl"]\n}\n')).toEqual([]);
  });
  test("still a break: an API path with the model in it", () => {
    expect(breaks("a.ts", "const url = `https://generativelanguage.googleapis.com/v1beta/models/gemini-1.5-flash:generateContent`;\n")).toEqual([1]);
  });
});

describe("other wrong warnings", () => {
  test("deployment_name puts the line on Azure's date", () => {
    const py = 'deployment_name = "gpt-4o"\nclient = make(deployment_name)\n';
    const f = models(run([["a.py", py]]).result.findings)[0]!;
    expect(f.eventId).toMatch(/^azure/);
  });
  test("a railway.json that is not Railway's config", () => {
    expect(breaks("sdk-names/railway.json", '{\n  "name": "railway"\n}\n')).toEqual([]);
  });
  test("a route the app serves, and one it calls", () => {
    expect(breaks("server.py", '@router.post("/v1/audio/translations")\nasync def translate(req):\n    return await engine(req)\n')).toEqual([]);
  });
  test("a class that describes the server's answer", () => {
    expect(breaks("protocol.py", 'class VideoResponse(BaseModel):\n    id: str\n    model: str = "sora-2"\n')).toEqual([]);
    expect(breaks("protocol.py", 'class VideoRequest(BaseModel):\n    id: str\n    model: str = "sora-2"\n')).toEqual([3]);
  });
});
