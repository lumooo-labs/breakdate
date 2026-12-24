// Smoke test against the real bundled dataset. The dataset is filled by another team, so this test
// only checks what the data actually contains.
import { events } from "@breakdate/data";
import { expect, test } from "vitest";
import { applyEdits, planFixes, scan } from "../src/index.js";

const TODAY = "2026-12-22";

test("scan and fix run on the real dataset", () => {
  const files = [
    {
      path: "app/chat.py",
      content:
        'from openai import OpenAI\nclient = OpenAI()\nr = client.chat.completions.create(\n    model="gpt-4o",\n    messages=m,\n    temperature=0.2,\n)\n',
    },
    { path: "src/a.ts", content: 'const r = await openai.responses.create({ model: "gpt-4.1-mini", input });\n' },
    { path: ".env", content: "OPENAI_MODEL=gpt-4o-mini\n" },
    { path: "app/speech.py", content: 'client.audio.speech.create(model="tts-1", voice="alloy", input="x")\n' },
  ];
  const result = scan(files, { today: TODAY });
  const plan = planFixes(files, result, { today: TODAY });
  const after = applyEdits(files, plan.edits);
  const again = scan(after, { today: TODAY });
  expect(again.findings.filter((f) => f.fixable)).toEqual([]);
  expect(planFixes(after, again, { today: TODAY }).edits).toEqual([]);

  // When the dataset lists gpt-4o with the luna rule, the full fix must happen.
  const gpt4o = events.find((e) => e.kind === "model-retirement" && e.provider === "openai" && e.models?.includes("gpt-4o"));
  if (gpt4o) {
    const f = result.findings.find((x) => x.file === "app/chat.py" && x.ruleId === "model-id");
    expect(f?.eventId).toBe(gpt4o.id);
    expect(f?.date).toBe(gpt4o.date);
    if (gpt4o.migrationRules?.includes("openai-to-gpt-6-luna") && gpt4o.replacements?.[0] === "gpt-6-luna") {
      expect(after[0]!.content).toContain('model="gpt-6-luna",\n    reasoning_effort="none",');
    }
  }
  for (const f of result.findings) {
    expect(f.message).not.toMatch(/[\u2013\u2014]/);
    expect(f.daysLeft).toBeTypeOf("number");
  }
});

test("every model ID in the real dataset is found when quoted in code", () => {
  const modelEvents = events.filter((e) => e.kind === "model-retirement");
  const ids = [...new Set(modelEvents.flatMap((e) => e.models ?? []))];
  if (ids.length === 0) return;
  // IDs only Azure retires are found in Azure code. Outside it, Azure's dates do not apply.
  const azureOnly = new Set(ids.filter((id) => modelEvents.every((e) => !e.models?.includes(id) || e.provider === "azure-openai")));
  const plain = ids.filter((id) => !azureOnly.has(id));
  const azure = [...azureOnly];
  const found = (path: string, header: string, list: string[]) => {
    const content = header + list.map((id, i) => `MODEL_${i} = "${id}"`).join("\n") + "\n";
    const r = scan([{ path, content }], { today: TODAY });
    return new Set(r.findings.filter((f) => f.ruleId === "model-id" || f.ruleId === "fine-tune-id").map((f) => f.match));
  };
  const plainFound = found("all.py", "", plain);
  expect(plain.filter((id) => !plainFound.has(id))).toEqual([]);
  const azureFound = found("azure_all.py", "from openai import AzureOpenAI\n", azure);
  expect(azure.filter((id) => !azureFound.has(id))).toEqual([]);
  if (azure.length) {
    const outside = found("plain.py", "", azure);
    expect([...outside]).toEqual([]);
  }
});
