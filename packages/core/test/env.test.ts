// Model values that can come from the environment: `process.env.OPENAI_MODEL ?? "gpt-4o"`, `os.getenv("M", "gpt-4o")`
// and the like. Breakdate cannot see the environment value, so by default it changes nothing and says what to do in one
// change. With swapModelOnly it swaps the default and sets the effort, and warns about the environment value.
import { describe, expect, test } from "vitest";
import { type BreakEvent, type VirtualFile, applyEdits, planFixes, scan } from "../src/index.js";
import { TODAY, fixtureEvents } from "./fixtures/events.js";

type Opts = { events?: BreakEvent[]; swapModelOnly?: boolean };

function run(files: VirtualFile[], o: Opts = {}) {
  const events = o.events ?? fixtureEvents;
  const result = scan(files, { today: TODAY, events });
  const plan = planFixes(files, result, { today: TODAY, events, swapModelOnly: o.swapModelOnly });
  const after = applyEdits(files, plan.edits);
  const again = scan(after, { today: TODAY, events });
  const plan2 = planFixes(after, again, { today: TODAY, events, swapModelOnly: o.swapModelOnly });
  return { result, plan, after, plan2, text: (i = 0) => after[i]!.content };
}
const one = (path: string, content: string, o: Opts = {}) => run([{ path, content }], o);
const primary = (r: ReturnType<typeof run>) => r.result.findings.filter((f) => f.ruleId === "model-id");
const envSteps = (r: ReturnType<typeof run>) => r.plan.manual.filter((m) => m.ruleId === "env-model-value");

const TS_HEAD = 'import OpenAI from "openai";\nconst client = new OpenAI();\n';
const PY_HEAD = "import os\nfrom openai import OpenAI\nclient = OpenAI()\n";

/** [name, path, content, env variable named in the step (undefined when the code does not name one), fixed text with swapModelOnly] */
const CASES: Array<[string, string, string, string | undefined, string]> = [
  [
    "JS ?? inside the call",
    "a.ts",
    TS_HEAD + 'await client.chat.completions.create({ model: process.env.OPENAI_MODEL ?? "gpt-4o-mini", messages, temperature: 0.2 });\n',
    "OPENAI_MODEL",
    TS_HEAD + 'await client.chat.completions.create({ model: process.env.OPENAI_MODEL ?? "gpt-6-luna", reasoning_effort: "none", messages, temperature: 0.2 });\n',
  ],
  [
    "JS || inside the call",
    "b.ts",
    TS_HEAD + 'await client.chat.completions.create({ model: process.env.OPENAI_MODEL || "gpt-4o", messages });\n',
    "OPENAI_MODEL",
    TS_HEAD + 'await client.chat.completions.create({ model: process.env.OPENAI_MODEL || "gpt-6-luna", reasoning_effort: "none", messages });\n',
  ],
  [
    "JS template literal default",
    "c.ts",
    TS_HEAD + "await client.chat.completions.create({ model: process.env.OPENAI_MODEL ?? `gpt-4o-mini`, messages });\n",
    "OPENAI_MODEL",
    TS_HEAD + 'await client.chat.completions.create({ model: process.env.OPENAI_MODEL ?? `gpt-6-luna`, reasoning_effort: "none", messages });\n',
  ],
  [
    "JS bracket env read in a Responses call",
    "d.ts",
    TS_HEAD + 'await client.responses.create({ model: process.env["OPENAI_MODEL"] || "gpt-4o", input });\n',
    "OPENAI_MODEL",
    TS_HEAD + 'await client.responses.create({ model: process.env["OPENAI_MODEL"] || "gpt-6-luna", reasoning: { effort: "none" }, input });\n',
  ],
  [
    "JS import.meta.env",
    "e.ts",
    TS_HEAD + 'await client.chat.completions.create({ model: import.meta.env.VITE_MODEL ?? "gpt-4o", messages });\n',
    "VITE_MODEL",
    TS_HEAD + 'await client.chat.completions.create({ model: import.meta.env.VITE_MODEL ?? "gpt-6-luna", reasoning_effort: "none", messages });\n',
  ],
  [
    "JS ternary on the env value",
    "f.ts",
    TS_HEAD + 'await client.chat.completions.create({ model: process.env.OPENAI_MODEL ? process.env.OPENAI_MODEL : "gpt-4o", messages });\n',
    "OPENAI_MODEL",
    TS_HEAD + 'await client.chat.completions.create({ model: process.env.OPENAI_MODEL ? process.env.OPENAI_MODEL : "gpt-6-luna", reasoning_effort: "none", messages });\n',
  ],
  [
    "JS env binding (Workers, Hono)",
    "w.ts",
    TS_HEAD + 'await client.chat.completions.create({ model: c.env.OPENAI_MODEL || "gpt-4o", messages });\n',
    "OPENAI_MODEL",
    TS_HEAD + 'await client.chat.completions.create({ model: c.env.OPENAI_MODEL || "gpt-6-luna", reasoning_effort: "none", messages });\n',
  ],
  [
    "JS raw HTTP body",
    "g.ts",
    'const body = { model: process.env.OPENAI_MODEL ?? "gpt-4o", messages };\nawait fetch("https://api.openai.com/v1/chat/completions", { method: "POST", body: JSON.stringify(body) });\n',
    "OPENAI_MODEL",
    'const body = { model: process.env.OPENAI_MODEL ?? "gpt-6-luna", reasoning_effort: "none", messages };\nawait fetch("https://api.openai.com/v1/chat/completions", { method: "POST", body: JSON.stringify(body) });\n',
  ],
  [
    "JS variable",
    "h.ts",
    TS_HEAD + 'const MODEL = process.env.OPENAI_MODEL ?? "gpt-4.1-mini";\nawait client.responses.create({ model: MODEL, input });\n',
    "OPENAI_MODEL",
    TS_HEAD + 'const MODEL = process.env.OPENAI_MODEL ?? "gpt-6-luna";\nawait client.responses.create({ model: MODEL, reasoning: { effort: "none" }, input });\n',
  ],
  [
    "Python or inside the call",
    "a.py",
    PY_HEAD + 'client.chat.completions.create(model=os.environ.get("CHAT_MODEL") or "gpt-4o", messages=m)\n',
    "CHAT_MODEL",
    PY_HEAD + 'client.chat.completions.create(model=os.environ.get("CHAT_MODEL") or "gpt-6-luna", reasoning_effort="none", messages=m)\n',
  ],
  [
    "Python getenv default inside the call",
    "b.py",
    PY_HEAD + 'client.chat.completions.create(model=os.getenv("CHAT_MODEL", "gpt-4o"), messages=m)\n',
    "CHAT_MODEL",
    PY_HEAD + 'client.chat.completions.create(model=os.getenv("CHAT_MODEL", "gpt-6-luna"), reasoning_effort="none", messages=m)\n',
  ],
  [
    "Python environ.get default inside a Responses call",
    "c.py",
    PY_HEAD + "client.responses.create(model=os.environ.get('CHAT_MODEL', 'gpt-4o-mini'), input=q)\n",
    "CHAT_MODEL",
    PY_HEAD + "client.responses.create(model=os.environ.get('CHAT_MODEL', 'gpt-6-luna'), reasoning={'effort': 'none'}, input=q)\n",
  ],
  [
    "Python ternary on the env value",
    "d.py",
    PY_HEAD + 'client.chat.completions.create(model=os.getenv("CHAT_MODEL") if os.getenv("CHAT_MODEL") else "gpt-4o", messages=m)\n',
    "CHAT_MODEL",
    PY_HEAD + 'client.chat.completions.create(model=os.getenv("CHAT_MODEL") if os.getenv("CHAT_MODEL") else "gpt-6-luna", reasoning_effort="none", messages=m)\n',
  ],
  [
    "Python variable",
    "e.py",
    PY_HEAD + 'CHAT_MODEL = os.getenv("CHAT_MODEL", "gpt-4o-mini")\nclient.chat.completions.create(model=CHAT_MODEL, messages=m, temperature=0)\n',
    "CHAT_MODEL",
    PY_HEAD + 'CHAT_MODEL = os.getenv("CHAT_MODEL", "gpt-6-luna")\nclient.chat.completions.create(model=CHAT_MODEL, reasoning_effort="none", messages=m, temperature=0)\n',
  ],
  [
    "Python variable with or",
    "f.py",
    PY_HEAD + 'MODEL = os.environ.get("OPENAI_MODEL") or "gpt-4o"\nclient.chat.completions.create(model=MODEL, messages=m)\n',
    "OPENAI_MODEL",
    PY_HEAD + 'MODEL = os.environ.get("OPENAI_MODEL") or "gpt-6-luna"\nclient.chat.completions.create(model=MODEL, reasoning_effort="none", messages=m)\n',
  ],
];

describe("env-backed model values: no edit by default", () => {
  test.each(CASES)("%s", (_name, path, content, envName) => {
    const r = one(path, content);
    expect(primary(r).map((f) => f.fixable)).toEqual([false]);
    expect(r.plan.edits).toEqual([]);
    expect(r.text()).toBe(content);
    const steps = envSteps(r);
    expect(steps).toHaveLength(1);
    const msg = steps[0]!.message;
    expect(msg).toMatch(/^Not changed: /);
    if (envName) expect(msg).toContain(`set ${envName} to gpt-6-luna`);
    expect(msg).toContain("In one change");
    expect(msg).toContain('reasoning effort to "none" at the call');
    expect(msg).not.toMatch(/[\u2013\u2014]/);
    // no other step talks about an edit that was not made
    expect(r.plan.manual.filter((m) => m.ruleId === "sdk-version")).toEqual([]);
    // parameter risks are reported, but not as fixable
    for (const f of r.result.findings) expect(f.fixable, f.ruleId).toBe(false);
  });

  test("the step is on the line of the model value", () => {
    const r = one("a.ts", TS_HEAD + "await client.chat.completions.create({\n  model: process.env.OPENAI_MODEL ?? 'gpt-4o',\n  messages,\n});\n");
    expect(envSteps(r).map((m) => m.line)).toEqual([4]);
  });

  test("a framework model made from the environment gets the same step", () => {
    const content = 'import os\nfrom langchain_openai import ChatOpenAI\nllm = ChatOpenAI(model=os.getenv("CHAT_MODEL", "gpt-4o"))\n';
    const r = one("chain.py", content);
    expect(r.plan.edits).toEqual([]);
    expect(envSteps(r).map((m) => m.message)).toEqual([expect.stringContaining("set CHAT_MODEL to gpt-6-luna")]);
    // the generic "cannot see the call" step is not shown on top
    expect(r.plan.manual.filter((m) => m.message.includes("cannot see the call"))).toEqual([]);
  });
});

describe("a template that only wraps an env read and its default", () => {
  test.each([
    ["in the call", TS_HEAD + "await client.chat.completions.create({ model: `${process.env.OPENAI_MODEL ?? \"gpt-4o-mini\"}`, messages });\n"],
    ["in a variable", TS_HEAD + "const model = `${process.env.OPENAI_MODEL || 'gpt-4o'}`;\nawait client.chat.completions.create({ model, messages });\n"],
  ])("%s: the env step, never an edit", (_name, content) => {
    for (const swapModelOnly of [false, true]) {
      const r = one("a.ts", content, { swapModelOnly });
      expect(r.plan.edits).toEqual([]);
      expect(envSteps(r).map((m) => m.message)).toEqual([expect.stringContaining("set OPENAI_MODEL to gpt-6-luna")]);
    }
  });

  test("a template that joins text to the env value is still a joined name", () => {
    const content = TS_HEAD + "await client.chat.completions.create({ model: `${process.env.PREFIX}${process.env.M ?? 'gpt-4o'}`, messages });\n";
    const r = one("a.ts", content);
    expect(r.plan.edits).toEqual([]);
    expect(envSteps(r)).toEqual([]);
    expect(r.plan.manual.map((m) => m.message)).toEqual([expect.stringContaining("joined with other text")]);
  });
});

describe("env-backed model values: swapModelOnly brings the swap back, with the warning", () => {
  test.each(CASES)("%s", (_name, path, content, envName, swapped) => {
    const r = one(path, content, { swapModelOnly: true });
    expect(r.text()).toBe(swapped);
    const steps = envSteps(r);
    expect(steps).toHaveLength(1);
    expect(steps[0]!.message).not.toMatch(/^Not changed/);
    if (envName) expect(steps[0]!.message).toContain(`Set ${envName} to gpt-6-luna`);
    expect(steps[0]!.message).toContain("reasoning_effort");
    // idempotent
    expect(r.plan2.edits).toEqual([]);
  });

  test("a framework model made from the environment is swapped with the set-effort and env steps", () => {
    const content = 'import os\nfrom langchain_openai import ChatOpenAI\nllm = ChatOpenAI(model=os.getenv("CHAT_MODEL", "gpt-4o"))\n';
    const r = one("chain.py", content, { swapModelOnly: true });
    expect(r.text()).toBe('import os\nfrom langchain_openai import ChatOpenAI\nllm = ChatOpenAI(model=os.getenv("CHAT_MODEL", "gpt-6-luna"))\n');
    expect(r.plan.manual.map((m) => m.ruleId).sort()).toEqual(["env-model-value", "set-effort-none"]);
  });
});

describe("values that are not env-backed keep the call-site fix", () => {
  test("an env check that picks between two literals is not an env value", () => {
    const content =
      TS_HEAD + 'await client.chat.completions.create({ model: process.env.NODE_ENV === "production" ? "gpt-4o" : "gpt-4o-mini", messages });\n';
    const r = one("a.ts", content);
    expect(primary(r).map((f) => f.fixable)).toEqual([true, true]);
    expect(r.text()).toBe(
      TS_HEAD + 'await client.chat.completions.create({ model: process.env.NODE_ENV === "production" ? "gpt-6-luna" : "gpt-6-luna", reasoning_effort: "none", messages });\n',
    );
    expect(envSteps(r)).toEqual([]);
  });

  test("a lower-case property called env is not an environment read", () => {
    const content = TS_HEAD + 'await client.chat.completions.create({ model: settings.env.model ?? "gpt-4o", messages });\n';
    const r = one("a.ts", content);
    expect(primary(r).map((f) => f.fixable)).toEqual([true]);
    expect(envSteps(r)).toEqual([]);
  });

  test("a fallback for a parameter is fixed, with a note about the other value", () => {
    const content = 'from openai import OpenAI\nclient = OpenAI()\ndef ask(m, model=None):\n    return client.chat.completions.create(model=model or "gpt-4o", messages=m)\n';
    const r = one("a.py", content);
    expect(r.text()).toBe(
      'from openai import OpenAI\nclient = OpenAI()\ndef ask(m, model=None):\n    return client.chat.completions.create(model=model or "gpt-6-luna", reasoning_effort="none", messages=m)\n',
    );
    expect(envSteps(r)).toEqual([]);
    const note = r.plan.manual.find((m) => m.ruleId === "check-use")!;
    expect(note.message).toContain("model");
    expect(note.message).not.toContain("environment");
    expect(note.message).toContain("gpt-6-luna");
  });

  test("a config getter default is not called an environment value", () => {
    const content = PY_HEAD + 'MODEL = config.get("model", "gpt-4o")\nclient.chat.completions.create(model=MODEL, messages=m)\n';
    const r = one("a.py", content);
    expect(r.text()).toContain('MODEL = config.get("model", "gpt-6-luna")');
    expect(envSteps(r)).toEqual([]);
    const notes = r.plan.manual.filter((m) => m.ruleId === "check-use").map((m) => m.message);
    expect(notes).toHaveLength(1);
    expect(notes[0]).not.toContain("environment");
  });
});
