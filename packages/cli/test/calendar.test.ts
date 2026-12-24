import { afterAll, describe, expect, test } from "vitest";
import { events } from "@breakdate/data";
import { daysBetween } from "@breakdate/core";
import { cleanup, runCli, tmpDir, TODAY } from "./helpers.js";

afterAll(cleanup);

describe("calendar", () => {
  test("default: next 90 days, each line with date, days left, provider, title, confidence and source", async () => {
    const r = await runCli(["calendar", "--today", TODAY], { cwd: tmpDir() });
    expect(r.code).toBe(0);
    const expected = events.filter((e) => {
      const d = daysBetween(TODAY, e.date);
      return d >= 0 && d <= 90;
    });
    expect(r.stdout).toContain(`${expected.length} events in the next 90 days, from 22 Dec 2026.`);
    const line = r.stdout.split("\n").find((l) => l.includes("OpenAI shuts down gpt-4o ") || /OpenAI shuts down gpt-4o\s{2,}/.test(l));
    expect(line).toBeDefined();
    expect(line).toMatch(/^14 Jan 2027\s+23 days\s+OpenAI\s+OpenAI shuts down gpt-4o\s+official\s+https:\/\/developers\.openai\.com\/api\/docs\/deprecations$/);
    // Every event line ends with a source URL.
    const body = r.stdout.trim().split("\n").slice(2);
    expect(body).toHaveLength(expected.length);
    expect(body.every((l) => /https?:\/\/\S+$/.test(l))).toBe(true);
    expect(r.stdout).not.toMatch(/[\u2013\u2014]/);
  });

  test("tracker events say reported, check vendor", async () => {
    const tracker = events.find((e) => e.confidence === "tracker" && e.date >= TODAY);
    if (!tracker) return;
    const within = daysBetween(TODAY, tracker.date);
    const r = await runCli(["calendar", "--today", TODAY, "--within", String(within), "--provider", tracker.provider], { cwd: tmpDir() });
    const line = r.stdout.split("\n").find((l) => l.includes(tracker.title));
    expect(line).toContain("reported, check vendor");
  });

  test("--provider and --kind filter; commas work", async () => {
    const r = await runCli(["calendar", "--today", TODAY, "--within", "365d", "--provider", "openai,anthropic", "--kind", "model", "--json"], { cwd: tmpDir() });
    const j = JSON.parse(r.stdout);
    expect(j.schemaVersion).toBe(1);
    expect(j.withinDays).toBe(365);
    expect(j.filters).toEqual({ providers: ["openai", "anthropic"], kinds: ["model-retirement"] });
    expect(j.events.length).toBeGreaterThan(0);
    expect(j.events.every((e: { provider: string; kind: string }) => ["openai", "anthropic"].includes(e.provider) && e.kind === "model-retirement")).toBe(true);
    const e = j.events[0];
    expect(Object.keys(e)).toEqual(["id", "date", "daysLeft", "provider", "providerName", "kind", "title", "confidence", "confidenceLabel", "models", "replacements", "source", "summary"]);
    expect(j.events.map((x: { date: string }) => x.date)).toEqual([...j.events.map((x: { date: string }) => x.date)].sort());
  });

  test("unknown provider and kind are usage errors", async () => {
    const a = await runCli(["calendar", "--provider", "opneai"], { cwd: tmpDir() });
    expect(a.code).toBe(2);
    expect(a.stderr).toContain('Unknown provider "opneai". Did you mean openai?');
    const b = await runCli(["calendar", "--kind", "shutdown"], { cwd: tmpDir() });
    expect(b.code).toBe(2);
    expect(b.stderr).toContain("Unknown kind");
  });

  test("an empty window says so", async () => {
    const r = await runCli(["calendar", "--today", "2099-01-01"], { cwd: tmpDir() });
    expect(r.code).toBe(0);
    expect(r.stdout).toContain("No events in the next 90 days");
  });
});
