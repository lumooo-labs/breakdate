// Type-level lists of model names (Python Literal[...], TypeScript and Flow string-literal unions) only list
// names a type accepts. They call nothing, so nothing stops working on the date because of them: info, not breaks.
// Runtime values next to them (defaults, dict values, arrays, enum members) are left exactly as before.
import { describe, expect, test } from "vitest";
import { type Finding, type VirtualFile, applyEdits, planFixes } from "../src/index.js";
import { scanCountingChecks as scan } from "./unproven.js";
import { TODAY, fixtureEvents } from "./fixtures/events.js";

/** Speed limits are for a developer machine running nothing else. CI machines are slower and shared, so they get 4 times as long. */
const SLOW = (globalThis as { process?: { env: Record<string, string | undefined> } }).process?.env.CI ? 4 : 1;

const opts = { today: TODAY, events: fixtureEvents };
const modelFindings = (r: { findings: Finding[] }) => r.findings.filter((f) => f.ruleId === "model-id");
const sev = (path: string, content: string) =>
  modelFindings(scan([{ path, content }], opts)).map((f) => [f.line, f.match, f.severity] as const);
const TYPE_LIST = /type list of accepted model names, not a call/i;

function allTypeList(path: string, content: string): Finding[] {
  const f = modelFindings(scan([{ path, content }], opts));
  expect(f.length, content).toBeGreaterThan(0);
  for (const x of f) {
    expect(x.severity, `${path}:${x.line} ${x.match}`).toBe("info");
    expect(x.fixable).toBe(false);
    expect(x.message).toMatch(TYPE_LIST);
  }
  return f;
}

describe("Python Literal[...] lists are info", () => {
  test("a parameter annotation with Union[str, Literal[...]] | Omit = omit (openai-python assistants.py)", () => {
    const content = [
      "from typing import Union",
      "from typing_extensions import Literal",
      "",
      "class Assistants:",
      "    def create(",
      "        self,",
      "        *,",
      "        model: Union[",
      "            str,",
      "            Literal[",
      '                "gpt-4.1",',
      '                "gpt-4.1-mini",',
      '                "gpt-4o",',
      '                "gpt-4o-mini",',
      "            ],",
      "        ]",
      "        | Omit = omit,",
      "    ) -> Assistant:",
      '        return self._post("/assistants", body={"model": model})',
      "",
    ].join("\n");
    expect(allTypeList("src/openai/resources/beta/assistants.py", content).map((f) => f.line)).toEqual([11, 12, 13, 14]);
  });

  test.each([
    ["TypeAlias", 'from typing_extensions import Literal, TypeAlias\n\nChatModel: TypeAlias = Literal[\n    "gpt-4o",\n    "gpt-4o-mini",\n]\n'],
    ["plain alias", 'ChatModel = Literal["gpt-4o", "gpt-4.1"]\n'],
    ["typing.Literal", 'import typing\nChatModel = typing.Literal["gpt-4o", "gpt-4.1"]\n'],
    ["typing_extensions.Literal", 'import typing_extensions\nM = typing_extensions.Literal["gpt-4o"]\n'],
    ["Optional", 'class Session(BaseModel):\n    model: Optional[Literal["gpt-4o", "gpt-4o-mini"]] = None\n'],
    ["| union", 'class Session(BaseModel):\n    model: Literal["gpt-4o", "gpt-4o-mini"] | None = None\n'],
    ["class attribute", 'class Params(TypedDict, total=False):\n    model: Required[Union[str, Literal["gpt-4o", "gpt-4.1-mini"]]]\n'],
    ["return annotation", 'def default_model() -> Literal["gpt-4o", "gpt-4.1"]:\n    ...\n'],
    ["Python 3.12 type statement", 'type ChatModel = Literal["gpt-4o", "gpt-4.1"]\n'],
    ["one line in a def", 'def create(model: Union[str, Literal["gpt-4o", "gpt-4o-mini"]], prompt: str) -> None:\n    ...\n'],
    ["List[Literal[...]]", 'models: List[Literal["gpt-4o", "gpt-4o-mini"]]\n'],
  ])("%s", (_name, content) => {
    allTypeList("src/pkg/types.py", content);
  });

  test("a .pyi stub is read the same way", () => {
    allTypeList("src/pkg/types.pyi", 'ChatModel: TypeAlias = Literal["gpt-4o", "gpt-4o-mini"]\n');
  });

  test("runtime values next to a Literal stay as they are", () => {
    const content = [
      "class Settings(BaseModel):",
      '    model: Literal["gpt-4o", "gpt-4o-mini"] = "gpt-4o"',
      '    other: str = "gpt-4.1"',
      "",
      'DEFAULTS = {"model": "gpt-4o-mini"}',
      'MODELS = ["gpt-4.1", "gpt-4.1-mini"]',
      "",
    ].join("\n");
    // One finding per model per line, so the default on line 2 stands for gpt-4o there. A list of several names
    // with no call around it (line 6) is a list of known models (audit I3).
    expect(sev("app/settings.py", content)).toEqual([
      [2, "gpt-4o-mini", "info"],
      [2, "gpt-4o", "breaks"],
      [3, "gpt-4.1", "breaks"],
      [5, "gpt-4o-mini", "breaks"],
      [6, "gpt-4.1", "info"],
      [6, "gpt-4.1-mini", "info"],
    ]);
  });

  test("a subscript that is not Literal is not a type list", () => {
    const content = 'MODEL = ["gpt-4o"]\nx = MODELS["gpt-4o"]\nchoices = Choices["gpt-4.1"]\n';
    // Since R3-08 a subscript key is a lookup in a table keyed by model (info "table"), not a type list.
    const fs = scan([{ path: "app/a.py", content }], { today: TODAY, events: fixtureEvents }).findings.filter((f) => f.ruleId === "model-id");
    expect(fs.map((f) => f.severity)).toEqual(["breaks", "info", "info"]);
    expect(fs.slice(1).every((f) => f.message.includes("a key in a table"))).toBe(true);
  });

  test("a one-name list under a name that says it is a list is a list of known models (audit I3)", () => {
    expect(sev("app/a.py", 'MODELS = ["gpt-4o"]\n').map(([, , s]) => s)).toEqual(["info"]);
  });

  test("an SDK call in the same file is still found and fixed", () => {
    const content =
      'ChatModel = Literal["gpt-4o", "gpt-4o-mini"]\n\nresp = client.chat.completions.create(model="gpt-4o", messages=m)\n';
    const files: VirtualFile[] = [{ path: "app/chat.py", content }];
    const r = scan(files, opts);
    expect(modelFindings(r).map((f) => [f.line, f.severity, f.fixable])).toEqual([
      [1, "info", false],
      [1, "info", false],
      [3, "breaks", true],
    ]);
    expect(r.earliest?.date).toBe("2027-01-14");
  });

  test("Literal in a comment or a docstring is still never reported", () => {
    const content = '# model: Literal["gpt-4o"]\ndef f():\n    """Accepts Literal["gpt-4o", "gpt-4.1"]."""\n    return 1\n';
    expect(modelFindings(scan([{ path: "app/a.py", content }], opts))).toEqual([]);
  });

  test("a file with more than 500 names (the bulk path) is read the same way", () => {
    const rows: string[] = [];
    for (let i = 0; i < 130; i++) rows.push('        "gpt-4o",', '        "gpt-4o-mini",', '        "gpt-4.1",', '        "gpt-4.1-mini",');
    const content = `def create(\n    model: Union[\n        str,\n        Literal[\n${rows.join("\n")}\n        ],\n    ],\n) -> None: ...\n\nDEFAULT = "gpt-4o"\n`;
    const f = modelFindings(scan([{ path: "src/openai/resources/responses.py", content }], opts));
    expect(f.length).toBe(521);
    expect(f.filter((x) => x.severity === "breaks").map((x) => x.line)).toEqual([4 + rows.length + 5]);
    expect(f.filter((x) => x.severity === "info").every((x) => TYPE_LIST.test(x.message))).toBe(true);
  });
});

describe("TypeScript and Flow string-literal unions are info", () => {
  test.each([
    ["type alias", "export type ChatModel = 'gpt-4o' | 'gpt-4o-mini' | 'gpt-4.1';\n"],
    [
      "leading pipes (openai-node shared.ts)",
      "export type AllModels =\n  | (string & {})\n  | ChatModel\n  | 'gpt-4o'\n  | 'gpt-4o-mini';\n",
    ],
    [
      "interface property",
      "export interface AssistantCreateParams {\n  model?:\n    | (string & {})\n    | 'gpt-4o'\n    | 'gpt-4.1-mini';\n  name?: string | null;\n}\n",
    ],
    ["one-line property", "interface P {\n  model: (string & {}) | 'gpt-4o' | 'gpt-4.1';\n}\n"],
    ["parameter type", "export function pick(model: 'gpt-4o' | 'gpt-4.1'): void {}\n"],
    ["generic argument", "const seen = new Set<'gpt-4o' | 'gpt-4o-mini'>();\n"],
    ["satisfies clause", "export const prices = {} satisfies Partial<Record<'gpt-4o' | 'gpt-4.1', number>>;\n"],
    ["single-literal type alias", "export type DefaultModel = 'gpt-4o';\n"],
    ["single-literal interface property", "interface Opts {\n  model: 'gpt-4o';\n}\n"],
    ["object type in a type alias", "type Opts = {\n  model: 'gpt-4o';\n};\n"],
    ["declaration file", "declare type M = \"gpt-4o\" | \"gpt-4.1\";\n"],
  ])("%s", (_name, content) => {
    allTypeList("src/resources/models.ts", content);
  });

  test("a .d.ts and a .tsx file are read the same way", () => {
    allTypeList("types/index.d.ts", "export type M = 'gpt-4o' | 'gpt-4.1';\n");
    allTypeList("src/Picker.tsx", "type Props = { model: 'gpt-4o' | 'gpt-4.1' };\nexport function Picker(p: Props) { return <b>{p.model}</b>; }\n");
  });

  test("Flow unions in a .js file with @flow are info", () => {
    allTypeList("src/models.js", "// @flow\nexport type Model = 'gpt-4o' | 'gpt-4.1';\n");
  });

  test("plain JavaScript without @flow is left as it is", () => {
    expect(sev("src/a.js", "const x = 'gpt-4o' | 'gpt-4.1';\n").map(([, , s]) => s)).toEqual(["breaks", "breaks"]);
  });

  test("runtime values stay as they are", () => {
    const content = [
      "const model = 'gpt-4o';",
      "export const MODELS = ['gpt-4o-mini', 'gpt-4.1'] as const;",
      "enum Model { Fast = 'gpt-4.1-mini' }",
      "const body = { model: 'gpt-4o' };",
      "const m = 'gpt-4.1' satisfies ChatModel;",
      "function f(model = 'gpt-4o-mini') { return model; }",
      "let chosen: 'gpt-4o' | 'gpt-4.1' = 'gpt-4.1';",
      "function g(model: 'gpt-4o' | 'gpt-4o-mini' = 'gpt-4o') { return model; }",
      "const pick = flag ? 'gpt-4o' : 'gpt-4.1';",
      "",
    ].join("\n");
    // Lists of several names and enum members are lists of known models (audit I3). One finding per model per
    // line: the default on lines 7 and 8 stands for that model there.
    expect(sev("src/app.ts", content)).toEqual([
      [1, "gpt-4o", "breaks"],
      [2, "gpt-4o-mini", "info"],
      [2, "gpt-4.1", "info"],
      [3, "gpt-4.1-mini", "info"],
      [4, "gpt-4o", "breaks"],
      [5, "gpt-4.1", "breaks"],
      [6, "gpt-4o-mini", "breaks"],
      [7, "gpt-4o", "info"],
      [7, "gpt-4.1", "breaks"],
      [8, "gpt-4o-mini", "info"],
      [8, "gpt-4o", "breaks"],
      [9, "gpt-4o", "breaks"],
      [9, "gpt-4.1", "breaks"],
    ]);
  });

  test("an SDK call in a file with a type list is still fixed, and fixing twice changes nothing", () => {
    const content = [
      "import OpenAI from 'openai';",
      "type Model = 'gpt-4o' | 'gpt-4o-mini';",
      "const client = new OpenAI();",
      "export async function ask(input: string) {",
      "  return client.responses.create({ model: 'gpt-4o', input });",
      "}",
      "",
    ].join("\n");
    const files: VirtualFile[] = [{ path: "src/ask.ts", content }];
    const r1 = scan(files, opts);
    expect(modelFindings(r1).map((f) => [f.line, f.severity, f.fixable])).toEqual([
      [2, "info", false],
      [2, "info", false],
      [5, "breaks", true],
    ]);
    const p1 = planFixes(files, r1, opts);
    const after = applyEdits(files, p1.edits);
    expect(after[0]!.content).toContain("type Model = 'gpt-4o' | 'gpt-4o-mini';");
    expect(after[0]!.content).toContain("model: 'gpt-6-luna'");
    const r2 = scan(after, opts);
    const p2 = planFixes(after, r2, opts);
    expect(p2.edits).toEqual([]);
    expect(applyEdits(after, p2.edits)[0]!.content).toBe(after[0]!.content);
  });

  test("a TypeScript union in a comment is still never reported", () => {
    expect(modelFindings(scan([{ path: "src/a.ts", content: "// type M = 'gpt-4o' | 'gpt-4.1';\n/** model: 'gpt-4o' | 'gpt-4.1' */\n" }], opts))).toEqual([]);
  });

  test("a type list in a file with more than 500 names (the bulk path) is info", () => {
    const rows: string[] = [];
    for (let i = 0; i < 130; i++) rows.push("  | 'gpt-4o'", "  | 'gpt-4o-mini'", "  | 'gpt-4.1'", "  | 'gpt-4.1-mini'");
    const content = `export type M =\n  | (string & {})\n${rows.join("\n")};\nexport const DEFAULT = 'gpt-4o';\n`;
    const f = modelFindings(scan([{ path: "src/resources/responses.ts", content }], opts));
    expect(f.length).toBe(521);
    expect(f.filter((x) => x.severity === "breaks").map((x) => x.line)).toEqual([rows.length + 3]);
  });
});

describe("other languages are left as they are", () => {
  test("Go typed SDK constants stay breaking: a const block declares values, not a type", () => {
    const content = 'package shared\n\ntype ChatModel = string\n\nconst (\n\tChatModelGPT4o ChatModel = "gpt-4o"\n)\n';
    expect(sev("shared/shared.go", content)).toEqual([[6, "gpt-4o", "breaks"]]);
  });
});

describe("tables keyed by model ID: Map pairs and dates (openai-node scripts/example-retirements.mts)", () => {
  test("a Map of model ID to shutdown date is a table, not a call", () => {
    const content = [
      "const shutdownDates = new Map([",
      "  ['gpt-4o', '2027-01-14'],",
      "  ['gpt-4.1-mini', '2027-01-14'],",
      "]);",
      "",
    ].join("\n");
    const f = modelFindings(scan([{ path: "scripts/example-retirements.mts", content }], opts));
    expect(f.map((x) => [x.line, x.severity, x.fixable])).toEqual([
      [2, "info", false],
      [3, "info", false],
    ]);
    expect(f[0]!.message).toMatch(/key in a table/);
  });

  test("Map pairs and Object.fromEntries with numbers or flags are tables too", () => {
    const content = "const p = new Map([['gpt-4o', 2.5], ['gpt-4o-mini', true]]);\nconst q = Object.fromEntries([['gpt-4.1', null]]);\n";
    expect(sev("src/prices.ts", content).map(([, , s]) => s)).toEqual(["info", "info", "info"]);
  });

  test("an object or dict of model ID to date is a table", () => {
    expect(sev("src/dates.ts", "const shut = { 'gpt-4o': '2027-01-14', 'gpt-4.1': '2027-01-14' };\n").map(([, , s]) => s)).toEqual(["info", "info"]);
    expect(sev("app/dates.py", 'SHUT = {"gpt-4o": "2027-01-14"}\n').map(([, , s]) => s)).toEqual(["info"]);
  });

  test("pairs that map a name to a model, or a Map value, stay breaking", () => {
    const content = [
      "const alias = new Map([['fast', 'gpt-4o-mini']]);",
      "const swap = new Map([['gpt-4o', 'gpt-4.1']]);",
      "const list = [['gpt-4o', '2027-01-14']];",
      "",
    ].join("\n");
    expect(sev("src/alias.ts", content)).toEqual([
      [1, "gpt-4o-mini", "breaks"],
      [2, "gpt-4o", "breaks"],
      [2, "gpt-4.1", "breaks"],
      [3, "gpt-4o", "breaks"],
    ]);
  });
});

describe("saved API responses are info: the model that answered, not a request", () => {
  test("an object whose object key names a response type (JSON fixture, Python dict, TS mock)", () => {
    const json = '{\n  "response": {\n    "id": "resp_1",\n    "object": "response",\n    "model": "gpt-4o-mini",\n    "output": []\n  }\n}\n';
    const py = 'COMPLETION = {"id": "chatcmpl-1", "object": "chat.completion", "created": 1, "model": "gpt-4o-2024-08-06", "choices": []}\n';
    const ts = "const chunk = { id: 'c1', object: 'chat.completion.chunk', created: 1, model: 'gpt-4o', choices: [] };\n";
    for (const [path, content] of [
      ["tests/fixtures/scenarios.json", json],
      ["app/mock.py", py],
      ["src/mock.ts", ts],
    ] as const) {
      const f = modelFindings(scan([{ path, content }], opts));
      expect(f.length, path).toBe(1);
      expect(f[0]!.severity, path).toBe("info");
      expect(f[0]!.message, path).toMatch(/saved API response/);
    }
  });

  test("an object field written with as const is read the same way (openai-node parser.test.ts)", () => {
    const content = "const raw = {\n  id: 'chatcmpl-1',\n  object: 'chat.completion' as const,\n  created: 1,\n  model: 'gpt-4o-2024-08-06',\n  choices: [],\n};\n";
    expect(sev("tests/lib/parser.test.ts", content)).toEqual([[5, "gpt-4o-2024-08-06", "info"]]);
  });

  test("a request with a model, or data with other keys, stays as before", () => {
    const content = [
      'REQUEST = {"type": "response.create", "model": "gpt-4o-mini", "input": "hi"}',
      'RESULT = {"model": "gpt-4o", "accuracy": 0.9}',
      'OTHER = {"object": "list", "model": "gpt-4.1"}',
      "",
    ].join("\n");
    expect(sev("app/data.py", content).map(([l, , s]) => [l, s])).toEqual([
      [1, "breaks"],
      [2, "breaks"],
      [3, "breaks"],
    ]);
  });
});

describe("saved API responses written as text: snapshots and recorded bodies", () => {
  test("a string that holds a recorded response body is info", () => {
    const py = [
      "def test_parse(respx_mock):",
      "    _make_snapshot_request(",
      "        content_snapshot=snapshot(",
      '            \'{"id": "chatcmpl-1", "object": "chat.completion", "created": 1, "model": "gpt-4o-2024-08-06", "choices": []}\'',
      "        ),",
      "    )",
      '    assert print_obj(completion) == snapshot("""\\',
      "ParsedChatCompletion(",
      "    id='chatcmpl-1',",
      "    model='gpt-4o-2024-08-06',",
      "    object='chat.completion',",
      ')""")',
      "",
    ].join("\n");
    const f = modelFindings(scan([{ path: "tests/lib/chat/test_completions.py", content: py }], opts));
    expect(f.map((x) => [x.line, x.severity])).toEqual([
      [4, "info"],
      [10, "info"],
    ]);
    const esc = 'const body = "{\\"object\\":\\"response\\",\\"model\\":\\"gpt-4o\\"}";\n';
    expect(sev("src/mock.ts", esc).map(([, , s]) => s)).toEqual(["info"]);
  });

  test("a Jest snapshot line of a streamed response is info", () => {
    const snap = [
      "// Jest Snapshot v1, https://goo.gl/fbAQLP",
      "",
      "exports[`stream 1`] = `",
      '"data: {"id":"chatcmpl-1","object":"chat.completion.chunk","created":1,"model":"gpt-4o-2024-08-06","choices":[]}',
      "",
      '"model": "gpt-4o-2024-08-06",',
      "`;",
      "",
    ].join("\n");
    const f = modelFindings(scan([{ path: "tests/lib/__snapshots__/stream.test.ts.snap", content: snap }], opts));
    // A .snap file is a test file now (audit AJ1): the plain line is info too, as a line in a test.
    expect(f.map((x) => [x.line, x.severity])).toEqual([
      [4, "info"],
      [6, "info"],
    ]);
    expect(f[0]!.message).toMatch(/saved API response/);
    expect(f[1]!.message).toMatch(/in a test/);
  });

  test("a request body written as text stays breaking", () => {
    const content = 'body = \'{"model": "gpt-4o", "input": "hi"}\'\ncmd = "curl -d \'{\\"model\\": \\"gpt-4o\\"}\' https://api.openai.com/v1/responses"\n';
    expect(sev("app/a.py", content).map(([, , s]) => s)).toEqual(["breaks", "breaks"]);
  });
});

describe("type lists stay fast", () => {
  const time = (path: string, content: string) => {
    const files: VirtualFile[] = [{ path, content }];
    const t0 = performance.now();
    const r = scan(files, opts);
    planFixes(files, r, opts);
    return { ms: performance.now() - t0, r };
  };

  test("1 MB of union members and 1 MB of Literal items scan and plan in under 2 seconds", () => {
    const ids = ["gpt-4o", "gpt-4o-mini", "gpt-4.1", "gpt-4.1-mini"];
    let ts = "export type M =\n  | (string & {})\n";
    for (let i = 0; ts.length < 1_000_000; i++) ts += `  | '${ids[i % 4]}'\n`;
    let py = "ChatModel: TypeAlias = Literal[\n";
    for (let i = 0; py.length < 1_000_000; i++) py += `    "${ids[i % 4]}",\n`;
    py += "]\n";
    for (const [path, content] of [["src/m.ts", ts], ["src/m.py", py]] as const) {
      const { ms, r } = time(path, content);
      expect(r.findings.every((f) => f.severity === "info"), path).toBe(true);
      expect(ms, path).toBeLessThan(2000 * SLOW);
    }
  });

  test("490 union members spread over 1 MB are read one by one, fast", () => {
    const filler = "  name: string;\n".repeat(250);
    let ts = "";
    for (let i = 0; i < 245; i++) ts += `export interface P${i} {\n  model?: (string & {}) | 'gpt-4o' | 'gpt-4.1';\n${filler}}\n`;
    expect(ts.length).toBeGreaterThan(900_000);
    expect(ts.length).toBeLessThan(1024 * 1024);
    const { ms, r } = time("src/p.ts", ts);
    expect(modelFindings(r)).toHaveLength(490);
    expect(r.findings.every((f) => f.severity === "info")).toBe(true);
    expect(ms).toBeLessThan(2000 * SLOW);
  });
});
