// Fixture corpus: realistic snippets with the findings we expect and, for every fixable case, the exact
// fixed text (golden). Findings are [ruleId, line, fixable] for model-id, fine-tune-id and endpoint rules.
// `extra` (when given) lists every other finding (parameter risks, Azure info) the same way.
import type { BreakEvent } from "@breakdate/data";

export type Expect = [ruleId: string, line: number, fixable: boolean];

export interface CorpusCase {
  name: string;
  path: string;
  content: string;
  findings: Expect[];
  extra?: Expect[];
  after?: string;
  /**
   * Golden with FixOptions.swapModelOnly: cases where Breakdate cannot set reasoning effort at the call
   * (env, config, framework settings, other languages). By default they are manual steps, not edits.
   */
  swapAfter?: string;
  includeDocs?: boolean;
  events?: BreakEvent[];
}

/** Drop the first newline so snippets can start on their own line. */
const src = (s: string): string => s.replace(/^\n/, "");

export function notebook(cells: Array<{ type: "code" | "markdown"; source: string }>): string {
  const nb = {
    cells: cells.map((c) => ({
      cell_type: c.type,
      ...(c.type === "code" ? { execution_count: null } : {}),
      metadata: {},
      ...(c.type === "code" ? { outputs: [] } : {}),
      source: c.source.split(/(?<=\n)/),
    })),
    metadata: {
      kernelspec: { display_name: "Python 3", language: "python", name: "python3" },
      language_info: { name: "python" },
    },
    nbformat: 4,
    nbformat_minor: 5,
  };
  return JSON.stringify(nb, null, 1) + "\n";
}

/** 1-based line of the first occurrence of needle. */
export function lineOf(text: string, needle: string): number {
  const k = text.indexOf(needle);
  if (k < 0) throw new Error(`needle not found: ${needle}`);
  return text.slice(0, k).split("\n").length;
}

const PY_BASIC = src(`
from openai import OpenAI

client = OpenAI()


def answer(question: str) -> str:
    resp = client.chat.completions.create(
        model="gpt-4o",
        messages=[{"role": "user", "content": question}],
        temperature=0.2,
    )
    return resp.choices[0].message.content
`);

const PY_BASIC_AFTER = src(`
from openai import OpenAI

client = OpenAI()


def answer(question: str) -> str:
    resp = client.chat.completions.create(
        model="gpt-6-luna",
        reasoning_effort="none",
        messages=[{"role": "user", "content": question}],
        temperature=0.2,
    )
    return resp.choices[0].message.content
`);

const NB_BASIC_CELLS = (model: string, extra = "") => [
  { type: "markdown" as const, source: "# Demo\nAsk the model one question." },
  {
    type: "code" as const,
    source: `from openai import OpenAI\nclient = OpenAI()\nresp = client.chat.completions.create(model="${model}"${extra}, messages=[{"role": "user", "content": "hi"}])\nprint(resp.choices[0].message.content)`,
  },
];
const NB_BASIC = notebook(NB_BASIC_CELLS("gpt-4o"));
const NB_TEMP_CELLS = (model: string, extra = "") => [
  {
    type: "code" as const,
    source: `from openai import OpenAI\nclient = OpenAI()\nresp = client.chat.completions.create(model="${model}"${extra}, temperature=0.7, messages=m)`,
  },
];
const NB_TEMP = notebook(NB_TEMP_CELLS("gpt-4o-mini"));

export const positives: CorpusCase[] = [
  // ------------------------------------------------------------------ Python, OpenAI SDK, full fix
  {
    name: "py chat completions, multi-line, temperature",
    path: "app/chat.py",
    content: PY_BASIC,
    findings: [["model-id", 8, true]],
    extra: [["param-temperature", 10, true]],
    after: PY_BASIC_AFTER,
  },
  {
    name: "py chat completions, CRLF line endings",
    path: "app/chat_win.py",
    content: PY_BASIC.replace(/\n/g, "\r\n"),
    findings: [["model-id", 8, true]],
    extra: [["param-temperature", 10, true]],
    after: PY_BASIC_AFTER.replace(/\n/g, "\r\n"),
  },
  {
    name: "py chat completions, one line",
    path: "scripts/summarize.py",
    content: src(`
import openai

client = openai.OpenAI()
out = client.chat.completions.create(model="gpt-4o-mini", messages=msgs)
print(out.choices[0].message.content)
`),
    findings: [["model-id", 4, true]],
    extra: [],
    after: src(`
import openai

client = openai.OpenAI()
out = client.chat.completions.create(model="gpt-6-luna", reasoning_effort="none", messages=msgs)
print(out.choices[0].message.content)
`),
  },
  {
    name: "py responses, multi-line",
    path: "app/agent.py",
    content: src(`
from openai import OpenAI

client = OpenAI()
response = client.responses.create(
    model="gpt-4.1",
    input="Write a haiku about deadlines.",
)
print(response.output_text)
`),
    findings: [["model-id", 5, true]],
    extra: [],
    after: src(`
from openai import OpenAI

client = OpenAI()
response = client.responses.create(
    model="gpt-6-luna",
    reasoning={"effort": "none"},
    input="Write a haiku about deadlines.",
)
print(response.output_text)
`),
  },
  {
    name: "py AsyncOpenAI streaming snapshot",
    path: "app/worker.py",
    content: src(`
import asyncio
from openai import AsyncOpenAI

client = AsyncOpenAI()


async def main() -> None:
    stream = await client.chat.completions.create(
        model="gpt-4o-2024-08-06",
        messages=[{"role": "user", "content": "Say hi"}],
        stream=True,
    )
    async for chunk in stream:
        print(chunk.choices[0].delta.content or "", end="")


asyncio.run(main())
`),
    findings: [["model-id", 9, true]],
    extra: [],
    after: src(`
import asyncio
from openai import AsyncOpenAI

client = AsyncOpenAI()


async def main() -> None:
    stream = await client.chat.completions.create(
        model="gpt-6-luna",
        reasoning_effort="none",
        messages=[{"role": "user", "content": "Say hi"}],
        stream=True,
    )
    async for chunk in stream:
        print(chunk.choices[0].delta.content or "", end="")


asyncio.run(main())
`),
  },
  {
    name: "py beta.chat.completions.parse",
    path: "app/extract.py",
    content: src(`
from pydantic import BaseModel
from openai import OpenAI


class Invoice(BaseModel):
    total: float


client = OpenAI()
completion = client.beta.chat.completions.parse(
    model="gpt-4o-2024-11-20",
    messages=[{"role": "user", "content": "Total is 12.50"}],
    response_format=Invoice,
)
`),
    findings: [["model-id", 11, true]],
    extra: [],
    after: src(`
from pydantic import BaseModel
from openai import OpenAI


class Invoice(BaseModel):
    total: float


client = OpenAI()
completion = client.beta.chat.completions.parse(
    model="gpt-6-luna",
    reasoning_effort="none",
    messages=[{"role": "user", "content": "Total is 12.50"}],
    response_format=Invoice,
)
`),
  },
  {
    name: "py responses.parse one line",
    path: "app/structured.py",
    content: src(`
from openai import OpenAI
from pydantic import BaseModel


class Event(BaseModel):
    name: str


client = OpenAI()
resp = client.responses.parse(model="gpt-4.1-2025-04-14", input="Party on Friday", text_format=Event)
`),
    findings: [["model-id", 10, true]],
    extra: [],
    after: src(`
from openai import OpenAI
from pydantic import BaseModel


class Event(BaseModel):
    name: str


client = OpenAI()
resp = client.responses.parse(model="gpt-6-luna", reasoning={"effort": "none"}, input="Party on Friday", text_format=Event)
`),
  },
  {
    name: "py module constant used by one call",
    path: "app/config_chat.py",
    content: src(`
from openai import OpenAI

MODEL = "gpt-4o"
client = OpenAI()


def reply(messages):
    return client.chat.completions.create(
        model=MODEL,
        messages=messages,
        temperature=0.7,
        max_tokens=500,
    )
`),
    findings: [["model-id", 3, true]],
    extra: [["param-temperature", 11, true]],
    after: src(`
from openai import OpenAI

MODEL = "gpt-6-luna"
client = OpenAI()


def reply(messages):
    return client.chat.completions.create(
        model=MODEL,
        reasoning_effort="none",
        messages=messages,
        temperature=0.7,
        max_tokens=500,
    )
`),
  },
  {
    name: "py os.getenv default feeds a call",
    path: "app/settings_chat.py",
    content: src(`
import os

from openai import OpenAI

CHAT_MODEL = os.getenv("CHAT_MODEL", "gpt-4o-mini")
client = OpenAI()


def run(prompt: str):
    return client.chat.completions.create(model=CHAT_MODEL, messages=[{"role": "user", "content": prompt}], temperature=0)
`),
    // The environment can name another model, so by default nothing is edited (see env.test.ts).
    findings: [["model-id", 5, false]],
    extra: [["param-temperature", 10, false]],
    swapAfter: src(`
import os

from openai import OpenAI

CHAT_MODEL = os.getenv("CHAT_MODEL", "gpt-6-luna")
client = OpenAI()


def run(prompt: str):
    return client.chat.completions.create(model=CHAT_MODEL, reasoning_effort="none", messages=[{"role": "user", "content": prompt}], temperature=0)
`),
  },
  {
    name: "py existing reasoning_effort none is kept",
    path: "app/fast.py",
    content: src(`
from openai import OpenAI

client = OpenAI()
resp = client.chat.completions.create(
    model="gpt-4.1-mini",
    reasoning_effort="none",
    messages=[{"role": "user", "content": "ping"}],
    temperature=0.1,
)
`),
    findings: [["model-id", 5, true]],
    extra: [],
    after: src(`
from openai import OpenAI

client = OpenAI()
resp = client.chat.completions.create(
    model="gpt-6-luna",
    reasoning_effort="none",
    messages=[{"role": "user", "content": "ping"}],
    temperature=0.1,
)
`),
  },
  {
    name: "py existing reasoning effort low, nothing risky",
    path: "app/think.py",
    content: src(`
from openai import OpenAI

client = OpenAI()
resp = client.responses.create(
    model="gpt-4o",
    reasoning={"effort": "low"},
    input="Plan my week.",
)
`),
    findings: [["model-id", 5, true]],
    extra: [],
    after: src(`
from openai import OpenAI

client = OpenAI()
resp = client.responses.create(
    model="gpt-6-luna",
    reasoning={"effort": "low"},
    input="Plan my week.",
)
`),
  },
  {
    name: "py prompt_cache_retention becomes prompt_cache_options",
    path: "app/cache.py",
    content: src(`
from openai import OpenAI

client = OpenAI()
resp = client.responses.create(
    model="gpt-4.1",
    input=long_prompt,
    prompt_cache_retention="24h",
)
`),
    findings: [["model-id", 5, true]],
    extra: [["param-prompt_cache_retention", 7, true]],
    after: src(`
from openai import OpenAI

client = OpenAI()
resp = client.responses.create(
    model="gpt-6-luna",
    reasoning={"effort": "none"},
    input=long_prompt,
    prompt_cache_options={"ttl": "30m"},
)
`),
  },
  {
    name: "py model is the last argument",
    path: "app/last.py",
    content: src(`
from openai import OpenAI

client = OpenAI()
resp = client.chat.completions.create(
    messages=[{"role": "user", "content": "hi"}],
    model="gpt-4o-mini"
)
`),
    findings: [["model-id", 6, true]],
    extra: [],
    after: src(`
from openai import OpenAI

client = OpenAI()
resp = client.chat.completions.create(
    messages=[{"role": "user", "content": "hi"}],
    model="gpt-6-luna",
    reasoning_effort="none"
)
`),
  },
  {
    name: "py trailing comment stays on the model line",
    path: "app/commented.py",
    content: src(`
from openai import OpenAI

client = OpenAI()
resp = client.chat.completions.create(
    model="gpt-4o",  # main model
    messages=[{"role": "user", "content": "hi"}],
)
`),
    findings: [["model-id", 5, true]],
    extra: [],
    after: src(`
from openai import OpenAI

client = OpenAI()
resp = client.chat.completions.create(
    model="gpt-6-luna",  # main model
    reasoning_effort="none",
    messages=[{"role": "user", "content": "hi"}],
)
`),
  },
  {
    name: "py single quotes are kept",
    path: "app/quotes.py",
    content: src(`
from openai import OpenAI

client = OpenAI()
resp = client.chat.completions.create(
    model='gpt-4.1',
    messages=[{'role': 'user', 'content': 'hi'}],
)
`),
    findings: [["model-id", 5, true]],
    extra: [],
    after: src(`
from openai import OpenAI

client = OpenAI()
resp = client.chat.completions.create(
    model='gpt-6-luna',
    reasoning_effort='none',
    messages=[{'role': 'user', 'content': 'hi'}],
)
`),
  },
  {
    name: "py self.model attribute feeds a call",
    path: "app/bot.py",
    content: src(`
from openai import OpenAI


class Bot:
    def __init__(self):
        self.client = OpenAI()
        self.model = "gpt-4o"

    def ask(self, text):
        return self.client.chat.completions.create(
            model=self.model,
            messages=[{"role": "user", "content": text}],
        )
`),
    findings: [["model-id", 7, true]],
    extra: [],
    after: src(`
from openai import OpenAI


class Bot:
    def __init__(self):
        self.client = OpenAI()
        self.model = "gpt-6-luna"

    def ask(self, text):
        return self.client.chat.completions.create(
            model=self.model,
            reasoning_effort="none",
            messages=[{"role": "user", "content": text}],
        )
`),
  },
  {
    name: "py with_raw_response",
    path: "app/raw.py",
    content: src(`
from openai import OpenAI

client = OpenAI()
raw = client.chat.completions.with_raw_response.create(
    model="gpt-4o",
    messages=[{"role": "user", "content": "hi"}],
)
print(raw.headers.get("x-request-id"))
`),
    findings: [["model-id", 5, true]],
    extra: [],
    after: src(`
from openai import OpenAI

client = OpenAI()
raw = client.chat.completions.with_raw_response.create(
    model="gpt-6-luna",
    reasoning_effort="none",
    messages=[{"role": "user", "content": "hi"}],
)
print(raw.headers.get("x-request-id"))
`),
  },
  {
    name: "py chat completions with tools",
    path: "app/tools.py",
    content: src(`
from openai import OpenAI

client = OpenAI()
tools = [{"type": "function", "function": {"name": "get_weather", "parameters": {"type": "object", "properties": {}}}}]
resp = client.chat.completions.create(
    model="gpt-4.1",
    messages=[{"role": "user", "content": "Weather in Paris?"}],
    tools=tools,
    tool_choice="auto",
)
`),
    findings: [["model-id", 6, true]],
    extra: [
      ["chat-tools-needs-effort-none", 8, true],
      ["chat-tools-needs-effort-none", 9, true],
    ],
    after: src(`
from openai import OpenAI

client = OpenAI()
tools = [{"type": "function", "function": {"name": "get_weather", "parameters": {"type": "object", "properties": {}}}}]
resp = client.chat.completions.create(
    model="gpt-6-luna",
    reasoning_effort="none",
    messages=[{"role": "user", "content": "Weather in Paris?"}],
    tools=tools,
    tool_choice="auto",
)
`),
  },
  {
    name: "py unicode before the match on the same line",
    path: "app/i18n.py",
    content: src(`
from openai import OpenAI

client = OpenAI()
résumé = client.chat.completions.create(messages=[{"role": "user", "content": "héllo 👋"}], model="gpt-4o")
`),
    findings: [["model-id", 4, true]],
    extra: [],
    after: src(`
from openai import OpenAI

client = OpenAI()
résumé = client.chat.completions.create(messages=[{"role": "user", "content": "héllo 👋"}], model="gpt-6-luna", reasoning_effort="none")
`),
  },
  {
    name: "py ternary model, one insert for the call",
    path: "app/ternary.py",
    content: src(`
from openai import OpenAI

client = OpenAI()


def ask(q, fast=False):
    return client.chat.completions.create(
        model="gpt-4o-mini" if fast else "gpt-4o",
        messages=[{"role": "user", "content": q}],
    )
`),
    findings: [
      ["model-id", 8, true],
      ["model-id", 8, true],
    ],
    extra: [],
    after: src(`
from openai import OpenAI

client = OpenAI()


def ask(q, fast=False):
    return client.chat.completions.create(
        model="gpt-6-luna" if fast else "gpt-6-luna",
        reasoning_effort="none",
        messages=[{"role": "user", "content": q}],
    )
`),
  },
  {
    name: "py kwargs spread after the model",
    path: "app/spread.py",
    content: src(`
from openai import OpenAI

client = OpenAI()
params = {"messages": [{"role": "user", "content": "hi"}]}
resp = client.chat.completions.create(model="gpt-4o", **params)
`),
    findings: [["model-id", 5, true]],
    extra: [],
    after: src(`
from openai import OpenAI

client = OpenAI()
params = {"messages": [{"role": "user", "content": "hi"}]}
resp = client.chat.completions.create(model="gpt-6-luna", reasoning_effort="none", **params)
`),
  },
  {
    name: "py constant also logged elsewhere",
    path: "app/logged.py",
    content: src(`
import logging

from openai import OpenAI

MODEL = "gpt-4o-mini"
client = OpenAI()
logging.info("using %s", MODEL)
resp = client.chat.completions.create(model=MODEL, messages=[{"role": "user", "content": "hi"}])
`),
    findings: [["model-id", 5, true]],
    extra: [],
    after: src(`
import logging

from openai import OpenAI

MODEL = "gpt-6-luna"
client = OpenAI()
logging.info("using %s", MODEL)
resp = client.chat.completions.create(model=MODEL, reasoning_effort="none", messages=[{"role": "user", "content": "hi"}])
`),
  },
  // ------------------------------------------------------------------ Python, frameworks and raw bodies (ID swap only)
  {
    name: "py LangChain ChatOpenAI, nothing risky",
    path: "app/chain.py",
    content: src(`
from langchain_openai import ChatOpenAI
from langchain_core.prompts import ChatPromptTemplate

llm = ChatOpenAI(model="gpt-4o-mini")
prompt = ChatPromptTemplate.from_template("Summarise: {text}")
chain = prompt | llm
`),
    findings: [["model-id", 4, false]],
    extra: [],
    swapAfter: src(`
from langchain_openai import ChatOpenAI
from langchain_core.prompts import ChatPromptTemplate

llm = ChatOpenAI(model="gpt-6-luna")
prompt = ChatPromptTemplate.from_template("Summarise: {text}")
chain = prompt | llm
`),
  },
  {
    name: "py LiteLLM provider prefix",
    path: "app/router.py",
    content: src(`
from litellm import completion

resp = completion(model="openai/gpt-4o", messages=[{"role": "user", "content": "hi"}])
`),
    findings: [["model-id", 3, false]],
    extra: [],
    swapAfter: src(`
from litellm import completion

resp = completion(model="openai/gpt-6-luna", messages=[{"role": "user", "content": "hi"}])
`),
  },
  {
    name: "py raw HTTP body with requests",
    path: "app/http_client.py",
    content: src(`
import os

import requests

resp = requests.post(
    "https://api.openai.com/v1/chat/completions",
    headers={"Authorization": f"Bearer {os.environ['OPENAI_API_KEY']}"},
    json={"model": "gpt-4o", "messages": [{"role": "user", "content": "hi"}]},
    timeout=30,
)
`),
    findings: [["model-id", 8, true]],
    extra: [],
    after: src(`
import os

import requests

resp = requests.post(
    "https://api.openai.com/v1/chat/completions",
    headers={"Authorization": f"Bearer {os.environ['OPENAI_API_KEY']}"},
    json={"model": "gpt-6-luna", "reasoning_effort": "none", "messages": [{"role": "user", "content": "hi"}]},
    timeout=30,
)
`),
  },
  // ------------------------------------------------------------------ JS / TS
  {
    name: "ts chat completions, multi-line, temperature",
    path: "src/lib/openai.ts",
    content: src(`
import OpenAI from "openai";

const client = new OpenAI({ apiKey: process.env.OPENAI_API_KEY });

export async function summarize(text: string): Promise<string> {
  const completion = await client.chat.completions.create({
    model: "gpt-4o",
    messages: [
      { role: "system", content: "Summarise in one line." },
      { role: "user", content: text },
    ],
    temperature: 0.3,
  });
  return completion.choices[0]?.message.content ?? "";
}
`),
    findings: [["model-id", 7, true]],
    extra: [["param-temperature", 12, true]],
    after: src(`
import OpenAI from "openai";

const client = new OpenAI({ apiKey: process.env.OPENAI_API_KEY });

export async function summarize(text: string): Promise<string> {
  const completion = await client.chat.completions.create({
    model: "gpt-6-luna",
    reasoning_effort: "none",
    messages: [
      { role: "system", content: "Summarise in one line." },
      { role: "user", content: text },
    ],
    temperature: 0.3,
  });
  return completion.choices[0]?.message.content ?? "";
}
`),
  },
  {
    name: "ts responses",
    path: "src/agent.ts",
    content: src(`
import OpenAI from "openai";

const openai = new OpenAI();

export async function plan(goal: string) {
  const response = await openai.responses.create({
    model: "gpt-4.1",
    input: goal,
  });
  return response.output_text;
}
`),
    findings: [["model-id", 7, true]],
    extra: [],
    after: src(`
import OpenAI from "openai";

const openai = new OpenAI();

export async function plan(goal: string) {
  const response = await openai.responses.create({
    model: "gpt-6-luna",
    reasoning: { effort: "none" },
    input: goal,
  });
  return response.output_text;
}
`),
  },
  {
    name: "js CommonJS one line, single quotes",
    path: "lib/ask.js",
    content: src(`
const OpenAI = require("openai");

const client = new OpenAI();

async function ask(q) {
  const res = await client.chat.completions.create({ model: 'gpt-4o-mini', messages: [{ role: 'user', content: q }] });
  return res.choices[0].message.content;
}

module.exports = { ask };
`),
    findings: [["model-id", 6, true]],
    extra: [],
    after: src(`
const OpenAI = require("openai");

const client = new OpenAI();

async function ask(q) {
  const res = await client.chat.completions.create({ model: 'gpt-6-luna', reasoning_effort: 'none', messages: [{ role: 'user', content: q }] });
  return res.choices[0].message.content;
}

module.exports = { ask };
`),
  },
  {
    name: "ts shorthand model property from a const",
    path: "src/chat.ts",
    content: src(`
import OpenAI from "openai";

const openai = new OpenAI();
const model = "gpt-4o";

export async function chat(messages: OpenAI.Chat.ChatCompletionMessageParam[]) {
  return openai.chat.completions.create({
    model,
    messages,
    top_p: 0.9,
  });
}
`),
    findings: [["model-id", 4, true]],
    extra: [["param-top_p", 10, true]],
    after: src(`
import OpenAI from "openai";

const openai = new OpenAI();
const model = "gpt-6-luna";

export async function chat(messages: OpenAI.Chat.ChatCompletionMessageParam[]) {
  return openai.chat.completions.create({
    model,
    reasoning_effort: "none",
    messages,
    top_p: 0.9,
  });
}
`),
  },
  {
    name: "ts process.env default feeds a responses call",
    path: "src/server/llm.ts",
    content: src(`
import OpenAI from "openai";

const client = new OpenAI();
const MODEL = process.env.OPENAI_MODEL ?? "gpt-4.1-mini";

export async function classify(input: string) {
  const r = await client.responses.create({ model: MODEL, input });
  return r.output_text;
}
`),
    // The environment can name another model, so by default nothing is edited (see env.test.ts).
    findings: [["model-id", 4, false]],
    extra: [],
    swapAfter: src(`
import OpenAI from "openai";

const client = new OpenAI();
const MODEL = process.env.OPENAI_MODEL ?? "gpt-6-luna";

export async function classify(input: string) {
  const r = await client.responses.create({ model: MODEL, reasoning: { effort: "none" }, input });
  return r.output_text;
}
`),
  },
  {
    name: "tsx server component",
    path: "app/page.tsx",
    content: src(`
import OpenAI from "openai";

const client = new OpenAI();

export default async function Page() {
  const res = await client.chat.completions.create({
    model: "gpt-4o",
    messages: [{ role: "user", content: "Give me a tip" }],
  });
  return (
    <main className="p-4">
      <p>Today's tip: {res.choices[0]?.message.content}</p>
    </main>
  );
}
`),
    findings: [["model-id", 7, true]],
    extra: [],
    after: src(`
import OpenAI from "openai";

const client = new OpenAI();

export default async function Page() {
  const res = await client.chat.completions.create({
    model: "gpt-6-luna",
    reasoning_effort: "none",
    messages: [{ role: "user", content: "Give me a tip" }],
  });
  return (
    <main className="p-4">
      <p>Today's tip: {res.choices[0]?.message.content}</p>
    </main>
  );
}
`),
  },
  {
    name: "ts prompt_cache_retention in responses",
    path: "src/cached.ts",
    content: src(`
import OpenAI from "openai";

const openai = new OpenAI();

export function run(input: string) {
  return openai.responses.create({
    model: "gpt-4o",
    input,
    prompt_cache_retention: "24h",
  });
}
`),
    findings: [["model-id", 7, true]],
    extra: [["param-prompt_cache_retention", 9, true]],
    after: src(`
import OpenAI from "openai";

const openai = new OpenAI();

export function run(input: string) {
  return openai.responses.create({
    model: "gpt-6-luna",
    reasoning: { effort: "none" },
    input,
    prompt_cache_options: { ttl: "30m" },
  });
}
`),
  },
  {
    name: "ts existing reasoning effort none in responses",
    path: "src/none.ts",
    content: src(`
import OpenAI from "openai";

const openai = new OpenAI();

export function quick(input: string) {
  return openai.responses.create({ model: "gpt-4.1-mini", reasoning: { effort: "none" }, input, temperature: 0 });
}
`),
    findings: [["model-id", 6, true]],
    extra: [],
    after: src(`
import OpenAI from "openai";

const openai = new OpenAI();

export function quick(input: string) {
  return openai.responses.create({ model: "gpt-6-luna", reasoning: { effort: "none" }, input, temperature: 0 });
}
`),
  },
  {
    name: "mjs beta.chat.completions.parse with zod",
    path: "scripts/extract.mjs",
    content: src(`
import OpenAI from "openai";
import { zodResponseFormat } from "openai/helpers/zod";
import { z } from "zod";

const client = new OpenAI();
const Invoice = z.object({ total: z.number() });

const completion = await client.beta.chat.completions.parse({
  model: "gpt-4o-2024-11-20",
  messages: [{ role: "user", content: "Total is 12.50" }],
  response_format: zodResponseFormat(Invoice, "invoice"),
});
console.log(completion.choices[0].message.parsed);
`),
    findings: [["model-id", 9, true]],
    extra: [],
    after: src(`
import OpenAI from "openai";
import { zodResponseFormat } from "openai/helpers/zod";
import { z } from "zod";

const client = new OpenAI();
const Invoice = z.object({ total: z.number() });

const completion = await client.beta.chat.completions.parse({
  model: "gpt-6-luna",
  reasoning_effort: "none",
  messages: [{ role: "user", content: "Total is 12.50" }],
  response_format: zodResponseFormat(Invoice, "invoice"),
});
console.log(completion.choices[0].message.parsed);
`),
  },
  {
    name: "ts class property used as this.model",
    path: "src/bot.ts",
    content: src(`
import OpenAI from "openai";

export class Bot {
  private client = new OpenAI();
  private model = "gpt-4o";

  async reply(text: string) {
    const r = await this.client.chat.completions.create({
      model: this.model,
      messages: [{ role: "user", content: text }],
    });
    return r.choices[0]?.message.content;
  }
}
`),
    findings: [["model-id", 5, true]],
    extra: [],
    after: src(`
import OpenAI from "openai";

export class Bot {
  private client = new OpenAI();
  private model = "gpt-6-luna";

  async reply(text: string) {
    const r = await this.client.chat.completions.create({
      model: this.model,
      reasoning_effort: "none",
      messages: [{ role: "user", content: text }],
    });
    return r.choices[0]?.message.content;
  }
}
`),
  },
  {
    name: "ts function-local const",
    path: "src/local.ts",
    content: src(`
import OpenAI from "openai";

const client = new OpenAI();

export async function draft(topic: string) {
  const model = "gpt-4o-mini";
  const res = await client.chat.completions.create({
    model: model,
    messages: [{ role: "user", content: \`Write about \${topic}\` }],
  });
  return res.choices[0]?.message.content;
}
`),
    findings: [["model-id", 6, true]],
    extra: [],
    after: src(`
import OpenAI from "openai";

const client = new OpenAI();

export async function draft(topic: string) {
  const model = "gpt-6-luna";
  const res = await client.chat.completions.create({
    model: model,
    reasoning_effort: "none",
    messages: [{ role: "user", content: \`Write about \${topic}\` }],
  });
  return res.choices[0]?.message.content;
}
`),
  },
  {
    name: "ts one const feeds two calls",
    path: "src/multi.ts",
    content: src(`
import OpenAI from "openai";

const openai = new OpenAI();
const MODEL = "gpt-4o";

export const a = (q: string) => openai.chat.completions.create({ model: MODEL, messages: [{ role: "user", content: q }] });
export const b = (q: string) => openai.responses.create({ model: MODEL, input: q });
`),
    findings: [["model-id", 4, true]],
    extra: [],
    after: src(`
import OpenAI from "openai";

const openai = new OpenAI();
const MODEL = "gpt-6-luna";

export const a = (q: string) => openai.chat.completions.create({ model: MODEL, reasoning_effort: "none", messages: [{ role: "user", content: q }] });
export const b = (q: string) => openai.responses.create({ model: MODEL, reasoning: { effort: "none" }, input: q });
`),
  },
  {
    name: "ts exported const",
    path: "src/models.ts",
    content: src(`
import OpenAI from "openai";

export const DEFAULT_MODEL = "gpt-4.1";
const client = new OpenAI();

export function run(input: string) {
  return client.responses.create({ model: DEFAULT_MODEL, input });
}
`),
    findings: [["model-id", 3, true]],
    extra: [],
    after: src(`
import OpenAI from "openai";

export const DEFAULT_MODEL = "gpt-6-luna";
const client = new OpenAI();

export function run(input: string) {
  return client.responses.create({ model: DEFAULT_MODEL, reasoning: { effort: "none" }, input });
}
`),
  },
  {
    name: "ts LangChain new ChatOpenAI",
    path: "src/chain.ts",
    content: src(`
import { ChatOpenAI } from "@langchain/openai";

export const llm = new ChatOpenAI({
  model: "gpt-4o",
  maxRetries: 2,
});
`),
    findings: [["model-id", 4, false]],
    extra: [],
    swapAfter: src(`
import { ChatOpenAI } from "@langchain/openai";

export const llm = new ChatOpenAI({
  model: "gpt-6-luna",
  maxRetries: 2,
});
`),
  },
  {
    name: "ts Vercel AI SDK generateText",
    path: "app/api/chat/route.ts",
    content: src(`
import { openai } from "@ai-sdk/openai";
import { generateText } from "ai";

export async function POST(req: Request) {
  const { prompt } = await req.json();
  const { text } = await generateText({
    model: openai("gpt-4o-mini"),
    prompt,
  });
  return Response.json({ text });
}
`),
    findings: [["model-id", 7, false]],
    extra: [],
    swapAfter: src(`
import { openai } from "@ai-sdk/openai";
import { generateText } from "ai";

export async function POST(req: Request) {
  const { prompt } = await req.json();
  const { text } = await generateText({
    model: openai("gpt-6-luna"),
    prompt,
  });
  return Response.json({ text });
}
`),
  },
  {
    name: "ts raw fetch body",
    path: "src/raw.ts",
    content: src(`
export async function ask(messages: unknown[]) {
  const res = await fetch("https://api.openai.com/v1/chat/completions", {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: \`Bearer \${process.env.OPENAI_API_KEY}\` },
    body: JSON.stringify({ model: "gpt-4o-mini", messages }),
  });
  return res.json();
}
`),
    findings: [["model-id", 5, true]],
    extra: [],
    after: src(`
export async function ask(messages: unknown[]) {
  const res = await fetch("https://api.openai.com/v1/chat/completions", {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: \`Bearer \${process.env.OPENAI_API_KEY}\` },
    body: JSON.stringify({ model: "gpt-6-luna", reasoning_effort: "none", messages }),
  });
  return res.json();
}
`),
  },
  // ------------------------------------------------------------------ config, env, notebooks, other languages
  {
    name: ".env model",
    path: ".env",
    content: "OPENAI_API_KEY=\nOPENAI_MODEL=gpt-4o\n",
    findings: [["model-id", 2, false]],
    extra: [],
    swapAfter: "OPENAI_API_KEY=\nOPENAI_MODEL=gpt-6-luna\n",
  },
  {
    name: ".env.example quoted value",
    path: "backend/.env.example",
    content: '# Copy to .env and fill in\nOPENAI_API_KEY=\nCHAT_MODEL="gpt-4.1-mini"\nEMBEDDING_MODEL=text-embedding-3-small\n',
    findings: [["model-id", 3, false]],
    extra: [],
    swapAfter: '# Copy to .env and fill in\nOPENAI_API_KEY=\nCHAT_MODEL="gpt-6-luna"\nEMBEDDING_MODEL=text-embedding-3-small\n',
  },
  {
    name: "yaml model key",
    path: "config/llm.yaml",
    content: "llm:\n  provider: openai\n  model: gpt-4o-mini\n  max_tokens: 800\nretries: 3\n",
    findings: [["model-id", 3, false]],
    extra: [],
    swapAfter: "llm:\n  provider: openai\n  model: gpt-6-luna\n  max_tokens: 800\nretries: 3\n",
  },
  {
    name: "yaml list under a models key",
    path: "config/models.yml",
    content: "fallback_models:\n  - gpt-4o\n  - gpt-4.1\ntimeout: 30\n",
    findings: [
      ["model-id", 2, false],
      ["model-id", 3, false],
    ],
    extra: [],
    swapAfter: "fallback_models:\n  - gpt-6-luna\n  - gpt-6-luna\ntimeout: 30\n",
  },
  {
    name: "GitHub workflow action input",
    path: ".github/workflows/review.yml",
    content: src(`
name: AI review
on: [pull_request]
jobs:
  review:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - uses: example/ai-review-action@v1
        with:
          model: gpt-4o-mini
          api-key: \${{ secrets.OPENAI_API_KEY }}
`),
    findings: [["model-id", 10, false]],
    extra: [],
    swapAfter: src(`
name: AI review
on: [pull_request]
jobs:
  review:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - uses: example/ai-review-action@v1
        with:
          model: gpt-6-luna
          api-key: \${{ secrets.OPENAI_API_KEY }}
`),
  },
  {
    name: "json config",
    path: "config/ai.json",
    content: '{\n  "assistant": {\n    "model": "gpt-4.1",\n    "max_tokens": 500\n  }\n}\n',
    findings: [["model-id", 3, false]],
    extra: [],
    swapAfter: '{\n  "assistant": {\n    "model": "gpt-6-luna",\n    "max_tokens": 500\n  }\n}\n',
  },
  {
    name: "json request body",
    path: "requests/chat.json",
    content: '{"model": "gpt-4o", "messages": [{"role": "user", "content": "hi"}], "max_tokens": 50}\n',
    // Breakdate adds no fields in JSON files (audit I5): a manual step instead.
    findings: [["model-id", 1, false]],
    extra: [],
  },
  {
    name: "toml table",
    path: "config/settings.toml",
    content: '[llm]\nmodel = "gpt-4o"\nmax_tokens = 1000\n\n[server]\nport = 8080\n',
    findings: [["model-id", 2, false]],
    extra: [],
    swapAfter: '[llm]\nmodel = "gpt-6-luna"\nmax_tokens = 1000\n\n[server]\nport = 8080\n',
  },
  {
    name: "notebook code cell",
    path: "notebooks/demo.ipynb",
    content: NB_BASIC,
    findings: [["model-id", lineOf(NB_BASIC, 'model=\\"gpt-4o\\"'), true]],
    extra: [],
    after: notebook(NB_BASIC_CELLS("gpt-6-luna", ', reasoning_effort="none"')),
  },
  {
    name: "go short variable",
    path: "cmd/main.go",
    content: 'package main\n\nimport "fmt"\n\nfunc main() {\n\tmodel := "gpt-4o-mini"\n\tfmt.Println("using", model)\n}\n',
    findings: [["model-id", 6, false]],
    extra: [],
    swapAfter: 'package main\n\nimport "fmt"\n\nfunc main() {\n\tmodel := "gpt-6-luna"\n\tfmt.Println("using", model)\n}\n',
  },
  // ------------------------------------------------------------------ reported, not fixable
  {
    name: "fine-tune ID",
    path: "app/ft.py",
    content: src(`
from openai import OpenAI

client = OpenAI()
FT_MODEL = "ft:gpt-4o-mini-2024-07-18:acme::9xYz12Ab"
resp = client.chat.completions.create(model=FT_MODEL, messages=[{"role": "user", "content": "hi"}])
`),
    findings: [["fine-tune-id", 4, false]],
    extra: [],
  },
  {
    name: "existing effort high plus temperature is left alone",
    path: "app/blocked.py",
    content: src(`
from openai import OpenAI

client = OpenAI()
resp = client.chat.completions.create(
    model="gpt-4o",
    reasoning_effort="high",
    temperature=0.5,
    messages=[{"role": "user", "content": "hi"}],
)
`),
    findings: [["model-id", 5, false]],
    extra: [["param-temperature", 7, false]],
  },
  {
    name: "py LangChain with temperature",
    path: "app/chain_temp.py",
    content: 'from langchain_openai import ChatOpenAI\n\nllm = ChatOpenAI(model="gpt-4o", temperature=0)\n',
    findings: [["model-id", 3, false]],
    extra: [["param-temperature", 3, false]],
  },
  {
    name: "py LangChain with bind_tools later in the file",
    path: "app/agent_tools.py",
    content: src(`
from langchain_openai import ChatOpenAI

llm = ChatOpenAI(model="gpt-4.1")
agent = llm.bind_tools([search])
`),
    findings: [["model-id", 3, false]],
    extra: [],
  },
  {
    name: "ts Vercel streamText with temperature",
    path: "app/api/gen/route.ts",
    content: src(`
import { openai } from "@ai-sdk/openai";
import { streamText } from "ai";

export async function POST(req: Request) {
  const { messages } = await req.json();
  const result = streamText({
    model: openai("gpt-4.1"),
    messages,
    temperature: 0.4,
  });
  return result.toDataStreamResponse();
}
`),
    findings: [["model-id", 7, false]],
    extra: [["param-temperature", 9, false]],
  },
  {
    name: "py Azure client",
    path: "app/azure_chat.py",
    content: src(`
import os

from openai import AzureOpenAI

client = AzureOpenAI(
    azure_endpoint=os.environ["AZURE_OPENAI_ENDPOINT"],
    api_version="2024-10-21",
)
resp = client.chat.completions.create(model="gpt-4o", messages=[{"role": "user", "content": "hi"}])
`),
    findings: [["model-id", 9, false]],
    extra: [],
  },
  {
    name: ".env with temperature",
    path: "services/api/.env",
    content: "OPENAI_MODEL=gpt-4o\nOPENAI_TEMPERATURE=0.2\n",
    findings: [["model-id", 1, false]],
    extra: [],
  },
  {
    name: "yaml with temperature in the same block",
    path: "config/agent.yaml",
    content: "agent:\n  model: gpt-4.1-mini\n  temperature: 0.2\n",
    findings: [["model-id", 2, false]],
    extra: [],
  },
  {
    name: "docker compose env list",
    path: "docker-compose.yml",
    content: "services:\n  api:\n    environment:\n      - OPENAI_MODEL=gpt-4o\n",
    findings: [["model-id", 4, false]],
    extra: [],
  },
  {
    // Notebooks get the full fix now: reasoning effort "none" is added on the model's line, so temperature stays valid.
    name: "notebook with temperature",
    path: "notebooks/tuning.ipynb",
    content: NB_TEMP,
    findings: [["model-id", lineOf(NB_TEMP, "gpt-4o-mini"), true]],
    extra: [["param-temperature", lineOf(NB_TEMP, "temperature=0.7"), true]],
    after: notebook(NB_TEMP_CELLS("gpt-6-luna", ', reasoning_effort="none"')),
  },
  {
    name: "tts-1 has no automatic fix",
    path: "app/speak.py",
    content: src(`
from openai import OpenAI

client = OpenAI()
audio = client.audio.speech.create(model="tts-1", voice="alloy", input="Hello there")
audio.write_to_file("hello.mp3")
`),
    findings: [["model-id", 4, false]],
    extra: [],
  },
  {
    name: "past event",
    path: "app/old.py",
    content: 'import example_sdk\n\nclient = example_sdk.Client()\nclient.generate(model="example-old-model", prompt="hi")\n',
    findings: [["model-id", 4, false]],
    extra: [],
  },
  {
    name: "price change",
    path: "app/priced.py",
    content: 'client.generate(model="example-priced-model", prompt="hi")\n',
    findings: [["model-id", 1, false]],
    extra: [],
  },
  {
    name: "dict keys in a price table",
    path: "app/pricing.py",
    content: 'PRICES_PER_MTOK = {\n    "gpt-4o": (2.50, 10.00),\n    "gpt-4o-mini": (0.15, 0.60),\n}\n',
    findings: [
      ["model-id", 2, false],
      ["model-id", 3, false],
    ],
    extra: [],
  },
  {
    name: "comparison",
    path: "app/limits.py",
    content: 'def max_context(model: str) -> int:\n    if model == "gpt-4.1":\n        return 100_000\n    return 8_000\n',
    findings: [["model-id", 2, false]],
    extra: [],
  },
  {
    name: "docstring mention is documentation, like a comment",
    path: "app/helpers.py",
    content: 'def describe() -> str:\n    """Return a label. We call gpt-4o elsewhere."""\n    return "assistant"\n',
    findings: [],
    extra: [],
  },
  {
    name: "test file assertion",
    path: "tests/test_chat.py",
    content: src(`
from unittest.mock import patch

from app.chat import answer


def test_answer_uses_model():
    with patch("app.chat.client.chat.completions.create") as create:
        answer("hi")
        assert create.call_args.kwargs["model"] == "gpt-4o"
`),
    findings: [["model-id", 9, false]],
    extra: [],
  },
  {
    name: "ruby with temperature",
    path: "lib/assistant.rb",
    content:
      'require "openai"\n\nclient = OpenAI::Client.new\nresponse = client.chat(parameters: { model: "gpt-4o", messages: [{ role: "user", content: "Hi" }], temperature: 0.7 })\n',
    findings: [["model-id", 4, false]],
    extra: [],
  },
  {
    name: "audio translations endpoint",
    path: "app/translate.py",
    content: src(`
from openai import OpenAI

client = OpenAI()
with open("speech.mp3", "rb") as f:
    result = client.audio.translations.create(model="whisper-1", file=f)
`),
    findings: [["endpoint", 5, false]],
    extra: [],
  },
  {
    name: "README with includeDocs",
    path: "README.md",
    content: "# My bot\n\nIt uses gpt-4o for chat.\n",
    includeDocs: true,
    findings: [["model-id", 3, false]],
    extra: [],
  },
];

const LONG_LINE = "export const DATA = [" + Array.from({ length: 300 }, (_, i) => `"item-${i}"`).join(",") + ', "gpt-4o"];\n';

/** Tricky negatives: none of these may produce a finding. */
export const negatives: CorpusCase[] = [
  {
    name: "gpt-4o-mini-transcribe when only gpt-4o-mini is listed",
    path: "app/transcribe.py",
    content: src(`
from openai import OpenAI

client = OpenAI()
with open("a.mp3", "rb") as f:
    text = client.audio.transcriptions.create(model="gpt-4o-mini-transcribe", file=f)
`),
    findings: [],
  },
  { name: "gpt-4.10 is not gpt-4.1", path: "src/model.ts", content: 'export const MODEL = "gpt-4.10";\n', findings: [] },
  {
    name: "gpt-4o inside longer words",
    path: "app/names.py",
    content: 'NAME = "mygpt-4o"\nalias = "gpt-4o_backup"\nx = "gpt-4ox"\ny = "gpt-4o.v2"\n',
    findings: [],
  },
  {
    name: "gpt-4o-search-preview",
    path: "app/search.py",
    content: 'resp = client.chat.completions.create(model="gpt-4o-search-preview", messages=m)\n',
    findings: [],
  },
  {
    name: "gpt-4o-realtime-preview",
    path: "src/realtime.ts",
    content: 'const url = "wss://api.openai.com/v1/realtime?model=gpt-4o-realtime-preview";\n',
    findings: [],
  },
  {
    name: "gpt-4o-audio-preview",
    path: "app/audio.py",
    content: 'client.chat.completions.create(model="gpt-4o-audio-preview", modalities=["text", "audio"], messages=m)\n',
    findings: [],
  },
  { name: "gpt-4.1-nano is not listed", path: "app/nano.py", content: 'MODEL = "gpt-4.1-nano"\n', findings: [] },
  { name: "chatgpt-4o-latest", path: "app/latest.py", content: 'MODEL = "chatgpt-4o-latest"\n', findings: [] },
  { name: "older unlisted snapshot", path: "app/snap.py", content: 'MODEL = "gpt-4o-2024-05-13"\n', findings: [] },
  { name: "uppercase display label", path: "src/labels.ts", content: 'export const LABEL = "GPT-4o";\n', findings: [] },
  { name: "python identifier with underscore", path: "app/vars.py", content: "gpt_4o = 1\nprint(gpt_4o)\n", findings: [] },
  { name: "tts-1-hd is not tts-1", path: "app/hd.py", content: 'client.audio.speech.create(model="tts-1-hd", voice="alloy", input="x")\n', findings: [] },
  {
    name: "fine-tune of an unaffected base",
    path: "app/ft_old.py",
    content: 'MODEL = "ft:gpt-3.5-turbo-0125:acme::abc123"\n',
    findings: [],
  },
  { name: "URL slug", path: "src/links.ts", content: 'export const DEMO = "https://example.com/gpt-4o-mini-demo";\n', findings: [] },
  { name: "css class", path: "web/styles.css", content: ".gpt-4o-card { color: red; }\n", findings: [] },
  {
    name: "JSX text naming an unlisted model",
    path: "app/promo.tsx",
    content: "export const Promo = () => <p>Try gpt-4o-mini-tts today</p>;\n",
    findings: [],
  },
  {
    name: "python comments only",
    path: "app/notes.py",
    content: '# We used gpt-4o before the move.\nMODEL = "gpt-6-luna"  # was gpt-4o-mini\n',
    findings: [],
  },
  {
    name: "js line and block comments",
    path: "src/notes.ts",
    content: '// TODO: move off gpt-4o\n/* gpt-4.1 was slower\n   than gpt-4.1-mini */\nexport const MODEL = "gpt-6-luna";\n',
    findings: [],
  },
  { name: ".env commented out", path: ".env.local", content: "# OPENAI_MODEL=gpt-4o\nOPENAI_MODEL=gpt-6-luna\n", findings: [] },
  { name: "yaml comment", path: "config/app.yaml", content: "# model: gpt-4o\nmodel: gpt-6-luna  # was gpt-4.1\n", findings: [] },
  { name: "CHANGELOG.md", path: "CHANGELOG.md", content: "## 1.2.0\n\n- Switched from gpt-4o to gpt-4o-mini.\n", findings: [] },
  { name: "README.md without includeDocs", path: "README.md", content: "Set `OPENAI_MODEL=gpt-4o` in your .env\n", findings: [] },
  {
    name: "docs folder code fence",
    path: "docs/guide.md",
    content: '```python\nclient.chat.completions.create(model="gpt-4o", messages=m)\n```\n',
    findings: [],
  },
  { name: "rst docs", path: "docs/source/index.rst", content: "Uses ``gpt-4.1`` by default.\n", findings: [] },
  {
    name: "package-lock.json",
    path: "package-lock.json",
    content: '{"packages": {"node_modules/gpt-4o-tokenizer": {"version": "1.0.0", "note": "gpt-4o"}}}\n',
    findings: [],
  },
  { name: "yarn.lock", path: "yarn.lock", content: '"gpt-4o-helper@^1.0.0":\n  version "1.0.0"\n  # gpt-4o\n', findings: [] },
  { name: "poetry.lock", path: "poetry.lock", content: '[[package]]\nname = "x"\ndescription = "wrapper for gpt-4o"\n', findings: [] },
  { name: "minified bundle", path: "public/app.min.js", content: 'var a={model:"gpt-4o"};fetch(u,{body:JSON.stringify(a)});\n', findings: [] },
  {
    name: "node_modules",
    path: "node_modules/openai/src/resources/chat/completions.ts",
    content: 'export type ChatModel = "gpt-4o" | "gpt-4o-mini";\n',
    findings: [],
  },
  {
    name: "site-packages in a venv",
    path: ".venv/lib/python3.12/site-packages/litellm/utils.py",
    content: 'DEFAULT = "gpt-4o"\n',
    findings: [],
  },
  { name: "vendor folder", path: "vendor/sdk/models.go", content: 'const Default = "gpt-4o"\n', findings: [] },
  { name: "build output", path: "build/server.js", content: 'const m = "gpt-4o";\n', findings: [] },
  { name: "dist output", path: "packages/web/dist/index.js", content: 'const m = "gpt-4o";\n', findings: [] },
  { name: "pycache", path: "app/__pycache__/chat.cpython-312.py", content: 'MODEL = "gpt-4o"\n', findings: [] },
  { name: "line longer than 2000 characters", path: "src/data.js", content: LONG_LINE, findings: [] },
  { name: "binary content", path: "assets/blob.dat", content: 'abc\u0000def "gpt-4o" \u0000', findings: [] },
];

export const corpus: CorpusCase[] = [...positives, ...negatives];
