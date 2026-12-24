// breakdate rescue: save a fine-tuned model's answers before it shuts down, as a baseline to test a replacement against.
import * as fs from "node:fs";
import * as path from "node:path";
import { DATA_AS_OF } from "@breakdate/data";
import { flag, parseArgs, positionalsAtMost, str, type OptSpec, type Parsed } from "../args.js";
import { OPENAI_DEPRECATIONS_URL, UsageError } from "../config.js";
import type { Ctx } from "../context.js";
import { ApiError, apiRequest, baseUrlFrom, redact, type ClientOptions } from "../rescue/openai.js";
import {
  FINE_TUNE_PRICES_READ_ON,
  FINE_TUNE_PRICES_URL,
  fineTuneBase,
  fineTunePrice,
  shutdownFor,
  type Shutdown,
} from "../rescue/models.js";
import { estimateTokens, parsePrompts, parseSaved, type PromptLine, type SavedRecord } from "../rescue/prompts.js";
import { confidenceLabel, formatDate, plural, relativeDays } from "../util.js";
import { VERSION } from "../version.js";
import { colorsFor, TODAY_OPT, todayFrom } from "./shared.js";

export const RESCUE_OPTS: OptSpec[] = [
  { name: "list", type: "boolean" },
  { name: "model", type: "string", example: "like --model ft:gpt-4o-mini-2024-07-18:acme::abc123" },
  { name: "prompts", type: "string", example: "like --prompts prompts.jsonl" },
  { name: "out", type: "string", example: "like --out saved.jsonl" },
  { name: "concurrency", type: "string", example: "like --concurrency 2" },
  { name: "retries", type: "string", example: "like --retries 5" },
  { name: "timeout", type: "string", example: "like --timeout 120 (seconds)" },
  { name: "yes", type: "boolean", short: "y" },
  { name: "json", type: "boolean" },
  { name: "export-chat", type: "string", example: "like --export-chat saved.jsonl" },
  { name: "to", type: "string", example: "like --to baseline.jsonl" },
  { name: "force", type: "boolean" },
  TODAY_OPT,
];

export const RESCUE_SCHEMA_VERSION = 1;

/** OpenAI's Services Agreement, section 3.3(e): limits on using output to build competing models. Read 22 Dec 2026. */
export const OPENAI_SERVICES_AGREEMENT_URL = "https://openai.com/policies/services-agreement/";
export const TRAINING_WARNING =
  `Before you train any model on these answers, read section 3.3 of OpenAI's Services Agreement (${OPENAI_SERVICES_AGREEMENT_URL}): ` +
  "it limits using output to build models that compete with OpenAI. The safe path is to train on your original data and use the saved answers to test.";

function intOpt(p: Parsed, name: string, def: number, min: number, max: number): number {
  const raw = str(p, name);
  if (raw === undefined) return def;
  if (!/^\d+$/.test(raw.trim())) throw new UsageError(`--${name} needs a whole number. Got "${raw}".`);
  const n = Number(raw);
  if (n < min || n > max) throw new UsageError(`--${name} must be between ${min} and ${max}. Got ${n}.`);
  return n;
}

function apiKey(ctx: Ctx): string {
  const key = ctx.env.OPENAI_API_KEY?.trim();
  if (!key) {
    throw new UsageError("Set OPENAI_API_KEY in your environment first. Breakdate reads the key from there and never prints it.");
  }
  return key;
}

function clientFor(ctx: Ctx, p: Parsed, key: string, onRetry?: ClientOptions["onRetry"]): ClientOptions {
  let baseUrl: string;
  try {
    baseUrl = baseUrlFrom(ctx.env);
  } catch (e) {
    throw new UsageError((e as Error).message);
  }
  const org = ctx.env.OPENAI_ORG_ID?.trim() || ctx.env.OPENAI_ORGANIZATION?.trim();
  const project = ctx.env.OPENAI_PROJECT_ID?.trim();
  return {
    apiKey: key,
    baseUrl,
    ...(org ? { organization: org } : {}),
    ...(project ? { project } : {}),
    fetch: ctx.fetch,
    sleep: (ms) => ctx.sleep(ms),
    maxRetries: intOpt(p, "retries", 5, 0, 20),
    timeoutMs: intOpt(p, "timeout", 120, 1, 3600) * 1000,
    ...(onRetry ? { onRetry } : {}),
  };
}

function shutdownText(s: Shutdown | undefined): string {
  if (!s) return `No shutdown date in Breakdate data (as of ${formatDate(DATA_AS_OF)}). Check ${OPENAI_DEPRECATIONS_URL}`;
  const when = s.daysLeft < 0 ? `Shut down on ${formatDate(s.date)} (${relativeDays(s.daysLeft)})` : `Shuts down ${formatDate(s.date)} (${relativeDays(s.daysLeft)})`;
  return `${when}, ${confidenceLabel(s.event.confidence)}.`;
}

export async function rescueCommand(ctx: Ctx, argv: string[]): Promise<number> {
  const p = parseArgs(argv, RESCUE_OPTS, "rescue");
  positionalsAtMost(p, 0, "rescue");
  const modes = [flag(p, "list"), str(p, "model") !== undefined, str(p, "export-chat") !== undefined].filter(Boolean).length;
  if (modes === 0) {
    throw new UsageError(
      "Tell rescue what to do: --list, --model <id> --prompts <file> --out <file>, or --export-chat <saved> --to <file>. Run breakdate rescue --help.",
    );
  }
  if (modes > 1) throw new UsageError("Use one of --list, --model or --export-chat at a time.");
  if (flag(p, "list")) return listModels(ctx, p);
  if (str(p, "export-chat") !== undefined) return exportChat(ctx, p);
  return replay(ctx, p);
}

interface ModelsList {
  data?: { id?: unknown; created?: unknown; owned_by?: unknown }[];
}

async function listModels(ctx: Ctx, p: Parsed): Promise<number> {
  const today = todayFrom(p, ctx);
  const key = apiKey(ctx);
  const client = clientFor(ctx, p, key);
  const c = colorsFor(p, ctx);
  let res;
  try {
    res = await apiRequest<ModelsList>(client, "GET", "/models");
  } catch (e) {
    ctx.stderr.write(`breakdate: ${redact((e as Error).message, key)}\n`);
    return 2;
  }
  const models = (Array.isArray(res.json.data) ? res.json.data : [])
    .filter((m) => typeof m.id === "string" && m.id.startsWith("ft:"))
    .map((m) => {
      const id = m.id as string;
      const s = shutdownFor(id, today);
      return {
        id,
        base: fineTuneBase(id) ?? null,
        created: typeof m.created === "number" ? new Date(m.created * 1000).toISOString().slice(0, 10) : null,
        ownedBy: typeof m.owned_by === "string" ? m.owned_by : null,
        shutdown: s
          ? {
              date: s.date,
              daysLeft: s.daysLeft,
              eventId: s.event.id,
              confidence: s.event.confidence,
              sourceUrl: s.event.sources[0]?.url ?? null,
            }
          : null,
        s,
      };
    })
    .sort((a, b) => {
      const da = a.shutdown?.date ?? "9999-99-99";
      const db = b.shutdown?.date ?? "9999-99-99";
      return da !== db ? (da < db ? -1 : 1) : a.id < b.id ? -1 : 1;
    });
  if (flag(p, "json")) {
    ctx.stdout.write(
      JSON.stringify(
        {
          schemaVersion: RESCUE_SCHEMA_VERSION,
          tool: { name: "breakdate", version: VERSION, dataAsOf: DATA_AS_OF },
          today,
          models: models.map(({ s: _s, ...m }) => m),
        },
        null,
        2,
      ) + "\n",
    );
    return 0;
  }
  if (models.length === 0) {
    ctx.stdout.write(
      "This key sees no fine-tuned models. Fine-tunes belong to one organization and project: set OPENAI_ORG_ID and OPENAI_PROJECT_ID, or use a key from the project that owns them.\n",
    );
    return 0;
  }
  const out = [c.bold(`Fine-tuned models this key can see: ${models.length}`), ""];
  for (const m of models) {
    out.push(`  ${c.cyan(m.id)}`);
    const soon = m.s && m.s.daysLeft <= 30;
    const line = `Base ${m.base ?? "unknown"}. ${shutdownText(m.s)}`;
    out.push(`    ${soon ? c.red(line) : line}`);
    if (m.s?.event.sources[0]) out.push(`    ${c.dim(`Source: ${m.s.event.sources[0].url}`)}`);
  }
  out.push("", `Save answers before the date: npx breakdate rescue --model <id> --prompts prompts.jsonl --out saved.jsonl`);
  ctx.stdout.write(out.join("\n") + "\n");
  return 0;
}

function money(n: number): string {
  if (n > 0 && n < 0.01) return "under $0.01";
  return `$${n.toFixed(2)}`;
}

/** "about $1.20", or "under $0.01" with no "about". */
export function aboutMoney(n: number): string {
  const m = money(n);
  return m.startsWith("under") ? m : `about ${m}`;
}

/** "at most $1.20", or "under $0.01". */
export function atMostMoney(n: number): string {
  const m = money(n);
  return m.startsWith("under") ? m : `at most ${m}`;
}

/** A failure OpenAI will give again for the same prompt: a 4xx other than 408, 409 and 429. */
export function isRejected(status: number): boolean {
  return status >= 400 && status < 500 && status !== 408 && status !== 409 && status !== 429;
}

interface ChatResponse {
  id?: string;
  model?: string;
  created?: number;
  system_fingerprint?: string;
  choices?: { index?: number; message?: Record<string, unknown>; finish_reason?: string | null }[];
  usage?: Record<string, unknown>;
}

async function replay(ctx: Ctx, p: Parsed): Promise<number> {
  const today = todayFrom(p, ctx);
  const model = str(p, "model")!.trim();
  if (!model || /\s/.test(model)) throw new UsageError(`--model needs a model ID with no spaces. Got "${model}".`);
  const promptsPath = str(p, "prompts");
  const outPath = str(p, "out");
  if (!promptsPath) throw new UsageError("--model also needs --prompts <file>, a JSON Lines file with one chat request per line.");
  if (!outPath) throw new UsageError("--model also needs --out <file>, where the answers are saved.");
  const promptsAbs = path.resolve(ctx.cwd, promptsPath);
  const outAbs = path.resolve(ctx.cwd, outPath);
  if (promptsAbs === outAbs) throw new UsageError("--out must be a different file from --prompts.");
  const concurrency = intOpt(p, "concurrency", 2, 1, 16);
  const quiet = flag(p, "quiet");
  const json = flag(p, "json");
  const c = colorsFor(p, ctx, "stderr");

  let promptsText: string;
  try {
    promptsText = fs.readFileSync(promptsAbs, "utf8");
  } catch {
    throw new UsageError(`Cannot read the prompts file: ${promptsPath}`);
  }
  const parsed = parsePrompts(promptsText, model);
  if (parsed.problems.length) {
    const shown = parsed.problems.slice(0, 5).map((x) => `  ${promptsPath} ${x}`).join("\n");
    const more = parsed.problems.length > 5 ? `\n  and ${parsed.problems.length - 5} more` : "";
    throw new UsageError(`The prompts file has problems. Nothing was sent.\n${shown}${more}`);
  }
  if (parsed.prompts.length === 0) throw new UsageError(`The prompts file is empty: ${promptsPath}`);

  // Resume: skip prompts already saved with an answer.
  let savedText = "";
  if (fs.existsSync(outAbs)) {
    try {
      savedText = fs.readFileSync(outAbs, "utf8");
    } catch {
      throw new UsageError(`Cannot read the output file: ${outPath}`);
    }
  }
  const saved = parseSaved(savedText);
  if (saved.records.length === 0 && saved.bad > 0 && !flag(p, "force")) {
    throw new UsageError(
      `${outPath} already has lines that are not saved answers from breakdate rescue. Nothing was sent. ` +
        `Pick a new --out file, or add --force to add answers to this file anyway.`,
    );
  }
  const done = new Set(saved.records.filter((r) => r.output !== null).map((r) => r.key));
  const todo = parsed.prompts.filter((x) => !done.has(x.key));
  const already = parsed.prompts.length - todo.length;
  const shutdown = shutdownFor(model, today);

  const info: string[] = [];
  info.push(`Model:    ${model}`);
  info.push(`Date:     ${shutdownText(shutdown)}`);
  info.push(
    `Prompts:  ${plural(parsed.prompts.length, "prompt")} in ${promptsPath}` +
      (parsed.duplicates ? ` (${plural(parsed.duplicates, "duplicate")} skipped)` : "") +
      `, ${already.toLocaleString("en-US")} already saved, ${todo.length.toLocaleString("en-US")} to send, ${concurrency} at a time.`,
  );
  if (saved.bad) info.push(`Note:     ${plural(saved.bad, "line")} in ${outPath} could not be read and will be ignored.`);
  if (todo.length === 0) {
    if (!quiet) ctx.stderr.write(info.join("\n") + `\nEvery prompt already has a saved answer in ${outPath}. Nothing to send.\n`);
    if (json) writeReplayJson(ctx, { model, out: outPath, total: parsed.prompts.length, already, sent: 0, saved: 0, failed: [] });
    return 0;
  }
  const key = apiKey(ctx);
  const tokens = todo.reduce((n, x) => n + estimateTokens(x.messages, x.params), 0);
  info.push(`Estimate: about ${tokens.toLocaleString("en-US")} input tokens (rough: 4 characters per token).`);
  const price = fineTunePrice(model);
  if (price) {
    const inputCost = (tokens / 1_000_000) * price.input;
    const own = (o: Record<string, unknown>, k: string) => (Object.hasOwn(o, k) ? o[k] : undefined);
    const caps = todo.map(
      (x) => Number(own(x.params, "max_completion_tokens") ?? own(x.params, "max_tokens") ?? NaN) * Number(own(x.params, "n") ?? 1),
    );
    const capped = caps.every((n) => Number.isFinite(n) && n > 0);
    let costLine =
      `Cost:     ${aboutMoney(inputCost)} for input at $${price.input.toFixed(2)} per 1M tokens. ` +
      `Output is $${price.output.toFixed(2)} per 1M tokens`;
    if (capped) {
      const maxOut = caps.reduce((a, b) => a + b, 0);
      costLine += `, ${atMostMoney((maxOut / 1_000_000) * price.output)} with your max_tokens settings.`;
    } else costLine += `, so the total depends on how long the answers are.`;
    info.push(costLine);
    info.push(`          Prices from ${FINE_TUNE_PRICES_URL} (Standard tier), read ${formatDate(FINE_TUNE_PRICES_READ_ON)}.`);
  }
  if (!(quiet && flag(p, "yes"))) ctx.stderr.write(info.join("\n") + "\n");

  if (!flag(p, "yes")) {
    if (!ctx.stdinIsTTY) {
      ctx.stderr.write("Not sent. Add --yes to run without a question (needed when input is not a terminal).\n");
      return 2;
    }
    const answer = await ctx.prompt(`Send ${plural(todo.length, "request")} to OpenAI with the key in OPENAI_API_KEY? [y/N] `);
    if (!answer || !/^y(es)?$/i.test(answer.trim())) {
      ctx.stderr.write("Stopped. Nothing was sent.\n");
      return 0;
    }
  }

  let retries = 0;
  const client = clientFor(ctx, p, key, () => {
    retries++;
  });

  // The file holds every prompt and answer, which may include customer data: a new file is readable by its
  // owner only (0600). An existing file keeps its permissions.
  fs.mkdirSync(path.dirname(outAbs), { recursive: true });
  fs.closeSync(fs.openSync(outAbs, "a", 0o600));
  // Make sure a new record starts on its own line, even if the last run was cut off mid-line.
  if (savedText && !savedText.endsWith("\n")) fs.appendFileSync(outAbs, "\n");

  let next = 0;
  let savedCount = 0;
  let fatal: ApiError | undefined;
  const failed: { line: number; status: number; message: string }[] = [];
  const progressEvery = Math.max(1, Math.ceil(todo.length / 10));
  const progress = (doneNow: number) => {
    if (quiet) return;
    if (ctx.stderr.isTTY) ctx.stderr.write(`\rSaved ${doneNow} of ${todo.length}`);
    else if (doneNow % progressEvery === 0 || doneNow === todo.length) ctx.stderr.write(`Saved ${doneNow} of ${todo.length}\n`);
  };

  const worker = async () => {
    while (!fatal && next < todo.length) {
      const item = todo[next++]!;
      try {
        const res = await apiRequest<ChatResponse>(client, "POST", "/chat/completions", { model, messages: item.messages, ...item.params }, model);
        fs.appendFileSync(outAbs, JSON.stringify(recordFor(model, item, res, ctx.now())) + "\n");
        savedCount++;
        progress(savedCount);
      } catch (e) {
        if (e instanceof ApiError && e.fatal) {
          fatal ??= e;
          return;
        }
        failed.push({ line: item.line, status: e instanceof ApiError ? e.status : 0, message: redact((e as Error).message, key) });
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(concurrency, todo.length) }, () => worker()));
  if (!quiet && ctx.stderr.isTTY && savedCount) ctx.stderr.write("\n");

  if (json) writeReplayJson(ctx, { model, out: outPath, total: parsed.prompts.length, already, sent: todo.length, saved: savedCount, failed, fatal });
  if (fatal) {
    ctx.stderr.write(c.red(`breakdate: ${redact(fatal.message, key)}`) + "\n");
    if (savedCount) ctx.stderr.write(`Saved ${plural(savedCount, "answer")} to ${outPath} before stopping. Run the same command again to continue.\n`);
    return 2;
  }
  const retryNote = retries ? ` ${plural(retries, "retry", "retries")} after rate limits or server errors.` : "";
  if (failed.length) {
    for (const f of failed.slice(0, 5)) ctx.stderr.write(`  line ${f.line}: ${f.message}\n`);
    if (failed.length > 5) ctx.stderr.write(`  and ${failed.length - 5} more\n`);
    const rejected = failed.filter((f) => isRejected(f.status)).length;
    const one = failed.length === 1;
    const advice =
      rejected === 0
        ? `run the same command again to retry ${one ? "it" : "them"}.`
        : rejected === failed.length
          ? `OpenAI rejected ${one ? "it" : "them"}. Fix ${one ? "that prompt" : "those prompts"}, then run the same command again.`
          : `fix the ${plural(rejected, "prompt")} OpenAI rejected, then run the same command again to retry all of them.`;
    ctx.stderr.write(`Saved ${plural(savedCount, "answer")} to ${outPath}. ${plural(failed.length, "prompt")} failed: ${advice}${retryNote}\n`);
    return 2;
  }
  if (!quiet) {
    ctx.stderr.write(
      c.green(`Saved ${plural(savedCount, "answer")} to ${outPath}.`) + `${retryNote} Keep this file: it is your baseline to test a replacement against.\n`,
    );
  }
  return 0;
}

function recordFor(
  model: string,
  item: PromptLine,
  res: { json: ChatResponse; latencyMs: number; requestId: string | undefined; attempts: number },
  now: Date,
): SavedRecord {
  const r = res.json;
  const choices = Array.isArray(r.choices) ? r.choices : [];
  const first = choices[0];
  const rec: SavedRecord = {
    key: item.key,
    line: item.line,
    model,
    request: { messages: item.messages, params: item.params },
    output: first?.message ?? null,
    finish_reason: first?.finish_reason ?? null,
    usage: r.usage ?? null,
    latency_ms: res.latencyMs,
    params: item.params,
    response: {
      id: r.id ?? null,
      model: r.model ?? null,
      created: typeof r.created === "number" ? r.created : null,
      system_fingerprint: r.system_fingerprint ?? null,
    },
    request_id: res.requestId ?? null,
    attempts: res.attempts,
    saved_at: now.toISOString(),
    tool: `breakdate ${VERSION}`,
  };
  if (item.id !== undefined) rec.id = item.id;
  if (choices.length > 1) rec.choices = choices;
  return rec;
}

function writeReplayJson(
  ctx: Ctx,
  o: {
    model: string;
    out: string;
    total: number;
    already: number;
    sent: number;
    saved: number;
    failed: { line: number; status: number; message: string }[];
    fatal?: ApiError;
  },
): void {
  ctx.stdout.write(
    JSON.stringify(
      {
        schemaVersion: RESCUE_SCHEMA_VERSION,
        tool: { name: "breakdate", version: VERSION, dataAsOf: DATA_AS_OF },
        model: o.model,
        out: o.out,
        prompts: o.total,
        alreadySaved: o.already,
        toSend: o.sent,
        saved: o.saved,
        failed: o.failed,
        error: o.fatal ? { status: o.fatal.status, code: o.fatal.code ?? null, message: o.fatal.message } : null,
      },
      null,
      2,
    ) + "\n",
  );
}

/**
 * Write each saved prompt with its saved answer in chat format (the prompt messages plus the answer as an
 * assistant message), for testing a replacement model against. Not framed as training data: see TRAINING_WARNING.
 */
async function exportChat(ctx: Ctx, p: Parsed): Promise<number> {
  const from = str(p, "export-chat")!;
  const to = str(p, "to");
  if (!to) throw new UsageError("--export-chat also needs --to <file>, where the prompts and saved answers are written.");
  const fromAbs = path.resolve(ctx.cwd, from);
  const toAbs = path.resolve(ctx.cwd, to);
  if (fromAbs === toAbs) throw new UsageError("--to must be a different file from the saved answers.");
  if (fs.existsSync(toAbs) && !flag(p, "force")) throw new UsageError(`${to} already exists. Add --force to replace it.`);
  let text: string;
  try {
    text = fs.readFileSync(fromAbs, "utf8");
  } catch {
    throw new UsageError(`Cannot read the saved answers: ${from}`);
  }
  const { records, bad } = parseSaved(text);
  const seen = new Set<string>();
  const lines: string[] = [];
  let cutOff = 0;
  let empty = 0;
  let filtered = 0;
  for (const r of records) {
    if (seen.has(r.key)) continue;
    const out = r.output;
    const content = out && typeof out.content === "string" ? out.content : null;
    const toolCalls = out && Array.isArray(out.tool_calls) && out.tool_calls.length ? out.tool_calls : null;
    if (r.finish_reason === "length") {
      cutOff++;
      continue;
    }
    if (r.finish_reason === "content_filter") {
      filtered++;
      continue;
    }
    if ((!content || !content.trim()) && !toolCalls) {
      empty++;
      continue;
    }
    seen.add(r.key);
    const assistant: Record<string, unknown> = { role: "assistant", content };
    if (toolCalls) assistant.tool_calls = toolCalls;
    const example: Record<string, unknown> = { messages: [...r.request.messages, assistant] };
    const tools = r.request.params?.tools;
    if (Array.isArray(tools) && tools.length) example.tools = tools;
    lines.push(JSON.stringify(example));
  }
  fs.mkdirSync(path.dirname(toAbs), { recursive: true });
  // Prompts and answers may include customer data: a new file is readable by its owner only.
  fs.writeFileSync(toAbs, lines.length ? lines.join("\n") + "\n" : "", { mode: 0o600 });
  const skipped: string[] = [];
  if (cutOff) skipped.push(`${cutOff} cut off at the token limit`);
  if (filtered) skipped.push(`${filtered} stopped by the content filter`);
  if (empty) skipped.push(`${empty} with no answer`);
  if (bad) skipped.push(`${bad} unreadable`);
  const summary = {
    schemaVersion: RESCUE_SCHEMA_VERSION,
    tool: { name: "breakdate", version: VERSION, dataAsOf: DATA_AS_OF },
    from,
    to,
    examples: lines.length,
    skipped: { cutOff, contentFilter: filtered, noAnswer: empty, unreadable: bad },
    notice: TRAINING_WARNING,
  };
  if (flag(p, "json")) ctx.stdout.write(JSON.stringify(summary, null, 2) + "\n");
  else if (!flag(p, "quiet")) {
    ctx.stdout.write(
      `Wrote ${plural(lines.length, "example")} to ${to}.` +
        (skipped.length ? ` Skipped ${skipped.join(", ")}.` : "") +
        ` Each line has the prompt messages and the saved answer in chat format, to test a replacement model against.\n` +
        `${TRAINING_WARNING}\n`,
    );
  }
  return 0;
}
