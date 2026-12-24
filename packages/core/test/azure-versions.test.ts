// Azure lists one model name with several versions, each with its own date. Code that talks to Azure names a
// deployment, usually the plain model name, so a plain name gets the earliest date among the versions still running,
// and the message names that version and says the other versions retire later. Real dataset.
import { events } from "@breakdate/data";
import { describe, expect, test } from "vitest";
import { planFixes, scan } from "../src/index.js";

const TODAY = "2026-12-22";
const azureCall = (model: string) =>
  `from openai import AzureOpenAI\nc = AzureOpenAI(azure_endpoint=EP, api_version="2024-10-21")\nc.chat.completions.create(model="${model}", messages=m)\n`;
const primary = (content: string, path = "app/chat.py") => {
  const files = [{ path, content }];
  const r = scan(files, { today: TODAY });
  return { r, f: r.findings.filter((x) => x.ruleId === "model-id"), plan: planFixes(files, r, { today: TODAY }) };
};

describe("plain Azure model names report the version that retires first", () => {
  test.each([
    ["gpt-4o", "2027-01-14", "Azure version 2024-05-13 of gpt-4o retires on 14 Jan 2027 (23 days); other versions retire later."],
    ["gpt-4o-mini-tts", "2027-01-20", "Azure version 2025-03-20 of gpt-4o-mini-tts retires on 20 Jan 2027 (29 days); other versions retire later."],
    [
      "gpt-4o-mini-transcribe",
      "2027-01-20",
      "Azure version 2025-03-20 of gpt-4o-mini-transcribe retires on 20 Jan 2027 (29 days); other versions retire later.",
    ],
    ["gpt-realtime-mini", "2027-04-06", "Azure version 2025-10-06 of gpt-realtime-mini retires on 6 Apr 2027 (105 days); other versions retire later."],
    ["gpt-audio-mini", "2027-04-06", "Azure version 2025-10-06 of gpt-audio-mini retires on 6 Apr 2027 (105 days); other versions retire later."],
    [
      "model-router",
      "2027-01-27",
      "Azure versions 2025-05-19 and 2025-08-07 of model-router retire on 27 Jan 2027 (36 days); other versions retire later.",
    ],
    ["gpt-chat-latest", "2027-01-12", "Azure version 2026-08-06 of gpt-chat-latest retires on 12 Jan 2027 (21 days); other versions retire later."],
  ])("%s", (model, date, head) => {
    const { f } = primary(azureCall(model));
    expect(f).toHaveLength(1);
    expect(f[0]!.date).toBe(date);
    expect(f[0]!.message.startsWith(head), f[0]!.message).toBe(true);
    expect(f[0]!.confidence).toBe("official");
    expect(f[0]!.fixable).toBe(false);
    expect(f[0]!.message).not.toMatch(/[\u2013\u2014]/);
  });

  test("a versioned ID keeps its own date and the plain message", () => {
    const later = primary(azureCall("gpt-4o-2024-11-20")).f;
    expect(later.map((x) => x.date)).toEqual(["2027-04-14"]);
    expect(later[0]!.message).toMatch(/^gpt-4o-2024-11-20 stops working on 14 Apr 2027 \(113 days\)\./);
    const first = primary(azureCall("gpt-4o-2024-05-13")).f;
    expect(first.map((x) => x.date)).toEqual(["2027-01-14"]);
    expect(first[0]!.message).toMatch(/^gpt-4o-2024-05-13 stops working on 14 Jan 2027 \(23 days\)\./);
  });

  test("the plain name is never edited on Azure, and the step names the version too", () => {
    const { plan } = primary(azureCall("gpt-4o"));
    expect(plan.edits).toEqual([]);
    // Azure events get the Azure deployment step (fourth audit): the value is a deployment name, not a model to rename.
    expect(plan.manual.filter((m) => m.ruleId === "azure-deployment").map((m) => m.message)).toEqual([
      "Not changed: on Azure the model value is a deployment name. Azure version 2024-05-13 of gpt-4o stops working on 14 Jan 2027; other versions retire later. Deploy a replacement that Azure lists for your region, then point this code at the new deployment.",
    ]);
    const router = primary(azureCall("model-router")).plan.manual.filter((m) => m.ruleId === "azure-deployment").map((m) => m.message);
    expect(router).toEqual([
      "Not changed: on Azure the model value is a deployment name. Azure versions 2025-05-19 and 2025-08-07 of model-router stop working on 27 Jan 2027; other versions retire later. Deploy a replacement that Azure lists for your region, then point this code at the new deployment.",
    ]);
  });

  test("plain OpenAI code still gets OpenAI's date and message", () => {
    const { f } = primary('from openai import OpenAI\nc = OpenAI()\nc.chat.completions.create(model="gpt-4o", messages=m)\n');
    expect(f.map((x) => [x.eventId, x.date])).toEqual([["openai-2027-01-14-gpt-4o", "2027-01-14"]]);
    expect(f[0]!.message).toMatch(/^gpt-4o stops working on 14 Jan 2027/);
  });

  test("in a file that uses both, the note names the Azure version", () => {
    const content =
      'from openai import OpenAI, AzureOpenAI\noai = OpenAI()\naz = AzureOpenAI()\nclient = pick(oai, az)\nclient.chat.completions.create(model="gpt-4o-mini-transcribe", messages=m)\n';
    const { r, f } = primary(content);
    expect(f.map((x) => x.date)).toEqual(["2027-01-20"]);
    expect(r.findings.filter((x) => x.ruleId === "azure-dates-differ")).toEqual([]);
    expect(f[0]!.message).toContain("OpenAI shuts gpt-4o-mini-transcribe down on 26 Feb 2027 and Azure version 2025-03-20 on 20 Jan 2027");
  });

  test("every Azure event that holds a plain name with versions gives those versions", () => {
    const withVersions = events.filter((e) => e.versions?.length);
    expect(withVersions.map((e) => e.id).sort()).toEqual(
      [
        "azure-openai-2027-01-12-gpt-chat-latest",
        "azure-openai-2027-01-14-gpt-4o",
        "azure-openai-2027-01-20-gpt-4o-mini-transcribe",
        "azure-openai-2027-01-20-gpt-4o-mini-tts",
        "azure-openai-2027-01-27-model-router",
        "azure-openai-2027-04-06-gpt-audio-mini",
        "azure-openai-2027-04-06-gpt-realtime-mini",
      ].sort(),
    );
  });
});
