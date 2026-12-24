import { describe, expect, it } from "vitest";
import { awsBedrockEvents } from "../src/events/aws-bedrock.js";
import { validateEvents } from "../src/validate.js";
import type { BreakEvent } from "../src/types.js";

const URL = "https://docs.aws.amazon.com/bedrock/latest/userguide/model-lifecycle-legacy.html";
const find = (id: string): BreakEvent | undefined => awsBedrockEvents.find((e) => e.models?.includes(id));
const slug = (e: BreakEvent) => `${e.provider}-${e.date}-${e.models![0]!}`.toLowerCase().replace(/[^a-z0-9.-]/g, "-");

describe("aws-bedrock events: shape", () => {
  it("passes the dataset validator on its own", () => {
    expect(validateEvents(awsBedrockEvents)).toEqual([]);
  });

  it("is all provider aws-bedrock, official, from the lifecycle page, with good ids and text", () => {
    expect(awsBedrockEvents.length).toBeGreaterThan(15);
    const seen = new Set<string>();
    for (const e of awsBedrockEvents) {
      expect(e.provider).toBe("aws-bedrock");
      expect(e.kind).toBe("model-retirement");
      expect(e.confidence).toBe("official");
      expect(e.sources).toEqual([{ url: URL, title: expect.any(String), checkedOn: "2026-12-22" }]);
      expect(e.id).toBe(slug(e));
      expect(e.summary).toContain("Dates can differ by Region");
      expect(e.title + e.summary).not.toMatch(/[\u2013\u2014]/);
      expect(e.replacements).toBeUndefined();
      for (const m of e.models!) {
        expect(m, m).toMatch(/^[a-z0-9-]+\.[a-z0-9.:-]+$/);
        expect(seen.has(m), m).toBe(false);
        seen.add(m);
      }
    }
    expect(seen.size).toBeGreaterThan(65);
  });
});

describe("aws-bedrock events: known rows", () => {
  it("uses the earliest Region date for Claude 3 Sonnet and Claude 3 Haiku", () => {
    const sonnet = find("anthropic.claude-3-sonnet-20240229-v1:0")!;
    expect(sonnet.date).toBe("2026-11-13");
    expect(sonnet.summary).toContain("27 Nov 2026");
    const haiku = find("anthropic.claude-3-haiku-20240307-v1:0")!;
    expect(haiku.date).toBe("2026-09-10");
    expect(haiku.summary).toContain("Some Regions run until 27 Nov 2026");
  });

  it("has other known EOL dates", () => {
    const cases: [string, string][] = [
      ["anthropic.claude-3-5-sonnet-20240620-v1:0", "2026-11-13"],
      ["anthropic.claude-3-5-sonnet-20241022-v2:0", "2026-11-13"],
      ["anthropic.claude-3-7-sonnet-20250219-v1:0", "2026-11-13"],
      ["anthropic.claude-opus-4-1-20250805-v1:0", "2027-01-08"],
      ["anthropic.claude-sonnet-4-5-20250929-v1:0", "2027-04-08"],
      ["anthropic.claude-opus-4-5-20251101-v1:0", "2027-05-23"],
      ["anthropic.claude-sonnet-4-20250514-v1:0", "2026-10-14"],
      ["meta.llama3-70b-instruct-v1:0", "2027-03-30"],
      ["meta.llama3-1-405b-instruct-v1:0", "2026-07-07"],
      ["cohere.command-r-plus-v1:0", "2026-08-19"],
      ["amazon.nova-sonic-v1:0", "2026-09-14"],
      ["ai21.jamba-1-5-large-v1:0", "2026-11-26"],
      ["stability.sd3-5-large-v1:0", "2027-05-09"],
      ["writer.palmyra-x4-v1:0", "2027-03-09"],
    ];
    for (const [m, d] of cases) expect(find(m)?.date, m).toBe(d);
  });

  it("lists bedrock-runtime and bedrock-mantle IDs together", () => {
    const e = find("deepseek.v3.1")!;
    expect(e.models).toContain("deepseek.v3-v1:0");
    expect(e.date).toBe("2027-03-30");
    expect(find("moonshotai.kimi-k2-thinking")).toBe(find("moonshot.kimi-k2-thinking"));
  });

  it("says when GovCloud Regions run later", () => {
    expect(find("meta.llama3-8b-instruct-v1:0")!.summary).toContain("9 May 2027");
    expect(find("anthropic.claude-sonnet-4-5-20250929-v1:0")!.summary).toContain("27 Apr 2027");
  });
});
