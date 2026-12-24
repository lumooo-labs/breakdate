// Before and after code for the gpt-6-luna move, shown on model pages. Owner: web-public.
//
// The "after" code is exactly what `npx breakdate fix` writes for the "before" code: luna.test.ts
// runs @breakdate/core's scan, planFixes and applyEdits on every example and compares. The rules
// come from OpenAI's GPT-6 migration quickstart (LUNA_DOCS_URL):
// - Models that never took a reasoning effort (gpt-4o and gpt-4.1 families) move with effort "none",
//   which keeps temperature, top_p, logprobs and Chat Completions tools valid on gpt-6-luna.
// - Reasoning models (gpt-5.4-nano) keep the effort they use today.
import { addsEffortNone, LUNA_DOCS_URL, LUNA_MODEL, SDK_MIN } from "@breakdate/core";

export type LunaLang = "python" | "javascript";
export type LunaApi = "chat" | "responses";

export interface LunaExample {
  lang: LunaLang;
  api: LunaApi;
  /** "Python, Chat Completions" */
  title: string;
  /** File name shown above the code, also the path the test scans. */
  file: string;
  before: string;
  after: string;
}

export const LUNA = {
  model: LUNA_MODEL,
  docsUrl: LUNA_DOCS_URL,
  /** OpenAI's gpt-6-luna model page (effort values, parameter rules). */
  modelUrl: "https://developers.openai.com/api/docs/models/gpt-6-luna",
  pythonSdkMin: SDK_MIN.pyEffort,
  nodeSdkMin: SDK_MIN.nodeNone,
  pythonChangelog: "https://github.com/openai/openai-python/blob/main/CHANGELOG.md",
  nodeChangelog: "https://github.com/openai/openai-node/blob/master/CHANGELOG.md",
} as const;

/**
 * "effort-none" for gpt-4o and gpt-4.1 families; "keep-effort" for models that already reason.
 * Uses the fixer's own rule (addsEffortNone in packages/core/src/rules.ts), so the page and the fix cannot drift.
 */
export function lunaMode(model: string): "effort-none" | "keep-effort" {
  return addsEffortNone(model) ? "effort-none" : "keep-effort";
}

function pyChat(model: string, effort: boolean): string {
  return `from openai import OpenAI

client = OpenAI()

response = client.chat.completions.create(
    model="${model}",
${effort ? `    reasoning_effort="none",\n` : ""}    temperature=0.2,
    messages=[{"role": "user", "content": "Summarise this ticket."}],
)
print(response.choices[0].message.content)
`;
}

function pyResponses(model: string, effort: boolean): string {
  return `from openai import OpenAI

client = OpenAI()

response = client.responses.create(
    model="${model}",
${effort ? `    reasoning={"effort": "none"},\n` : ""}    temperature=0.2,
    input="Summarise this ticket.",
)
print(response.output_text)
`;
}

function jsChat(model: string, effort: boolean): string {
  return `import OpenAI from "openai";

const client = new OpenAI();

const response = await client.chat.completions.create({
  model: "${model}",
${effort ? `  reasoning_effort: "none",\n` : ""}  temperature: 0.2,
  messages: [{ role: "user", content: "Summarise this ticket." }],
});
console.log(response.choices[0].message.content);
`;
}

function jsResponses(model: string, effort: boolean): string {
  return `import OpenAI from "openai";

const client = new OpenAI();

const response = await client.responses.create({
  model: "${model}",
${effort ? `  reasoning: { effort: "none" },\n` : ""}  temperature: 0.2,
  input: "Summarise this ticket.",
});
console.log(response.output_text);
`;
}

function pyChatKeep(model: string): string {
  return `from openai import OpenAI

client = OpenAI()

response = client.chat.completions.create(
    model="${model}",
    reasoning_effort="low",
    messages=[{"role": "user", "content": "Summarise this ticket."}],
)
print(response.choices[0].message.content)
`;
}

function pyResponsesKeep(model: string): string {
  return `from openai import OpenAI

client = OpenAI()

response = client.responses.create(
    model="${model}",
    reasoning={"effort": "low"},
    input="Summarise this ticket.",
)
print(response.output_text)
`;
}

function jsChatKeep(model: string): string {
  return `import OpenAI from "openai";

const client = new OpenAI();

const response = await client.chat.completions.create({
  model: "${model}",
  reasoning_effort: "low",
  messages: [{ role: "user", content: "Summarise this ticket." }],
});
console.log(response.choices[0].message.content);
`;
}

function jsResponsesKeep(model: string): string {
  return `import OpenAI from "openai";

const client = new OpenAI();

const response = await client.responses.create({
  model: "${model}",
  reasoning: { effort: "low" },
  input: "Summarise this ticket.",
});
console.log(response.output_text);
`;
}

/** Four examples (Python and JavaScript, Chat Completions and Responses) for one old model ID. */
export function lunaExamples(model: string): LunaExample[] {
  const to = LUNA_MODEL;
  if (lunaMode(model) === "keep-effort") {
    return [
      { lang: "python", api: "chat", title: "Python, Chat Completions", file: "app/chat.py", before: pyChatKeep(model), after: pyChatKeep(to) },
      { lang: "python", api: "responses", title: "Python, Responses", file: "app/respond.py", before: pyResponsesKeep(model), after: pyResponsesKeep(to) },
      { lang: "javascript", api: "chat", title: "JavaScript, Chat Completions", file: "src/chat.js", before: jsChatKeep(model), after: jsChatKeep(to) },
      { lang: "javascript", api: "responses", title: "JavaScript, Responses", file: "src/respond.js", before: jsResponsesKeep(model), after: jsResponsesKeep(to) },
    ];
  }
  return [
    { lang: "python", api: "chat", title: "Python, Chat Completions", file: "app/chat.py", before: pyChat(model, false), after: pyChat(to, true) },
    { lang: "python", api: "responses", title: "Python, Responses", file: "app/respond.py", before: pyResponses(model, false), after: pyResponses(to, true) },
    { lang: "javascript", api: "chat", title: "JavaScript, Chat Completions", file: "src/chat.js", before: jsChat(model, false), after: jsChat(to, true) },
    { lang: "javascript", api: "responses", title: "JavaScript, Responses", file: "src/respond.js", before: jsResponses(model, false), after: jsResponses(to, true) },
  ];
}
