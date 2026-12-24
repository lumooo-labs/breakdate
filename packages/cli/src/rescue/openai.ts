// Minimal OpenAI HTTP client for `breakdate rescue`: retries with backoff on 429 and 5xx, honest errors,
// and the API key never appears in anything we print.
import { OPENAI_DEPRECATIONS_URL } from "../config.js";

export const DEFAULT_OPENAI_BASE = "https://api.openai.com/v1";

export interface ClientOptions {
  apiKey: string;
  baseUrl: string;
  organization?: string;
  project?: string;
  fetch: typeof fetch;
  sleep(ms: number): Promise<void>;
  /** Retries after the first try, for 429, 5xx and network errors. */
  maxRetries: number;
  /** Per request timeout. */
  timeoutMs: number;
  /** Called before each retry wait. */
  onRetry?(info: { attempt: number; delayMs: number; reason: string }): void;
  random?(): number;
}

export class ApiError extends Error {
  readonly status: number;
  readonly code: string | undefined;
  readonly type: string | undefined;
  readonly requestId: string | undefined;
  /** Stop the whole run: every other request would fail the same way. */
  readonly fatal: boolean;
  constructor(message: string, o: { status: number; code?: string; type?: string; requestId?: string; fatal: boolean }) {
    super(message);
    this.name = "ApiError";
    this.status = o.status;
    this.code = o.code;
    this.type = o.type;
    this.requestId = o.requestId;
    this.fatal = o.fatal;
  }
}

/** Remove the key, and anything shaped like an OpenAI key, from text we may print. */
export function redact(text: string, apiKey?: string): string {
  let t = text;
  if (apiKey && apiKey.length >= 4) t = t.split(apiKey).join("[redacted]");
  return t.replace(/\b(sk-[A-Za-z0-9_-]{2})[A-Za-z0-9_*-]{6,}/g, "$1...[redacted]");
}

/** Read OPENAI_BASE_URL. Only https, or http to localhost for local proxies. */
export function baseUrlFrom(env: Record<string, string | undefined>): string {
  const raw = env.OPENAI_BASE_URL?.trim();
  if (!raw) return DEFAULT_OPENAI_BASE;
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    throw new Error(`OPENAI_BASE_URL is not a valid URL.`);
  }
  const local = u.hostname === "localhost" || u.hostname === "127.0.0.1" || u.hostname === "[::1]";
  if (u.protocol !== "https:" && !(u.protocol === "http:" && local)) {
    throw new Error(`OPENAI_BASE_URL must use https (http is allowed only for localhost).`);
  }
  if (u.username || u.password) throw new Error(`OPENAI_BASE_URL must not contain a user name or password.`);
  return u.toString().replace(/\/+$/, "");
}

function parseRetryAfter(h: string | null): number | undefined {
  if (!h) return undefined;
  const secs = Number(h);
  if (Number.isFinite(secs) && secs >= 0) return secs * 1000;
  const when = Date.parse(h);
  if (!Number.isNaN(when)) return Math.max(0, when - Date.now());
  return undefined;
}

const MAX_DELAY_MS = 60_000;

export function backoffMs(attempt: number, retryAfterMs: number | undefined, random: () => number): number {
  if (retryAfterMs !== undefined) return Math.min(retryAfterMs, 120_000);
  const base = Math.min(MAX_DELAY_MS, 1000 * 2 ** attempt);
  return Math.round(base / 2 + (random() * base) / 2);
}

function notFoundMessage(model: string, code: string | undefined): string {
  return (
    `OpenAI answered 404 ${code ?? "not found"} for ${model}. ` +
    `First check the model ID: it must match exactly, and the key must belong to the organization and project that own the model ` +
    `(set OPENAI_ORG_ID and OPENAI_PROJECT_ID if needed). ` +
    `A model_not_found error alone does not confirm the model was retired. Check the shutdown dates on ${OPENAI_DEPRECATIONS_URL}`
  );
}

async function errorFrom(res: Response, apiKey: string, model: string | undefined): Promise<ApiError> {
  let body: { error?: { message?: string; code?: string; type?: string } } | undefined;
  let text = "";
  try {
    text = await res.text();
    body = JSON.parse(text);
  } catch {
    // not JSON
  }
  const code = body?.error?.code ?? undefined;
  const type = body?.error?.type ?? undefined;
  const requestId = res.headers.get("x-request-id") ?? undefined;
  const vendor = redact((body?.error?.message ?? text.slice(0, 300)).trim(), apiKey);
  const s = res.status;
  const opts = { status: s, code: code ?? undefined, type, requestId };
  if (s === 401) {
    return new ApiError(`OpenAI rejected the key (401). Check OPENAI_API_KEY.${vendor ? ` OpenAI said: ${vendor}` : ""}`, { ...opts, fatal: true });
  }
  if (s === 403) {
    return new ApiError(
      `OpenAI refused access (403). The key may not have access to this model or project.${vendor ? ` OpenAI said: ${vendor}` : ""}`,
      { ...opts, fatal: true },
    );
  }
  if (s === 404 && model) return new ApiError(notFoundMessage(model, code), { ...opts, fatal: true });
  if (s === 404) {
    return new ApiError(`OpenAI answered 404 for this request. If you set OPENAI_BASE_URL, check it.${vendor ? ` OpenAI said: ${vendor}` : ""}`, {
      ...opts,
      fatal: true,
    });
  }
  if (s === 429 && (code === "insufficient_quota" || type === "insufficient_quota")) {
    return new ApiError(`OpenAI says the account is out of quota (429 insufficient_quota). Add credit, then run the same command again.`, {
      ...opts,
      fatal: true,
    });
  }
  return new ApiError(`OpenAI answered ${s}.${vendor ? ` ${vendor}` : ""}`, { ...opts, fatal: false });
}

export interface ApiResult<T> {
  json: T;
  latencyMs: number;
  requestId: string | undefined;
  attempts: number;
}

export async function apiRequest<T>(
  o: ClientOptions,
  method: "GET" | "POST",
  pathname: string,
  body?: unknown,
  model?: string,
): Promise<ApiResult<T>> {
  const headers: Record<string, string> = {
    Authorization: `Bearer ${o.apiKey}`,
    Accept: "application/json",
  };
  if (body !== undefined) headers["Content-Type"] = "application/json";
  if (o.organization) headers["OpenAI-Organization"] = o.organization;
  if (o.project) headers["OpenAI-Project"] = o.project;
  const random = o.random ?? Math.random;
  const url = `${o.baseUrl}${pathname}`;
  for (let attempt = 0; ; attempt++) {
    const started = performance.now();
    let res: Response;
    try {
      res = await o.fetch(url, {
        method,
        headers,
        ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
        signal: AbortSignal.timeout(o.timeoutMs),
      });
    } catch (err) {
      const reason = (err as Error).name === "TimeoutError" ? "timed out" : `network error: ${redact((err as Error).message, o.apiKey)}`;
      if (attempt >= o.maxRetries) throw new ApiError(`Request to OpenAI failed (${reason}).`, { status: 0, fatal: false });
      const delayMs = backoffMs(attempt, undefined, random);
      o.onRetry?.({ attempt: attempt + 1, delayMs, reason });
      await o.sleep(delayMs);
      continue;
    }
    const latencyMs = Math.round(performance.now() - started);
    if (res.ok) {
      let json: T;
      try {
        json = (await res.json()) as T;
      } catch {
        throw new ApiError(`OpenAI sent a reply that is not JSON (status ${res.status}).`, { status: res.status, fatal: false });
      }
      return { json, latencyMs, requestId: res.headers.get("x-request-id") ?? undefined, attempts: attempt + 1 };
    }
    const err = await errorFrom(res, o.apiKey, model);
    const retryable = !err.fatal && (res.status === 429 || res.status >= 500);
    if (!retryable || attempt >= o.maxRetries) throw err;
    const delayMs = backoffMs(attempt, parseRetryAfter(res.headers.get("retry-after")), random);
    o.onRetry?.({ attempt: attempt + 1, delayMs, reason: `status ${res.status}` });
    await o.sleep(delayMs);
  }
}
