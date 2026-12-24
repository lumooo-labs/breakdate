// Requests from the wf4 areas, applied together: detect rules and endpoints in notebooks, SDK calls named inside
// strings, lockfiles and binary types, and tool parameters that share a name with a request parameter.
// Real dataset, today 22 Dec 2026.
import { describe, expect, test } from "vitest";
import { type Finding, type VirtualFile, binaryExtension, planFixes, scan, skipReason } from "../src/index.js";

const TODAY = "2026-12-22";
const run = (files: Array<[string, string]>) => {
  const vf: VirtualFile[] = files.map(([path, content]) => ({ path, content }));
  const result = scan(vf, { today: TODAY });
  return { vf, result, plan: planFixes(vf, result, { today: TODAY }) };
};
const breaking = (fs: Finding[]) => fs.filter((f) => f.severity === "breaks");

type Cell = string | { type: "markdown" | "code"; source: string; outputs?: unknown[] };
const notebook = (cells: Cell[], language = "python") =>
  JSON.stringify(
    {
      cells: cells.map((c) => {
        const o = typeof c === "string" ? { type: "code" as const, source: c } : c;
        return {
          cell_type: o.type,
          metadata: {},
          ...(o.type === "code" ? { outputs: o.outputs ?? [], execution_count: null } : {}),
          source: o.source.split(/(?<=\n)/),
        };
      }),
      metadata: { kernelspec: { language, name: language } },
      nbformat: 4,
      nbformat_minor: 5,
    },
    null,
    1,
  );
const lineWith = (text: string, needle: string) => text.slice(0, text.indexOf(needle)).split("\n").length;

describe("notebooks: API shutdowns that no model ID shows", () => {
  const openai = "from openai import OpenAI\nclient = OpenAI()\n";
  const call = "thread = client.beta.threads.create()\nprint(thread.id)\n";

  test("a client in cell 1 and a dead Assistants call in cell 2 give one break, on the line in the file", () => {
    const nb = notebook([openai, call]);
    const { result, plan } = run([["demo.ipynb", nb]]);
    expect(result.findings.map((f) => [f.eventId, f.severity, f.context, f.fixable])).toEqual([["openai-2026-08-26-assistants-api", "breaks", "notebook", false]]);
    const f = result.findings[0]!;
    expect(f.line).toBe(lineWith(nb, "client.beta.threads.create"));
    expect(nb.split("\n")[f.line - 1]!.slice(f.column - 1)).toMatch(/^beta\.threads/);
    expect(result.earliest?.date).toBe("2026-08-26");
    expect(plan.edits).toEqual([]);
    expect(plan.manual.map((m) => m.line)).toEqual([f.line]);
  });

  test("the same notebook on Azure OpenAI gives none", () => {
    const { result } = run([["demo.ipynb", notebook(["from openai import AzureOpenAI\nclient = AzureOpenAI()\n", call])]]);
    expect(breaking(result.findings)).toEqual([]);
  });

  test("markdown cells, comments, docstrings and saved output are not calls", () => {
    const { result } = run([
      [
        "demo.ipynb",
        notebook([
          { type: "markdown", source: "Call `client.beta.threads.create()` to start.\n" },
          { type: "code", source: `${openai}# client.beta.threads.create()\n`, outputs: [{ output_type: "stream", name: "stdout", text: ["client.beta.threads.create()\n"] }] },
          'def f():\n    """client.beta.threads.create() was the old way."""\n    return 1\n',
        ]),
      ],
    ]);
    expect(result.findings).toEqual([]);
  });

  test("an endpoint path and a shell line are found; a commented shell line is not", () => {
    const nb = notebook([
      'import requests\nrequests.post("https://api.openai.com/v1/audio/translations", files=f)\n',
      "!curl https://api.openai.com/v1/assistants -H \"Authorization: Bearer $KEY\"\n# !curl https://api.openai.com/v1/threads\n",
    ]);
    const { result } = run([["demo.ipynb", nb]]);
    expect(breaking(result.findings).map((f) => f.line)).toEqual([lineWith(nb, "audio/translations"), lineWith(nb, "v1/assistants")]);
  });

  test("a quote left open in a shell line does not hide the next cell", () => {
    const { result } = run([["demo.ipynb", notebook([openai, "!echo it's fine\n", call])]]);
    expect(breaking(result.findings)).toHaveLength(1);
  });

  test("a price change counts where a call sets the model, and is a note in a list", () => {
    const { result } = run([
      ["demo.ipynb", notebook(["from google import genai\nclient = genai.Client()\n", 'r = client.models.generate_content(model="gemini-3.6-flash", contents="hi")\n'])],
    ]);
    expect(result.findings.map((f) => [f.match, f.severity])).toContainEqual(["gemini-3.6-flash", "changes"]);
    const list = run([["demo.ipynb", notebook(["from google import genai\n", 'KNOWN_MODELS = {"gemini-3.6-flash": 1048576, "gemini-3.8-flash": 1048576}\n'])]]).result.findings;
    expect(list.length).toBeGreaterThan(0);
    expect(list.every((f) => f.severity === "info")).toBe(true);
  });

  test("a notebook with a model line and a dead call reports both", () => {
    const { result } = run([["demo.ipynb", notebook([openai, `r = client.chat.completions.create(model="gpt-4o", messages=m)\n${call}`])]]);
    expect(breaking(result.findings).map((f) => f.date)).toEqual(["2027-01-14", "2026-08-26"]);
  });
});

describe("an SDK call named inside a string is text", () => {
  const py = "from openai import OpenAI\nclient = OpenAI()\n";
  test("a short message that names the call is not a break", () => {
    const { result } = run([
      ["a.py", `${py}print("use client.beta.threads.create() to start a thread now")\n`],
      ["b.ts", 'import OpenAI from "openai";\nconst client = new OpenAI();\nthrow new Error("client.beta.assistants.create() failed");\n'],
    ]);
    expect(breaking(result.findings)).toEqual([]);
  });
  test("still a break: the call itself, also inside a template literal, and a URL in a string", () => {
    const { result } = run([
      ["a.py", `${py}client.beta.threads.create()\n`],
      ["b.ts", 'import OpenAI from "openai";\nconst client = new OpenAI();\nconst s = `id: ${(await client.beta.threads.create()).id}`;\n'],
      ["b.py", `${py}print(f"{{id}}: {client.beta.threads.create().id}")\n`],
      ["c.py", 'import requests\nrequests.post("https://eu.api.openai.com/v1/threads", json={})\n'],
    ]);
    expect(breaking(result.findings).map((f) => f.file)).toEqual(["a.py", "b.py", "b.ts", "c.py"]);
  });
});

describe("files that never hold a line to fix", () => {
  test("MODULE.bazel.lock is a lockfile", () => {
    expect(skipReason("MODULE.bazel.lock", "{}", {})).toBe("lockfile");
    expect(skipReason("MODULE.bazel", "module(name = 'x')", {})).not.toBe("lockfile");
  });
  test("media, office files, packages and model weights are binary by extension", () => {
    for (const p of ["a.mpg", "a.m4v", "a.wmv", "a.docx", "a.xlsx", "a.pptx", "a.epub", "a.whl", "a.nupkg", "a.svgz", "a.icns", "a.jxl", "a.keras", "a.joblib", "a.arrow"]) {
      expect([p, binaryExtension(p)]).toEqual([p, true]);
    }
    for (const p of ["a.svg", "a.doc.md", "a.py", "arrow.ts", "keras.py"]) expect([p, binaryExtension(p)]).toEqual([p, false]);
  });
});

describe("tool parameters named like request parameters", () => {
  // Shaped like a public Next.js starter: a weather tool with its own temperature.
  const route = `import { openai } from "@ai-sdk/openai";
import { convertToModelMessages, streamText, tool } from "ai";
import { z } from "zod";

export async function POST(req: Request) {
  const { messages } = await req.json();
  const result = streamText({
    model: openai("gpt-4o"),
    messages: convertToModelMessages(messages),
    tools: {
      weather: tool({
        description: "Get the weather in a location (fahrenheit)",
        inputSchema: z.object({ location: z.string().describe("The location to get the weather for") }),
        execute: async ({ location }) => {
          const temperature = Math.round(Math.random() * (90 - 32) + 32);
          return { location, temperature };
        },
      }),
      convertFahrenheitToCelsius: tool({
        description: "Convert a temperature in fahrenheit to celsius",
        inputSchema: z.object({ temperature: z.number().describe("The temperature in fahrenheit to convert") }),
        execute: async ({ temperature }) => ({ celsius: Math.round((temperature - 32) * (5 / 9)) }),
      }),
    },
  });
  return result.toUIMessageStreamResponse();
}
`;
  test("a weather tool does not set temperature for the request", () => {
    const { result } = run([["app/api/chat/route.ts", route]]);
    expect(result.findings.map((f) => [f.ruleId, f.match])).toEqual([
      ["model-id", "gpt-4o"],
      ["chat-tools-needs-effort-none", "tools"],
    ]);
  });
  test("JSON Schema properties and arguments of a nested call do not count either", () => {
    const { result } = run([
      [
        "a.ts",
        'import OpenAI from "openai";\nconst client = new OpenAI();\nconst r = await client.chat.completions.create({\n  model: "gpt-4o",\n  messages: build({ temperature: 1, top_p: 1 }),\n  response_format: { type: "json_schema", json_schema: { name: "x", schema: { properties: { temperature: { type: "number" }, logprobs: { type: "boolean" } } } } },\n});\n',
      ],
    ]);
    expect(result.findings.map((f) => f.ruleId)).toEqual(["model-id"]);
  });
  test("still a change: temperature next to the model", () => {
    const { result } = run([["app/api/chat/route.ts", route.replace('model: openai("gpt-4o"),', 'model: openai("gpt-4o"),\n    temperature: 0.2,')]]);
    expect(result.findings.map((f) => f.match)).toContain("temperature");
  });
});

describe("fixable means the plan edits the line", () => {
  // One fix covers the model and the parameters next to it, so a call with 4 fixable findings gets 2 edits.
  test("with an old openai pin the edits stay, and the pin becomes a step", () => {
    const { vf, result, plan } = run([
      ["package.json", '{ "dependencies": { "openai": "4.52.0" } }\n'],
      ["chat.ts", 'import OpenAI from "openai";\nconst client = new OpenAI();\nawait client.chat.completions.create({\n  model: "gpt-4o",\n  messages,\n  temperature: 0.2,\n  top_p: 1,\n  tools,\n});\n'],
    ]);
    const fixable = result.findings.filter((f) => f.fixable);
    expect(fixable.map((f) => f.match)).toEqual(["gpt-4o", "temperature", "top_p", "tools"]);
    expect(plan.edits).toHaveLength(2);
    const at = vf[1]!.content.indexOf("gpt-4o");
    expect(plan.edits.some((e) => e.file === "chat.ts" && e.start <= at && e.end > at)).toBe(true);
    expect(plan.manual.map((m) => [m.file, m.ruleId])).toEqual([["package.json", "sdk-version"]]);
  });
});
