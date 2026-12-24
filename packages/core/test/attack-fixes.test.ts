// Regression tests for the issues raised by the security, CLI/Action, web and report reviews of 22 Dec 2026.
// Each block names the issue it covers.
import { describe, expect, test } from "vitest";
import {
  type BreakEvent,
  type Finding,
  type VirtualFile,
  MAX_FILE_CHARS,
  NON_REASONING_SOURCE,
  addsEffortNone,
  applyEdits,
  classifyPath,
  planFixes,
  skipReason, } from "../src/index.js";
import { scanCountingChecks as scan } from "./unproven.js";
import { mixedAzureMessage } from "../src/rules.js";
import { GPT4O, TODAY, fixtureEvents } from "./fixtures/events.js";

/** Speed limits are for a developer machine running nothing else. CI machines are slower and shared, so they get 4 times as long. */
const SLOW = (globalThis as { process?: { env: Record<string, string | undefined> } }).process?.env.CI ? 4 : 1;

type Opts = { events?: BreakEvent[]; swapModelOnly?: boolean; includeDocs?: boolean };

function run(files: VirtualFile[], o: Opts = {}) {
  const events = o.events ?? fixtureEvents;
  const result = scan(files, { today: TODAY, events, includeDocs: o.includeDocs });
  const plan = planFixes(files, result, { today: TODAY, events, swapModelOnly: o.swapModelOnly });
  const after = applyEdits(files, plan.edits);
  return { result, plan, after, text: (i = 0) => after[i]!.content };
}
const one = (path: string, content: string, o: Opts = {}) => run([{ path, content }], o);
const modelFindings = (r: { findings: Finding[] }) => r.findings.filter((f) => f.ruleId === "model-id");

const SRC = { url: "https://example.com/test-source", title: "Example test source", checkedOn: "2026-12-22" };

describe("SEC-01: scan and planFixes stay linear in file size", () => {
  const time = (files: VirtualFile[]) => {
    const t0 = performance.now();
    const result = scan(files, { today: TODAY, events: fixtureEvents });
    const plan = planFixes(files, result, { today: TODAY, events: fixtureEvents });
    applyEdits(files, plan.edits);
    return { ms: performance.now() - t0, result, plan };
  };

  test("a 1 MB file of call sites scans and plans in under 2 seconds", () => {
    const line = 'client.chat.completions.create(model="gpt-4o")\n';
    const content = line.repeat(Math.floor((MAX_FILE_CHARS - 10) / line.length));
    expect(content.length).toBeLessThanOrEqual(MAX_FILE_CHARS);
    const { ms, result, plan } = time([{ path: "src/f.py", content }]);
    expect(ms).toBeLessThan(2000 * SLOW);
    // Too many mentions for code: every line is still reported, nothing is edited, one step covers the file.
    const found = modelFindings(result);
    expect(found.length).toBe(content.split("\n").length - 1);
    expect(found.every((f) => f.severity === "breaks" && !f.fixable)).toBe(true);
    expect(plan.edits).toEqual([]);
    expect(plan.manual).toHaveLength(1);
    expect(plan.manual[0]!.message).toMatch(/mentions retiring model IDs \d+ times/);
  });

  test("a file with many mentions still leaves out comments, docstrings and generic IDs outside settings", () => {
    const content =
      '"""Uses gpt-4o."""\n' +
      "# gpt-4o in a comment\n".repeat(300) +
      'MODELS = ["gpt-4o-mini",\n' +
      '  "gpt-4.1",\n'.repeat(599) +
      "]\n";
    const r = scan([{ path: "big.py", content }], { today: TODAY, events: fixtureEvents });
    const f = modelFindings(r);
    expect(f).toHaveLength(600);
    expect(f.every((x) => x.line > 301)).toBe(true);
  });

  test("490 call sites spread over 1 MB are planned one by one, fast", () => {
    const units: string[] = [];
    for (let i = 0; i < 490; i++) units.push("x = compute(data, factor=3)\n".repeat(70) + 'r = client.chat.completions.create(model="gpt-4o", messages=m, temperature=0)\n');
    const content = units.join("");
    expect(content.length).toBeLessThan(MAX_FILE_CHARS);
    const { ms, result, plan } = time([{ path: "src/f.py", content }]);
    expect(ms).toBeLessThan(2000 * SLOW);
    expect(modelFindings(result).every((f) => f.fixable)).toBe(true);
    expect(plan.edits).toHaveLength(980);
  });

  test("one variable that feeds hundreds of calls stays fast", () => {
    const units: string[] = [];
    for (let i = 0; i < 400; i++) units.push("x = compute(data, factor=3)\n".repeat(60) + 'm = "gpt-4o"\nclient.chat.completions.create(model=m, temperature=0)\n');
    const { ms } = time([{ path: "src/f.py", content: units.join("") }]);
    expect(ms).toBeLessThan(2000 * SLOW);
  });

  test("YAML, .env and TOML files with many settings stay fast", () => {
    for (const [path, line] of [
      ["a.yaml", "  - model: gpt-4o\n"],
      ["b.env", "OPENAI_MODEL=gpt-4o\n"],
      ["c.toml", 'model = "gpt-4o"\n'],
      ["d.yaml", "models:\n" + "  - gpt-4o\n".repeat(480) + "other:\n  key: v\n"],
    ] as const) {
      const content = path === "d.yaml" ? line + "x: 1\n".repeat(150000) : (line + "other: value\n".repeat(200)).repeat(480);
      const { ms } = time([{ path, content }]);
      expect(ms, path).toBeLessThan(2000 * SLOW);
    }
  });
});

describe("Python docstrings are documentation (core-python-docstrings, CORE-2)", () => {
  test("module, class and function docstrings in both quote styles are not reported", () => {
    const content = [
      '"""Helpers for gpt-4o."""',
      "",
      "class Runner:",
      "    '''Runs prompts on gpt-4o-mini.'''",
      "",
      "    def create(self, model):",
      '        """Create a run.',
      "",
      "        Args:",
      '          model: for example "gpt-4o" or "gpt-4o-mini".',
      '        """',
      "        'Also a bare string: gpt-4.1'",
      "        return model",
      "",
    ].join("\n");
    const r = scan([{ path: "app/runner.py", content }], { today: TODAY, events: fixtureEvents });
    expect(r.findings).toEqual([]);
  });

  test("strings that are values are still reported", () => {
    const content = [
      'def f():',
      '    """Docs."""',
      '    model = "gpt-4o"',
      '    pick = (',
      '        "gpt-4o-mini"',
      '    )',
      '    other = \\',
      '        "gpt-4.1"',
      '    return model, pick, other',
      "",
    ].join("\n");
    const r = scan([{ path: "app/a.py", content }], { today: TODAY, events: fixtureEvents });
    expect(modelFindings(r).map((f) => [f.line, f.match])).toEqual([
      [3, "gpt-4o"],
      [5, "gpt-4o-mini"],
      [8, "gpt-4.1"],
    ]);
  });

  test("the reviewer's minions and langchain shapes", () => {
    const content =
      'class CloudflareClient:\n    def __init__(self, model_name: str = "x"):\n        """\n        Args:\n            model_name: The Cloudflare model to use (default: "gpt-4o-mini")\n        """\n        self.model_name = model_name\n';
    expect(scan([{ path: "minions/clients/cloudflare.py", content }], { today: TODAY, events: fixtureEvents }).findings).toEqual([]);
  });
});

describe("prose strings, page text and table keys keep working (CORE-2, report)", () => {
  test("a sentence naming a model is info, not breaking", () => {
    for (const content of [
      'n = "Use gpt-4o for this task"\n',
      'print("Running with gpt-4o now, please wait")\n',
      'parser.add_argument("--model", help="Model, e.g. gpt-4o or gpt-4o-mini")\n',
    ]) {
      const f = modelFindings(scan([{ path: "app/a.py", content }], { today: TODAY, events: fixtureEvents }));
      expect(f.length, content).toBeGreaterThan(0);
      expect(f.every((x) => x.severity === "info" && !x.fixable), content).toBe(true);
    }
  });

  test("a command line or a setting inside a string stays breaking", () => {
    for (const content of ['cmd = "python run.py --model gpt-4o --fast"\n', 'body = \'{"model": "gpt-4o", "messages": []}\'\n', 'MODELS = "gpt-4o gpt-4o-mini"\n']) {
      const f = modelFindings(scan([{ path: "app/a.py", content }], { today: TODAY, events: fixtureEvents }));
      expect(f.length, content).toBeGreaterThan(0);
      expect(f.every((x) => x.severity === "breaks"), content).toBe(true);
    }
  });

  test("HTML page text is info, an attribute value is not", () => {
    const r = scan([{ path: "site/index.html", content: '<p>We use gpt-4o.</p>\n<option value="gpt-4o-mini">Mini</option>\n' }], {
      today: TODAY,
      events: fixtureEvents,
    });
    expect(modelFindings(r).map((f) => [f.line, f.severity])).toEqual([
      [1, "info"],
      [2, "breaks"],
    ]);
  });

  test("model IDs as keys of price, limit or flag tables are info", () => {
    for (const [path, content] of [
      ["app/prices.py", 'PRICES = {\n    "gpt-4o": {"input": 2.5, "output": 10},\n    "gpt-4o-mini": 0.15,\n}\n'],
      ["src/caps.ts", "const VISION: Record<string, boolean> = { 'gpt-4o': true, 'gpt-4.1': false };\n"],
      ["data/limits.json", '{\n  "gpt-4o": {"context": 128000, "output": 16384}\n}\n'],
    ] as const) {
      const f = modelFindings(scan([{ path, content }], { today: TODAY, events: fixtureEvents }));
      expect(f.length, path).toBeGreaterThan(0);
      expect(f.every((x) => x.severity === "info"), path).toBe(true);
    }
  });

  test("a key that names the model a config serves stays breaking", () => {
    const r = scan([{ path: "opencode.json", content: '{"provider": {"openai": {"models": {"gpt-4o": {}}}}}\n' }], { today: TODAY, events: fixtureEvents });
    expect(modelFindings(r).map((f) => f.severity)).toEqual(["breaks"]);
  });
});

describe("CORE-1: Breakdate does not scan reports", () => {
  const sarif = JSON.stringify(
    { $schema: "https://json.schemastore.org/sarif-2.1.0.json", version: "2.1.0", runs: [{ results: [{ message: { text: "gpt-4o stops working" } }] }] },
    null,
    2,
  );
  const json = JSON.stringify({ schemaVersion: 1, tool: { name: "breakdate", version: "0.1.0" }, findings: [{ match: "gpt-4o" }] }, null, 2);

  test("SARIF files and Breakdate JSON output are skipped as reports", () => {
    expect(skipReason("breakdate.sarif", sarif, {})).toBe("report");
    expect(skipReason("reports/sub.sarif", "{}", {})).toBe("report");
    expect(skipReason("breakdate.json", json, {})).toBe("report");
    expect(skipReason("codeql.json", sarif, {})).toBe("report");
    expect(skipReason("config.json", '{"model": "gpt-4o"}', {})).toBeNull();
  });

  test("a folder holding Breakdate's own outputs reports only the real line", () => {
    const files = [
      { path: "app.py", content: 'client.chat.completions.create(model="gpt-4o", messages=m)\n' },
      { path: "breakdate.sarif", content: sarif },
      { path: "breakdate.json", content: json },
    ];
    const r = scan(files, { today: TODAY, events: fixtureEvents });
    expect(modelFindings(r).map((f) => f.file)).toEqual(["app.py"]);
    expect(r.filesSkipped).toBe(2);
  });
});

describe("report: data files and template copies", () => {
  test("CSV and TSV files are skipped as data", () => {
    expect(skipReason("results/run.csv", "model,score\ngpt-4o,0.9\n", {})).toBe("data");
    expect(skipReason("eval.tsv", "gpt-4o\t1\n", {})).toBe("data");
    const r = scan([{ path: "results/run.csv", content: "model,score\ngpt-4o,0.9\n" }], { today: TODAY, events: fixtureEvents });
    expect(r.findings).toEqual([]);
  });

  test("files ending in .example, .sample or .template are read as the file they copy", () => {
    expect(classifyPath("cli-config.yaml.example")).toBe("config");
    expect(classifyPath("settings.json.sample")).toBe("config");
    expect(classifyPath("app.py.template")).toBe("code");
    const r = scan([{ path: "cli-config.yaml.example", content: "# we used gpt-4o before\nmodel: gpt-4o-mini\n" }], {
      today: TODAY,
      events: fixtureEvents,
    });
    expect(modelFindings(r).map((f) => [f.line, f.match, f.context])).toEqual([[2, "gpt-4o-mini", "config"]]);
  });
});

describe("CORE-4: a literal used only when another value is missing gets the fallback step", () => {
  const fallback = /uses this default only when another value is not set/;
  test.each([
    ["d.py", 'client.chat.completions.create(model=user_model if user_model else "gpt-4o", messages=m)\n'],
    ["d.py", 'client.chat.completions.create(model=params["model"] if "model" in params else "gpt-4o", messages=m)\n'],
    ["d.py", 'client.chat.completions.create(model="gpt-4o" if user_model is None else user_model, messages=m)\n'],
    ["d.ts", 'await client.chat.completions.create({ model: m ? m : "gpt-4o", messages });\n'],
    ["d.ts", 'await client.chat.completions.create({ model: !m ? "gpt-4o" : m, messages });\n'],
  ])("%s: %s", (path, content) => {
    const { plan, text } = one(path, content);
    expect(text()).toContain("gpt-6-luna");
    expect(plan.manual.some((s) => fallback.test(s.message))).toBe(true);
  });

  test("a choice between two literals needs no step", () => {
    const { plan, text } = one("d.py", 'client.chat.completions.create(model="gpt-4o-mini" if small else "gpt-4o", messages=m)\n');
    expect(text()).toBe('client.chat.completions.create(model="gpt-6-luna" if small else "gpt-6-luna", reasoning_effort="none", messages=m)\n');
    expect(plan.manual.filter((s) => fallback.test(s.message))).toEqual([]);
  });

  test("an environment value in the other branch is never swapped by default", () => {
    const content = 'client.chat.completions.create(model=os.getenv("M") if os.getenv("M") else "gpt-4o", messages=m)\n';
    const { plan, text } = one("d.py", content);
    expect(text()).toBe(content);
    expect(plan.manual.map((s) => s.ruleId)).toContain("env-model-value");
  });
});

describe("CORE-3: mixed OpenAI and Azure files", () => {
  const AZ_CLAUDE: BreakEvent = {
    id: "azure-openai-2027-02-22-claude-haiku-4-5",
    kind: "model-retirement",
    provider: "azure-openai",
    title: "Azure retires claude-haiku-4-5",
    date: "2027-02-22",
    models: ["claude-haiku-4-5"],
    confidence: "official",
    sources: [SRC],
    summary: "Test fixture.",
  };
  const VERTEX_CLAUDE: BreakEvent = { ...AZ_CLAUDE, id: "google-vertex-2027-02-28-claude-haiku-4-5", provider: "google-vertex", date: "2027-02-28", confidence: "tracker" };
  const AZ_DEEPSEEK: BreakEvent = { ...AZ_CLAUDE, id: "azure-openai-2027-03-01-deepseek-r1", date: "2027-03-01", models: ["DeepSeek-R1"] };
  const AZ_GPT4O: BreakEvent = { ...AZ_CLAUDE, id: "azure-openai-2027-03-15-gpt-4o", date: "2027-03-15", models: ["gpt-4o"] };
  const events = [GPT4O, AZ_CLAUDE, VERTEX_CLAUDE, AZ_DEEPSEEK, AZ_GPT4O];
  const header = "from openai import OpenAI, AzureOpenAI\nopenai_client = OpenAI()\nazure_client = AzureOpenAI()\n";

  test("another maker's model gets the Azure date only as info", () => {
    const r = scan([{ path: "app.py", content: header + 'MODEL = "claude-haiku-4-5"\n' }], { today: TODAY, events });
    const f = modelFindings(r);
    expect(f).toHaveLength(1);
    expect(f[0]!.severity).toBe("info");
    expect(f[0]!.message).toMatch(/If this line sends claude-haiku-4-5 to Azure: Azure retires claude-haiku-4-5 on 22 Feb 2027/);
    expect(r.earliest).toBeUndefined();
  });

  test("OpenAI's own models still show both dates", () => {
    const r = scan([{ path: "app.py", content: header + 'MODEL = "gpt-4o"\n' }], { today: TODAY, events });
    // one row per line: the note is part of the finding's message (audit I4)
    expect(r.findings.map((f) => f.ruleId)).toEqual(["model-id"]);
    expect(r.findings[0]!.message).toMatch(/OpenAI shuts gpt-4o down on 14 Jan 2027 and Azure on 15 Mar 2027/);
    expect(modelFindings(r).map((f) => f.date)).toEqual(["2027-01-14"]);
  });

  test("the note names the real provider and flags tracker dates", () => {
    const msg = mixedAzureMessage("claude-haiku-4-5", VERTEX_CLAUDE, AZ_CLAUDE);
    expect(msg).toMatch(/Vertex AI shuts claude-haiku-4-5 down on 28 Feb 2027 and Azure on 22 Feb 2027/);
    expect(msg).toMatch(/Reported date, check vendor\./);
    expect(msg).not.toMatch(/OpenAI shuts/);
  });

  test("a provider prefix other than azure/ never takes an Azure date", () => {
    const azureOnly = "from openai import AzureOpenAI\nc = AzureOpenAI()\n";
    const r = scan([{ path: "app.py", content: azureOnly + 'M = "deepseek-ai/DeepSeek-R1"\nN = "DeepSeek-R1"\n' }], { today: TODAY, events });
    expect(modelFindings(r).map((f) => f.line)).toEqual([4]);
    const plain = scan([{ path: "a.py", content: 'M = "azure/gpt-4o"\n' }], { today: TODAY, events });
    expect(modelFindings(plain).map((f) => f.eventId)).toEqual(["azure-openai-2027-03-15-gpt-4o"]);
  });
});

describe("CORE-5 and BIZ-09: services and endpoints from the dataset", () => {
  const VAL: BreakEvent = {
    id: "val-town-2027-01-10-shutdown",
    kind: "service-shutdown",
    provider: "val-town",
    title: "Val Town shuts down",
    date: "2027-01-10",
    endpoints: ["api.val.town"],
    confidence: "official",
    sources: [SRC],
    summary: "Move your vals elsewhere.",
  };
  const CSE: BreakEvent = {
    ...VAL,
    id: "google-2027-01-01-custom-search-json-api",
    provider: "google",
    title: "Google shuts down the Custom Search JSON API",
    date: "2027-01-01",
    endpoints: ["https://www.googleapis.com/customsearch/v1"],
  };
  const RAILWAY = {
    ...VAL,
    id: "railway-2027-01-01-config-as-code",
    kind: "endpoint-retirement",
    provider: "railway",
    title: "Railway stops reading railway.json and railway.toml",
    date: "2027-01-01",
    endpoints: undefined,
    detect: [{ files: "railway.json" }, { files: "railway.toml" }],
  } as BreakEvent;
  const UBUNTU = {
    ...VAL,
    id: "github-2027-04-17-ubuntu-22-04",
    kind: "endpoint-retirement",
    provider: "github",
    title: "GitHub retires ubuntu-22.04 runners",
    date: "2027-04-17",
    confidence: "tracker",
    endpoints: undefined,
    detect: [{ files: ".github/workflows/*.yml", pattern: "runs-on:\\s*ubuntu-22\\.04", label: "the ubuntu-22.04 runner" }, { pattern: "(" }],
  } as BreakEvent;
  const HEROKU = {
    ...VAL,
    id: "heroku-2027-01-06-python-3-10",
    kind: "endpoint-retirement",
    provider: "heroku",
    title: "Heroku stops building Python 3.10 apps",
    date: "2027-01-06",
    endpoints: undefined,
    detect: [{ files: "runtime.txt", pattern: "python-3\\.10" }],
  } as BreakEvent;
  const events = [VAL, CSE, RAILWAY, UBUNTU, HEROKU];

  test("hosts and host paths are found in code, not in comments or other hosts", () => {
    const content = [
      'r = requests.post("https://api.val.town/v1/run/x")',
      "# old: https://api.val.town/v1/eval",
      'docs = "https://docs.api.val.town.example/"',
      'q = requests.get("https://www.googleapis.com/customsearch/v1?q=x")',
      "",
    ].join("\n");
    const r = scan([{ path: "app.py", content }], { today: TODAY, events });
    expect(r.findings.map((f) => [f.line, f.eventId, f.severity])).toEqual([
      [1, "val-town-2027-01-10-shutdown", "breaks"],
      [4, "google-2027-01-01-custom-search-json-api", "breaks"],
    ]);
    expect(r.findings[0]!.message).toBe("This line uses api.val.town. Val Town shuts down on 10 Jan 2027 (19 days).");
    const plan = planFixes([{ path: "app.py", content }], r, { today: TODAY, events });
    expect(plan.edits).toEqual([]);
    expect(plan.manual.map((s) => s.ruleId)).toEqual(["endpoint", "endpoint"]);
  });

  test("detect rules find files and patterns, and skip bad patterns", () => {
    const files = [
      { path: "railway.json", content: '{"build": {}}\n' },
      { path: ".github/workflows/ci.yml", content: "jobs:\n  test:\n    runs-on: ubuntu-22.04\n" },
      { path: "runtime.txt", content: "python-3.10.14\n" },
      { path: "notes.md", content: "runs-on: ubuntu-22.04\n" },
    ];
    const r = scan(files, { today: TODAY, events });
    expect(r.findings.map((f) => [f.file, f.line, f.eventId])).toEqual([
      [".github/workflows/ci.yml", 3, "github-2027-04-17-ubuntu-22-04"],
      ["railway.json", 1, "railway-2027-01-01-config-as-code"],
      ["runtime.txt", 1, "heroku-2027-01-06-python-3-10"],
    ]);
    const byFile = Object.fromEntries(r.findings.map((f) => [f.file, f.message]));
    expect(byFile["railway.json"]).toBe("This project has railway.json. Railway stops reading railway.json and railway.toml on 1 Jan 2027 (10 days).");
    expect(byFile[".github/workflows/ci.yml"]).toMatch(/^This line uses the ubuntu-22\.04 runner\. .* Reported date, check vendor\.$/);
  });
});

describe("change requests from other areas", () => {
  test("index exports skipReason, MAX_FILE_CHARS and the effort rule", () => {
    expect(MAX_FILE_CHARS).toBe(1024 * 1024);
    expect(skipReason("node_modules/x/a.js", "", {})).toBe("ignored-dir");
    expect(NON_REASONING_SOURCE.test("gpt-4o-2024-08-06")).toBe(true);
    expect(addsEffortNone("gpt-4.1-mini")).toBe(true);
    expect(addsEffortNone("gpt-5.4-nano")).toBe(false);
  });
});

describe("CORE-7: accurate wording in fix output", () => {
  test("a JSON config says section, not call", () => {
    const { plan } = one("config/settings.json", '{"model": "gpt-4o", "temperature": 0.2}\n');
    expect(plan.manual.some((s) => /this section sets temperature/.test(s.message))).toBe(true);
    expect(plan.manual.some((s) => /this call sets/.test(s.message))).toBe(false);
  });

  test("a parameter default used by a call below names the callers, not a hidden call", () => {
    const { plan } = one("d.py", 'def e(msgs, model="gpt-4o"):\n    return client.chat.completions.create(model=model, messages=msgs)\n');
    expect(plan.manual).toHaveLength(1);
    expect(plan.manual[0]!.message).toMatch(/^Not changed: callers can pass their own model/);
    expect(plan.manual[0]!.message).not.toMatch(/cannot see the call/);
  });
});
