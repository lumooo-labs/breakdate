// Proof of use. On 22 Dec 2026 a blind review of 531 warnings in 57 public repos the rules had not been tuned on found
// that a model name with no call in sight was a real break about 1 time in 3, and 9 times in 10 with one. So a name
// now counts as a break only when something shows it is used. The rest are lines to check: severity "info" with
// `check: true`. Each block has both sides. Real dataset, today 22 Dec 2026.
import { describe, expect, test } from "vitest";
import { type Finding, planFixes, scan } from "../src/index.js";

const TODAY = "2026-12-22";
const all = (...files: Array<[string, string]>) => scan(files.map(([path, content]) => ({ path, content })), { today: TODAY }).findings;
const word = (f: Finding) => (f.check ? "check" : f.severity);
/** What each model line in the first file is: breaks, changes, check or info. */
const kinds = (...files: Array<[string, string]>) => all(...files).filter((f) => f.model && f.file === files[0]![0]).map(word);

describe("a name with no call in sight is a line to check", () => {
  test("it is a note with check: true, says why, and gets no edit and no step", () => {
    const files = [{ path: "a.py", content: 'NAMES = pick("gpt-4o")\n' }];
    const r = scan(files, { today: TODAY });
    expect(r.findings).toHaveLength(1);
    expect(r.findings[0]).toMatchObject({ severity: "info", check: true, fixable: false, date: "2027-01-14" });
    expect(r.findings[0]!.message).toMatch(/does not count as a break\. Check this line yourself\.$/);
    expect(r.findings[0]!.message).not.toMatch(/[\u2013\u2014]/);
    expect(r.earliest).toBeUndefined();
    const plan = planFixes(files, r, { today: TODAY });
    expect(plan.edits).toEqual([]);
    expect(plan.manual).toEqual([]);
  });
  test("a break has no check field", () => {
    const f = all(["a.py", 'client.chat.completions.create(model="gpt-4o", messages=m)\n'])[0]!;
    expect(f.severity).toBe("breaks");
    expect("check" in f).toBe(false);
  });
  test("a line that names the model twice keeps the stronger reading", () => {
    expect(kinds(["a.py", 'from typing import Literal\nclass S:\n    model: Literal["gpt-4o", "gpt-4.1"] = "gpt-4o"\n'])).toEqual(["info", "check"]);
  });
});

describe("what counts as proof in Python and JS", () => {
  test("the file calls a provider or imports an SDK", () => {
    expect(kinds(["a.py", 'x = pick("gpt-4o")\n'])).toEqual(["check"]);
    expect(kinds(["a.py", 'import openai\nx = pick("gpt-4o")\n'])).toEqual(["breaks"]);
    expect(kinds(["a.py", 'x = pick("gpt-4o")\nrequests.post("https://api.openai.com/v1/chat/completions", json=x)\n'])).toEqual(["breaks"]);
    expect(kinds(["a.ts", 'import { generateText } from "ai";\nconst x = pick("gpt-4o");\n'])).toEqual(["breaks"]);
  });
  test("an SDK named only in a comment is no proof", () => {
    expect(kinds(["a.py", '# import openai\nx = pick("gpt-4o")\n'])).toEqual(["check"]);
    expect(kinds(["a.ts", '// import OpenAI from "openai";\nconst x = pick("gpt-4o");\n'])).toEqual(["check"]);
  });
  test("the call around it is a model call, not a settings record", () => {
    expect(kinds(["a.py", 'a = marvin_like.Agent("gpt-4o")\n'])).toEqual(["breaks"]);
    expect(kinds(["a.py", 'llm = get_model("gpt-4o")\n'])).toEqual(["breaks"]);
    expect(kinds(["a.py", 'cfg = ModelInfo("gpt-4o")\n'])).toEqual(["check"]);
  });
  test("the setting is read by name in a file that calls a provider", () => {
    const use = 'import openai\nfrom settings import SUMMARY_MODEL\nopenai.chat.completions.create(model=SUMMARY_MODEL, messages=m)\n';
    expect(kinds(["settings.py", 'SUMMARY_MODEL = "gpt-4o"\n'], ["app.py", use])).toEqual(["breaks"]);
    expect(kinds(["settings.py", 'SUMMARY_MODEL = "gpt-4o"\n'], ["app.py", "print(1)\n"])).toEqual(["check"]);
    // "model" is used everywhere, so finding it elsewhere proves nothing.
    expect(kinds(["settings.py", 'model = "gpt-4o"\n'], ["app.py", "import openai\nrun(model=model)\n"])).toEqual(["check"]);
  });
  test("the default model, by its name or as the default of a model variable", () => {
    expect(kinds(["a.ts", 'export const DEFAULT_MODEL = "gpt-4o";\n'])).toEqual(["breaks"]);
    expect(kinds(["a.py", 'name = os.getenv("CHAT_MODEL", "gpt-4o")\n'])).toEqual(["breaks"]);
    expect(kinds(["a.ts", 'const name = process.env.CHAT_MODEL ?? "gpt-4o";\n'])).toEqual(["breaks"]);
    expect(kinds(["a.py", 'name = os.getenv("CHAT_TITLE", "gpt-4o")\n'])).toEqual(["check"]);
  });
  test("a variable set for the program", () => {
    expect(kinds(["a.py", 'import os\nos.environ["CHAT_MODEL"] = "gpt-4o"\n'])).toEqual(["breaks"]);
  });
  test("a request body, but not a function's own parameters", () => {
    expect(kinds(["a.py", 'send({"model": "gpt-4o", "messages": m})\n'])).toEqual(["breaks"]);
    expect(kinds(["a.ts", 'const mask = { model: "gpt-4o", temperature: 0.5 };\n'])).toEqual(["breaks"]);
    expect(kinds(["a.py", 'def send(messages, name="gpt-4o"):\n    pass\n'])).toEqual(["check"]);
  });
  test("a command line or a request body inside a string", () => {
    expect(kinds(["a.py", 'CMD = "aider --model gpt-4o --yes"\n'])).toEqual(["breaks"]);
    expect(kinds(["a.py", `body = '{"model": "gpt-4o", "messages": [{"role": "user", "content": "hi"}]}'\n`])).toEqual(["breaks"]);
  });
  test("a test that calls the live API", () => {
    const live = 'import os, pytest\n@pytest.mark.skipif(not os.getenv("OPENAI_API_KEY"), reason="needs a key")\ndef test_live():\n    chat = Chat("gpt-4o")\n    assert chat.ask("hello")\n';
    expect(kinds(["tests/test_live.py", live])).not.toContain("check");
  });
});

describe("other files", () => {
  test("settings files prove themselves; other JSON does not", () => {
    expect(kinds(["config.yaml", "model: gpt-4o\n"])).toEqual(["breaks"]);
    expect(kinds([".env", "OPENAI_MODEL=gpt-4o\n"])).toEqual(["breaks"]);
    expect(kinds(["config.json", '{ "model": "gpt-4o" }\n'])).toEqual(["breaks"]);
    expect(kinds(["public/tile.json", '{ "model": "gpt-4o" }\n'])).toEqual(["check"]);
  });
  test("Go and other languages need a call to a provider in the file", () => {
    expect(kinds(["a.go", 'package main\n\nvar name = "gpt-4o"\n'])).toEqual(["check"]);
    expect(kinds(["a.go", 'package main\n\nimport "github.com/sashabaranov/go-openai"\n\nvar name = "gpt-4o"\n'])).toEqual(["breaks"]);
  });
  test("a Svelte or Vue component is read from its script", () => {
    expect(kinds(["a.vue", '<script setup>\nimport OpenAI from "openai";\nconst r = await client.chat.completions.create({ model: "gpt-4o", messages });\n</script>\n<template><p>hi</p></template>\n'])).toEqual(["breaks"]);
    expect(kinds(["a.vue", '<script setup>\nconst label = pick("gpt-4o");\n</script>\n'])).toEqual(["check"]);
  });
  test("a Cursor rule file is a document", () => {
    expect(all([".cursor/rules/evals.mdc", 'llm = LLM(provider="openai", model="gpt-4o")\n'])).toEqual([]);
  });
});

describe("Azure deployments", () => {
  const bicep = "param deployments array = [\n  {\n    name: 'gpt-4o'\n    model: 'gpt-4o'\n    version: '2024-11-20'\n  }\n]\n// Microsoft.CognitiveServices/accounts/deployments\n";
  test("a version pinned in a deployment file sets the date, there and in the app", () => {
    const fs = all(["infra/openai.bicep", bicep], ["app/config.py", 'import openai\nNAME = os.getenv("AZURE_OPENAI_DEPLOYMENT_NAME", "gpt-4o")\n']);
    const app = fs.find((f) => f.file === "app/config.py")!;
    expect([app.severity, app.date]).toEqual(["breaks", "2027-04-14"]);
    expect(app.message).toContain("Your deployment files name this version.");
  });
  test("a deployment's own name is a label; its model line retires", () => {
    const fs = all(["infra/openai.bicep", bicep]).map((f) => [f.line, f.severity]);
    expect(fs).toEqual([
      [3, "info"],
      [4, "breaks"],
    ]);
    const tf = 'resource "azurerm_cognitive_deployment" "chat" {\n  name = "gpt-4o"\n  model {\n    format = "OpenAI"\n    name   = "gpt-4o"\n    version = "2024-11-20"\n  }\n}\n';
    expect(all(["main.tf", tf]).map((f) => [f.line, f.severity])).toEqual([
      [2, "info"],
      [5, "breaks"],
    ]);
  });
  test("a model name next to azure_deployment is not what is sent", () => {
    const py = 'import litellm\nm = ModelConfig(model="gpt-4o", azure_deployment_name=os.environ["DEPLOYMENT"])\n';
    expect(kinds(["a.py", py])).toEqual(["info"]);
  });
});

describe("dates and services", () => {
  test("engine: gpt-4 is OpenAI's old word for a model, unless the file mentions Azure", () => {
    expect(all(["prompt.yml", "params:\n  engine: gpt-4\n"]).map((f) => f.date)).toEqual(["2026-10-23"]);
    expect(all(["prompt.yml", "api_type: azure\nparams:\n  engine: gpt-4\n"]).map((f) => f.date)).toEqual(["2025-06-06"]);
  });
  test("a client pointed at a local server or a free proxy does not call OpenAI", () => {
    const call = 'openai.chat.completions.create(model="gpt-3.5-turbo", messages=m)\n';
    expect(kinds(["a.py", `import openai\nopenai.base_url = "http://localhost:3040/v1/"\n${call}`])).toEqual(["info"]);
    expect(kinds(["a.py", `import openai\nopenai.base_url = "https://api.openai.com/v1/"\n${call}`])).toEqual(["breaks"]);
    expect(kinds(["a.py", 'from g4f.client import Client\nclient = Client()\nclient.chat.completions.create(model="gpt-3.5-turbo", messages=m)\n'])).toEqual(["info"]);
  });
  test("a constant only compared with is a name check", () => {
    expect(kinds(["a.py", 'import openai\nIMAGE_TWO = "gpt-4o"\nif model == IMAGE_TWO:\n    size = 1\n'])).toEqual(["info"]);
    expect(kinds(["a.py", 'import openai\nIMAGE_TWO = "gpt-4o"\nrun(IMAGE_TWO)\n'])).toEqual(["breaks"]);
  });
});
