import { afterAll, describe, expect, test } from "vitest";
import * as fs from "node:fs";
import * as path from "node:path";
import { backoffMs, baseUrlFrom, redact } from "../src/rescue/openai.js";
import { fineTuneBase, shutdownFor } from "../src/rescue/models.js";
import { canonicalJson, estimateTokens, parsePrompts, promptKey } from "../src/rescue/prompts.js";
import { cleanup, runCli, tmpDir, TODAY } from "./helpers.js";

afterAll(cleanup);

const KEY = "sk-test-SECRET-abcdefghijklmnopqrstuvwxyz0123456789";
const FT = "ft:gpt-4o-mini-2024-07-18:acme::abc123";

interface Call {
  url: string;
  method: string;
  headers: Record<string, string>;
  body: any;
}

type Handler = (call: Call, n: number) => Response | Promise<Response>;

function mockFetch(handler: Handler) {
  const calls: Call[] = [];
  let inFlight = 0;
  let maxInFlight = 0;
  const fakeFetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const headers = Object.fromEntries(Object.entries((init?.headers as Record<string, string>) ?? {}).map(([k, v]) => [k.toLowerCase(), v]));
    const call: Call = { url: String(input), method: init?.method ?? "GET", headers, body: init?.body ? JSON.parse(String(init.body)) : undefined };
    calls.push(call);
    inFlight++;
    maxInFlight = Math.max(maxInFlight, inFlight);
    try {
      await new Promise((r) => setTimeout(r, 2));
      return await handler(call, calls.length);
    } finally {
      inFlight--;
    }
  }) as typeof globalThis.fetch;
  return { fetch: fakeFetch, calls, maxInFlight: () => maxInFlight };
}

function json(status: number, body: unknown, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", ...headers } });
}

function completion(content: string, extra: Record<string, unknown> = {}): Response {
  return json(
    200,
    {
      id: "chatcmpl-1",
      object: "chat.completion",
      created: 1766400000,
      model: FT,
      system_fingerprint: "fp_1",
      choices: [{ index: 0, message: { role: "assistant", content }, finish_reason: "stop" }],
      usage: { prompt_tokens: 12, completion_tokens: 3, total_tokens: 15 },
      ...extra,
    },
    { "x-request-id": "req_123" },
  );
}

function promptsFile(dir: string, lines: unknown[]): string {
  const p = path.join(dir, "prompts.jsonl");
  fs.writeFileSync(p, lines.map((l) => JSON.stringify(l)).join("\n") + "\n");
  return p;
}

const P1 = { messages: [{ role: "user", content: "Classify: great product" }], params: { temperature: 0 } };
const P2 = { id: "two", messages: [{ role: "system", content: "Be brief." }, { role: "user", content: "Classify: broken on arrival" }] };
const P3 = { messages: [{ role: "user", content: "Classify: fine I guess" }], max_tokens: 5 };

function readSaved(dir: string): any[] {
  return fs
    .readFileSync(path.join(dir, "saved.jsonl"), "utf8")
    .trim()
    .split("\n")
    .map((l) => JSON.parse(l));
}

function noKey(r: { stdout: string; stderr: string }) {
  expect(r.stdout).not.toContain(KEY);
  expect(r.stderr).not.toContain(KEY);
  expect(r.stdout + r.stderr).not.toContain("SECRET");
}

describe("rescue --list", () => {
  test("lists fine-tuned models with base model and shutdown date", async () => {
    const m = mockFetch((call) => {
      expect(call.url).toBe("https://api.openai.com/v1/models");
      expect(call.headers.authorization).toBe(`Bearer ${KEY}`);
      expect(call.headers["openai-project"]).toBe("proj_1");
      return json(200, {
        object: "list",
        data: [
          { id: "gpt-4o", object: "model", created: 1, owned_by: "system" },
          { id: FT, object: "model", created: 1735689600, owned_by: "acme" },
          { id: "ft:gpt-3.5-turbo-0125:acme::zzz", object: "model", created: 1735689600, owned_by: "acme" },
        ],
      });
    });
    const dir = tmpDir();
    const r = await runCli(["rescue", "--list", "--today", TODAY], { cwd: dir, env: { OPENAI_API_KEY: KEY, OPENAI_PROJECT_ID: "proj_1" }, fetch: m.fetch });
    expect(r.code).toBe(0);
    expect(r.stdout).toContain("Fine-tuned models this key can see: 2");
    expect(r.stdout).toContain(FT);
    expect(r.stdout).toContain("Base gpt-4o-mini-2024-07-18. Shuts down 14 Jan 2027 (in 23 days), official.");
    expect(r.stdout).toContain("Source: https://developers.openai.com/api/docs/deprecations");
    expect(r.stdout).not.toMatch(/^\s+gpt-4o$/m);
    expect(m.calls).toHaveLength(1);
    noKey(r);
  });

  test("--json output", async () => {
    const m = mockFetch(() => json(200, { data: [{ id: FT, created: 1735689600, owned_by: "acme" }] }));
    const r = await runCli(["rescue", "--list", "--json", "--today", TODAY], { cwd: tmpDir(), env: { OPENAI_API_KEY: KEY }, fetch: m.fetch });
    const j = JSON.parse(r.stdout);
    expect(j.schemaVersion).toBe(1);
    expect(j.models[0]).toMatchObject({ id: FT, base: "gpt-4o-mini-2024-07-18", created: "2025-01-01", shutdown: { date: "2027-01-14", daysLeft: 23, confidence: "official" } });
  });

  test("401 is explained and the key is never printed, even if OpenAI echoes it", async () => {
    const m = mockFetch(() => json(401, { error: { message: `Incorrect API key provided: ${KEY}.`, type: "invalid_request_error", code: "invalid_api_key" } }));
    const r = await runCli(["rescue", "--list"], { cwd: tmpDir(), env: { OPENAI_API_KEY: KEY }, fetch: m.fetch });
    expect(r.code).toBe(2);
    expect(r.stderr).toContain("OpenAI rejected the key (401). Check OPENAI_API_KEY.");
    noKey(r);
  });

  test("missing key: no network, plain message", async () => {
    const m = mockFetch(() => json(200, {}));
    const r = await runCli(["rescue", "--list"], { cwd: tmpDir(), env: {}, fetch: m.fetch });
    expect(r.code).toBe(2);
    expect(r.stderr).toContain("Set OPENAI_API_KEY in your environment first");
    expect(m.calls).toHaveLength(0);
  });
});

describe("rescue --model: replay and save", () => {
  test("saves output, usage, latency, params and finish reason; asks before sending", async () => {
    const dir = tmpDir();
    promptsFile(dir, [P1, P2, P3]);
    const m = mockFetch((call) => completion(`label for ${call.body.messages.at(-1).content}`));
    const r = await runCli(["rescue", "--model", FT, "--prompts", "prompts.jsonl", "--out", "saved.jsonl", "--today", TODAY], {
      cwd: dir,
      env: { OPENAI_API_KEY: KEY },
      fetch: m.fetch,
      stdinIsTTY: true,
      answer: "y",
    });
    expect(r.code).toBe(0);
    expect(r.questions).toEqual(["Send 3 requests to OpenAI with the key in OPENAI_API_KEY? [y/N] "]);
    expect(r.stderr).toContain("Prompts:  3 prompts in prompts.jsonl, 0 already saved, 3 to send, 2 at a time.");
    expect(r.stderr).toMatch(/Estimate: about \d+ input tokens \(rough: 4 characters per token\)\./);
    // gpt-4o-mini-2024-07-18 fine-tunes are on the official price list.
    expect(r.stderr).toMatch(/Cost:     (under \$0\.01|about \$\d+\.\d\d) for input at \$0\.30 per 1M tokens\. Output is \$1\.20 per 1M tokens/);
    expect(r.stderr).not.toContain("about under");
    expect(r.stderr).toContain("Prices from https://developers.openai.com/api/docs/pricing (Standard tier), read 22 Dec 2026.");
    expect(r.stderr).toContain("Saved 3 answers to saved.jsonl.");
    // No nudge to train another model on the answers.
    expect(r.stderr).not.toMatch(/export|training/);
    const saved = readSaved(dir);
    expect(saved).toHaveLength(3);
    const two = saved.find((s) => s.id === "two");
    expect(two).toMatchObject({
      model: FT,
      line: 2,
      output: { role: "assistant", content: "label for Classify: broken on arrival" },
      finish_reason: "stop",
      usage: { prompt_tokens: 12, completion_tokens: 3, total_tokens: 15 },
      params: {},
      request_id: "req_123",
      response: { id: "chatcmpl-1", model: FT, created: 1766400000, system_fingerprint: "fp_1" },
    });
    expect(typeof two.latency_ms).toBe("number");
    expect(two.key).toMatch(/^[0-9a-f]{64}$/);
    const one = saved.find((s) => s.line === 1);
    expect(one.params).toEqual({ temperature: 0 });
    expect(saved.find((s) => s.line === 3).params).toEqual({ max_tokens: 5 });
    // request body
    const body = m.calls.find((c) => c.body.messages[0].content === "Classify: great product")!.body;
    expect(body).toEqual({ model: FT, messages: P1.messages, temperature: 0 });
    expect(m.calls.every((c) => c.url === "https://api.openai.com/v1/chat/completions" && c.method === "POST")).toBe(true);
    noKey(r);
    expect(fs.readFileSync(path.join(dir, "saved.jsonl"), "utf8")).not.toContain(KEY);
  });

  test("resumes: prompts already saved are skipped", async () => {
    const dir = tmpDir();
    promptsFile(dir, [P1, P2]);
    const m1 = mockFetch(() => completion("ok"));
    await runCli(["rescue", "--model", FT, "--prompts", "prompts.jsonl", "--out", "saved.jsonl", "--yes"], { cwd: dir, env: { OPENAI_API_KEY: KEY }, fetch: m1.fetch });
    expect(m1.calls).toHaveLength(2);

    const m2 = mockFetch(() => completion("ok"));
    const again = await runCli(["rescue", "--model", FT, "--prompts", "prompts.jsonl", "--out", "saved.jsonl", "--yes"], { cwd: dir, env: { OPENAI_API_KEY: KEY }, fetch: m2.fetch });
    expect(again.code).toBe(0);
    expect(m2.calls).toHaveLength(0);
    expect(again.stderr).toContain("Every prompt already has a saved answer in saved.jsonl. Nothing to send.");

    promptsFile(dir, [P1, P2, P3]);
    // Simulate a run that was cut off mid-line.
    fs.appendFileSync(path.join(dir, "saved.jsonl"), '{"key":"partial');
    const m3 = mockFetch(() => completion("ok"));
    const third = await runCli(["rescue", "--model", FT, "--prompts", "prompts.jsonl", "--out", "saved.jsonl", "--yes"], { cwd: dir, env: { OPENAI_API_KEY: KEY }, fetch: m3.fetch });
    expect(third.code).toBe(0);
    expect(m3.calls).toHaveLength(1);
    expect(m3.calls[0]!.body.messages).toEqual(P3.messages);
    expect(third.stderr).toContain("2 already saved, 1 to send");
    expect(third.stderr).toContain("1 line in saved.jsonl could not be read");
    const lines = fs.readFileSync(path.join(dir, "saved.jsonl"), "utf8").trim().split("\n");
    expect(lines).toHaveLength(4);
    expect(JSON.parse(lines[3]!).request.messages).toEqual(P3.messages);
  });

  test("a different model does not reuse saved answers", async () => {
    const dir = tmpDir();
    promptsFile(dir, [P1]);
    await runCli(["rescue", "--model", FT, "--prompts", "prompts.jsonl", "--out", "saved.jsonl", "--yes"], { cwd: dir, env: { OPENAI_API_KEY: KEY }, fetch: mockFetch(() => completion("a")).fetch });
    const m = mockFetch(() => completion("b"));
    await runCli(["rescue", "--model", "ft:gpt-4.1-2025-04-14:acme::x", "--prompts", "prompts.jsonl", "--out", "saved.jsonl", "--yes"], { cwd: dir, env: { OPENAI_API_KEY: KEY }, fetch: m.fetch });
    expect(m.calls).toHaveLength(1);
  });

  test("retries 429 and 5xx with backoff, honouring Retry-After", async () => {
    const dir = tmpDir();
    promptsFile(dir, [P1]);
    const sleeps: number[] = [];
    const m = mockFetch((_c, n) => {
      if (n === 1) return json(429, { error: { message: "Rate limit reached", code: "rate_limit_exceeded" } }, { "retry-after": "3" });
      if (n === 2) return json(503, { error: { message: "Overloaded" } });
      if (n === 3) return json(500, { error: { message: "Server error" } });
      return completion("finally");
    });
    const r = await runCli(["rescue", "--model", FT, "--prompts", "prompts.jsonl", "--out", "saved.jsonl", "--yes"], {
      cwd: dir,
      env: { OPENAI_API_KEY: KEY },
      fetch: m.fetch,
      sleep: async (ms) => void sleeps.push(ms),
    });
    expect(r.code).toBe(0);
    expect(m.calls).toHaveLength(4);
    expect(sleeps[0]).toBe(3000);
    expect(sleeps[1]).toBeGreaterThanOrEqual(1000);
    expect(sleeps[1]).toBeLessThanOrEqual(2000);
    expect(sleeps[2]).toBeGreaterThanOrEqual(2000);
    expect(sleeps[2]).toBeLessThanOrEqual(4000);
    expect(r.stderr).toContain("3 retries after rate limits or server errors.");
    expect(readSaved(dir)[0]).toMatchObject({ attempts: 4, output: { content: "finally" } });
  });

  test("gives up after --retries and says how to retry", async () => {
    const dir = tmpDir();
    promptsFile(dir, [P1, P2]);
    const m = mockFetch((call) => (call.body.messages.length === 2 ? json(500, { error: { message: "boom" } }) : completion("ok")));
    const r = await runCli(["rescue", "--model", FT, "--prompts", "prompts.jsonl", "--out", "saved.jsonl", "--yes", "--retries", "2"], {
      cwd: dir,
      env: { OPENAI_API_KEY: KEY },
      fetch: m.fetch,
    });
    expect(r.code).toBe(2);
    expect(m.calls).toHaveLength(4);
    expect(r.stderr).toContain("line 2: OpenAI answered 500. boom");
    expect(r.stderr).toContain("Saved 1 answer to saved.jsonl. 1 prompt failed: run the same command again to retry it.");
    expect(readSaved(dir)).toHaveLength(1);
  });

  test("insufficient_quota is not retried", async () => {
    const dir = tmpDir();
    promptsFile(dir, [P1]);
    const m = mockFetch(() => json(429, { error: { message: "You exceeded your current quota", type: "insufficient_quota", code: "insufficient_quota" } }));
    const r = await runCli(["rescue", "--model", FT, "--prompts", "prompts.jsonl", "--out", "saved.jsonl", "--yes"], { cwd: dir, env: { OPENAI_API_KEY: KEY }, fetch: m.fetch });
    expect(r.code).toBe(2);
    expect(m.calls).toHaveLength(1);
    expect(r.stderr).toContain("out of quota");
  });

  test("404 is honest: model_not_found alone does not confirm retirement", async () => {
    const dir = tmpDir();
    promptsFile(dir, [P1, P2, P3]);
    const m = mockFetch(() =>
      json(404, { error: { message: `The model '${FT}' does not exist or you do not have access to it.`, type: "invalid_request_error", code: "model_not_found" } }),
    );
    const r = await runCli(["rescue", "--model", FT, "--prompts", "prompts.jsonl", "--out", "saved.jsonl", "--yes", "--concurrency", "1"], {
      cwd: dir,
      env: { OPENAI_API_KEY: KEY },
      fetch: m.fetch,
    });
    expect(r.code).toBe(2);
    expect(m.calls).toHaveLength(1);
    expect(r.stderr).toContain(`OpenAI answered 404 model_not_found for ${FT}.`);
    expect(r.stderr).toContain("First check the model ID");
    expect(r.stderr).toContain("A model_not_found error alone does not confirm the model was retired.");
    expect(r.stderr).toContain("https://developers.openai.com/api/docs/deprecations");
    noKey(r);
  });

  test("never runs more requests at once than --concurrency", async () => {
    const dir = tmpDir();
    const many = Array.from({ length: 9 }, (_, i) => ({ messages: [{ role: "user", content: `q${i}` }] }));
    promptsFile(dir, many);
    const m = mockFetch(async () => {
      await new Promise((r) => setTimeout(r, 5));
      return completion("ok");
    });
    const r = await runCli(["rescue", "--model", FT, "--prompts", "prompts.jsonl", "--out", "saved.jsonl", "--yes", "--concurrency", "3"], {
      cwd: dir,
      env: { OPENAI_API_KEY: KEY },
      fetch: m.fetch,
    });
    expect(r.code).toBe(0);
    expect(m.calls).toHaveLength(9);
    expect(m.maxInFlight()).toBeLessThanOrEqual(3);
    expect(m.maxInFlight()).toBeGreaterThan(1);
  });

  test("default concurrency is 2", async () => {
    const dir = tmpDir();
    promptsFile(dir, Array.from({ length: 6 }, (_, i) => ({ messages: [{ role: "user", content: `q${i}` }] })));
    const m = mockFetch(async () => {
      await new Promise((r) => setTimeout(r, 5));
      return completion("ok");
    });
    await runCli(["rescue", "--model", FT, "--prompts", "prompts.jsonl", "--out", "saved.jsonl", "--yes"], { cwd: dir, env: { OPENAI_API_KEY: KEY }, fetch: m.fetch });
    expect(m.maxInFlight()).toBe(2);
  });

  test("without --yes and without a terminal, nothing is sent", async () => {
    const dir = tmpDir();
    promptsFile(dir, [P1]);
    const m = mockFetch(() => completion("ok"));
    const r = await runCli(["rescue", "--model", FT, "--prompts", "prompts.jsonl", "--out", "saved.jsonl"], { cwd: dir, env: { OPENAI_API_KEY: KEY }, fetch: m.fetch });
    expect(r.code).toBe(2);
    expect(r.stderr).toContain("Add --yes");
    expect(m.calls).toHaveLength(0);
  });

  test("answering no sends nothing", async () => {
    const dir = tmpDir();
    promptsFile(dir, [P1]);
    const m = mockFetch(() => completion("ok"));
    const r = await runCli(["rescue", "--model", FT, "--prompts", "prompts.jsonl", "--out", "saved.jsonl"], {
      cwd: dir,
      env: { OPENAI_API_KEY: KEY },
      fetch: m.fetch,
      stdinIsTTY: true,
      answer: "n",
    });
    expect(r.code).toBe(0);
    expect(r.stderr).toContain("Stopped. Nothing was sent.");
    expect(m.calls).toHaveLength(0);
    expect(fs.existsSync(path.join(dir, "saved.jsonl"))).toBe(false);
  });

  test("models without an official price show tokens only", async () => {
    const dir = tmpDir();
    promptsFile(dir, [P1]);
    const r = await runCli(["rescue", "--model", "ft:gpt-3.5-turbo-0125:acme::x", "--prompts", "prompts.jsonl", "--out", "saved.jsonl"], {
      cwd: dir,
      env: { OPENAI_API_KEY: KEY },
      fetch: mockFetch(() => completion("ok")).fetch,
    });
    expect(r.stderr).toContain("Estimate: about");
    expect(r.stderr).not.toContain("$");
  });

  test("bad prompt lines stop the run before anything is sent", async () => {
    const dir = tmpDir();
    fs.writeFileSync(path.join(dir, "prompts.jsonl"), '{"messages":[{"role":"user","content":"ok"}]}\nnot json\n{"messages":[]}\n{"messages":[{"content":"x"}]}\n{"messages":[{"role":"user","content":"x"}],"stream":true}\n');
    const m = mockFetch(() => completion("ok"));
    const r = await runCli(["rescue", "--model", FT, "--prompts", "prompts.jsonl", "--out", "saved.jsonl", "--yes"], { cwd: dir, env: { OPENAI_API_KEY: KEY }, fetch: m.fetch });
    expect(r.code).toBe(2);
    expect(r.stderr).toContain("line 2: not valid JSON");
    expect(r.stderr).toContain('line 3: "messages" must be a non-empty list');
    expect(r.stderr).toContain('line 4: message 1 needs a "role"');
    expect(r.stderr).toContain('line 5: "stream" is not supported');
    expect(m.calls).toHaveLength(0);
  });

  test.each([
    [["rescue"], /Tell rescue what to do/],
    [["rescue", "--model", FT], /--prompts/],
    [["rescue", "--model", FT, "--prompts", "p.jsonl"], /--out/],
    [["rescue", "--list", "--model", FT], /one of --list, --model or --export-chat/],
    [["rescue", "--export-training", "s.jsonl", "--to", "t.jsonl"], /Unknown option --export-training/],
    [["rescue", "--model", FT, "--prompts", "p.jsonl", "--out", "p.jsonl"], /different file/],
    [["rescue", "--model", FT, "--prompts", "p.jsonl", "--out", "s.jsonl", "--concurrency", "0"], /between 1 and 16/],
  ])("usage error %j", async (argv, msg) => {
    const r = await runCli(argv, { cwd: tmpDir(), env: { OPENAI_API_KEY: KEY } });
    expect(r.code).toBe(2);
    expect(r.stderr).toMatch(msg);
  });

  test("OPENAI_BASE_URL must be https", async () => {
    const dir = tmpDir();
    promptsFile(dir, [P1]);
    const r = await runCli(["rescue", "--list"], { cwd: dir, env: { OPENAI_API_KEY: KEY, OPENAI_BASE_URL: "http://example.test/v1" } });
    expect(r.code).toBe(2);
    expect(r.stderr).toContain("must use https");
  });
});

describe("rescue --export-chat", () => {
  test("writes each prompt with its saved answer in chat format, with the Services Agreement warning", async () => {
    const dir = tmpDir();
    promptsFile(dir, [P1, P2, P3]);
    const m = mockFetch((call) => {
      const last = call.body.messages.at(-1).content as string;
      if (last.includes("fine I guess")) return completion("neu", { choices: [{ index: 0, message: { role: "assistant", content: "neu" }, finish_reason: "length" }] });
      return completion(last.includes("great") ? "positive" : "negative");
    });
    await runCli(["rescue", "--model", FT, "--prompts", "prompts.jsonl", "--out", "saved.jsonl", "--yes"], { cwd: dir, env: { OPENAI_API_KEY: KEY }, fetch: m.fetch });
    const r = await runCli(["rescue", "--export-chat", "saved.jsonl", "--to", "train.jsonl"], { cwd: dir });
    expect(r.code).toBe(0);
    expect(r.stdout).toContain("Wrote 2 examples to train.jsonl. Skipped 1 cut off at the token limit.");
    expect(r.stdout).toContain("to test a replacement model against");
    expect(r.stdout).toContain("read section 3.3 of OpenAI's Services Agreement (https://openai.com/policies/services-agreement/)");
    expect(r.stdout).not.toMatch(/ready for fine-tuning/);
    if (process.platform !== "win32") expect(fs.statSync(path.join(dir, "train.jsonl")).mode & 0o777).toBe(0o600);
    const lines = fs.readFileSync(path.join(dir, "train.jsonl"), "utf8").trim().split("\n").map((l) => JSON.parse(l));
    const sorted = lines.sort((a, b) => a.messages.length - b.messages.length);
    expect(sorted[0]).toEqual({ messages: [...P1.messages, { role: "assistant", content: "positive" }] });
    expect(sorted[1]).toEqual({ messages: [...P2.messages, { role: "assistant", content: "negative" }] });
    // Refuses to overwrite without --force.
    const again = await runCli(["rescue", "--export-chat", "saved.jsonl", "--to", "train.jsonl"], { cwd: dir });
    expect(again.code).toBe(2);
    expect(again.stderr).toContain("--force");
    expect((await runCli(["rescue", "--export-chat", "saved.jsonl", "--to", "train.jsonl", "--force"], { cwd: dir })).code).toBe(0);
  });

  test("keeps tool calls and tools", async () => {
    const dir = tmpDir();
    const tools = [{ type: "function", function: { name: "lookup", parameters: { type: "object", properties: {} } } }];
    const rec = {
      key: "k1",
      model: FT,
      request: { messages: [{ role: "user", content: "find it" }], params: { tools } },
      output: { role: "assistant", content: null, tool_calls: [{ id: "c1", type: "function", function: { name: "lookup", arguments: "{}" } }] },
      finish_reason: "tool_calls",
    };
    fs.writeFileSync(path.join(dir, "saved.jsonl"), JSON.stringify(rec) + "\n");
    await runCli(["rescue", "--export-chat", "saved.jsonl", "--to", "out/train.jsonl"], { cwd: dir });
    const line = JSON.parse(fs.readFileSync(path.join(dir, "out/train.jsonl"), "utf8"));
    expect(line.tools).toEqual(tools);
    expect(line.messages[1]).toEqual({ role: "assistant", content: null, tool_calls: rec.output.tool_calls });
  });
});

describe("rescue helpers", () => {
  test("fineTuneBase", () => {
    expect(fineTuneBase(FT)).toBe("gpt-4o-mini-2024-07-18");
    expect(fineTuneBase("ft:gpt-4.1-2025-04-14:org:suffix:id")).toBe("gpt-4.1-2025-04-14");
    expect(fineTuneBase("gpt-4o")).toBeUndefined();
  });

  test("shutdownFor uses the dataset", () => {
    expect(shutdownFor(FT, TODAY)).toMatchObject({ date: "2027-01-14", daysLeft: 23 });
    expect(shutdownFor("ft:made-up-model:acme::1", TODAY)).toBeUndefined();
  });

  test("promptKey ignores object key order", () => {
    const a = promptKey(FT, [{ role: "user", content: "x" }], { temperature: 0, seed: 1 });
    const b = promptKey(FT, [{ content: "x", role: "user" }], { seed: 1, temperature: 0 });
    expect(a).toBe(b);
    expect(canonicalJson({ b: 1, a: [1, { d: 2, c: 3 }] })).toBe('{"a":[1,{"c":3,"d":2}],"b":1}');
  });

  test("parsePrompts merges top-level params and skips duplicates", () => {
    const text = [JSON.stringify(P3), JSON.stringify(P3), JSON.stringify({ messages: P1.messages, model: "gpt-4o", params: { temperature: 0 } })].join("\n");
    const r = parsePrompts(text, FT);
    expect(r.problems).toEqual([]);
    expect(r.duplicates).toBe(1);
    expect(r.prompts.map((p) => p.params)).toEqual([{ max_tokens: 5 }, { temperature: 0 }]);
  });

  test("estimateTokens is rough but grows with text", () => {
    const small = estimateTokens([{ role: "user", content: "hi" }], {});
    const big = estimateTokens([{ role: "user", content: "x".repeat(4000) }], {});
    expect(big - small).toBeGreaterThanOrEqual(999);
  });

  test("redact removes the key and key-shaped strings", () => {
    expect(redact(`bad key ${KEY} here`, KEY)).toBe("bad key [redacted] here");
    expect(redact("Incorrect API key provided: sk-proj-abcdefghijkl****wxyz")).not.toContain("abcdefghijkl");
  });

  test("backoff grows and is capped", () => {
    const r = () => 1;
    expect(backoffMs(0, undefined, r)).toBe(1000);
    expect(backoffMs(3, undefined, r)).toBe(8000);
    expect(backoffMs(20, undefined, r)).toBe(60000);
    expect(backoffMs(0, 500_000, r)).toBe(120000);
  });

  test("baseUrlFrom", () => {
    expect(baseUrlFrom({})).toBe("https://api.openai.com/v1");
    expect(baseUrlFrom({ OPENAI_BASE_URL: "https://eu.api.openai.com/v1/" })).toBe("https://eu.api.openai.com/v1");
    expect(baseUrlFrom({ OPENAI_BASE_URL: "http://localhost:8080/v1" })).toBe("http://localhost:8080/v1");
    expect(() => baseUrlFrom({ OPENAI_BASE_URL: "http://example.test" })).toThrow(/https/);
  });
});

describe("rescue: output file safety and honest messages", () => {
  test("refuses to add answers to a file that holds other data, unless --force", async () => {
    const dir = tmpDir();
    promptsFile(dir, [P1]);
    fs.writeFileSync(path.join(dir, ".env"), "OPENAI_API_KEY=\nOTHER=1\n");
    const m = mockFetch(() => completion("ok"));
    const r = await runCli(["rescue", "--model", FT, "--prompts", "prompts.jsonl", "--out", ".env", "--yes"], { cwd: dir, env: { OPENAI_API_KEY: KEY }, fetch: m.fetch });
    expect(r.code).toBe(2);
    expect(r.stderr).toContain(".env already has lines that are not saved answers from breakdate rescue. Nothing was sent.");
    expect(m.calls).toHaveLength(0);
    expect(fs.readFileSync(path.join(dir, ".env"), "utf8")).toBe("OPENAI_API_KEY=\nOTHER=1\n");
    const forced = await runCli(["rescue", "--model", FT, "--prompts", "prompts.jsonl", "--out", ".env", "--yes", "--force"], {
      cwd: dir,
      env: { OPENAI_API_KEY: KEY },
      fetch: m.fetch,
    });
    expect(forced.code).toBe(0);
    expect(m.calls).toHaveLength(1);
  });

  test.skipIf(process.platform === "win32")("a new --out file is readable by its owner only", async () => {
    const dir = tmpDir();
    promptsFile(dir, [P1]);
    await runCli(["rescue", "--model", FT, "--prompts", "prompts.jsonl", "--out", "saved.jsonl", "--yes"], {
      cwd: dir,
      env: { OPENAI_API_KEY: KEY },
      fetch: mockFetch(() => completion("ok")).fetch,
    });
    expect(fs.statSync(path.join(dir, "saved.jsonl")).mode & 0o777).toBe(0o600);
  });

  test('"__proto__" in params is refused, so the cost line and the request always agree', async () => {
    const dir = tmpDir();
    fs.writeFileSync(
      path.join(dir, "prompts.jsonl"),
      '{"messages":[{"role":"user","content":"hi"}],"params":{"__proto__":{"max_tokens":1}}}\n',
    );
    const m = mockFetch(() => completion("ok"));
    const r = await runCli(["rescue", "--model", FT, "--prompts", "prompts.jsonl", "--out", "saved.jsonl", "--yes"], { cwd: dir, env: { OPENAI_API_KEY: KEY }, fetch: m.fetch });
    expect(r.code).toBe(2);
    expect(r.stderr).toContain('line 1: "params" cannot have "__proto__"');
    expect(m.calls).toHaveLength(0);
    const parsed = parsePrompts('{"messages":[{"role":"user","content":"hi"}],"params":{"temperature":0}}', FT);
    expect(Object.getPrototypeOf(parsed.prompts[0]!.params)).toBeNull();
  });

  test("a prompt OpenAI rejects (400) asks for a fix, not a plain retry", async () => {
    const dir = tmpDir();
    promptsFile(dir, [P1, P2]);
    const m = mockFetch((call) =>
      call.body.messages.length === 2 ? json(400, { error: { message: "Invalid value for 'temperature'.", type: "invalid_request_error" } }) : completion("ok"),
    );
    const r = await runCli(["rescue", "--model", FT, "--prompts", "prompts.jsonl", "--out", "saved.jsonl", "--yes", "--json"], {
      cwd: dir,
      env: { OPENAI_API_KEY: KEY },
      fetch: m.fetch,
    });
    expect(r.code).toBe(2);
    expect(m.calls).toHaveLength(2);
    expect(r.stderr).toContain("1 prompt failed: OpenAI rejected it. Fix that prompt, then run the same command again.");
    expect(JSON.parse(r.stdout).failed[0]).toMatchObject({ line: 2, status: 400 });
  });

  test("tiny costs read 'under $0.01', never 'about under $0.01'", async () => {
    const { aboutMoney, atMostMoney } = await import("../src/commands/rescue.js");
    expect(aboutMoney(0.001)).toBe("under $0.01");
    expect(aboutMoney(1.2)).toBe("about $1.20");
    expect(atMostMoney(0.004)).toBe("under $0.01");
    expect(atMostMoney(3)).toBe("at most $3.00");
  });
});
