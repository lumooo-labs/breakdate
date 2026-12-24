// Sending email through the Resend HTTP API. Owner: web-alerts.
//
// Contract (unchanged from the scaffold stub):
// - Sends only when RESEND_API_KEY and EMAIL_FROM are set. Otherwise it sends nothing and returns
//   { sent: false, reason: "not-configured" }.
// - Never throws for delivery problems. Never logs addresses, subjects, bodies or the API key.
//   Failure logs carry the HTTP status only (Resend's error text can echo the address).
import "server-only";
import { env } from "@/lib/env";

export const RESEND_ENDPOINT = "https://api.resend.com/emails";
const TIMEOUT_MS = 15_000;

export interface EmailMessage {
  to: string;
  subject: string;
  text: string;
  html?: string;
  /** e.g. List-Unsubscribe and List-Unsubscribe-Post for one-click unsubscribe. */
  headers?: Record<string, string>;
  /** Sent as Resend's Idempotency-Key header (kept for 24 hours), so a retried call cannot send twice. */
  idempotencyKey?: string;
  /** Resend tags: ASCII letters, digits, "_" and "-" only. Never put personal data here. */
  tags?: { name: string; value: string }[];
}

export interface SendResult {
  sent: boolean;
  /**
   * not-configured: no keys, nothing sent. rejected: the provider refused this message (bad address,
   * bad input); do not retry. rate-limited: slow down and retry later. error: network, timeout,
   * provider outage or a refused API key; retry later.
   */
  reason?: "not-configured" | "rejected" | "rate-limited" | "error";
  /** The provider's message id when sent. */
  id?: string;
}

export interface SendOptions {
  /** For tests. Defaults to the global fetch. */
  fetch?: typeof fetch;
}

interface ResendConfig {
  apiKey: string;
  from: string;
}

function config(): ResendConfig | null {
  try {
    const e = env();
    const apiKey = e.RESEND_API_KEY;
    const from = e.EMAIL_FROM;
    if (!apiKey || !from) return null;
    return { apiKey, from };
  } catch {
    // A malformed variable counts as not configured. env() names it when read elsewhere.
    return null;
  }
}

/** True when sendEmail() would try to send. */
export function emailConfigured(): boolean {
  return config() !== null;
}

const HAS_LINE_BREAK = /[\r\n]/;
const SIMPLE_ADDRESS = /^[^\s@<>,;"]+@[^\s@<>,;"]+\.[^\s@<>,;"]+$/;
const TAG_PART = /^[A-Za-z0-9_-]{1,256}$/;

function warn(message: string): void {
  console.warn(`[breakdate] email: ${message}`);
}

export async function sendEmail(message: EmailMessage, opts: SendOptions = {}): Promise<SendResult> {
  const cfg = config();
  if (!cfg) return { sent: false, reason: "not-configured" };

  // Checks that need no network. A message that fails them could never be delivered.
  if (!SIMPLE_ADDRESS.test(message.to) || message.to.length > 254) return { sent: false, reason: "rejected" };
  if (HAS_LINE_BREAK.test(message.subject)) return { sent: false, reason: "rejected" };
  for (const [name, value] of Object.entries(message.headers ?? {})) {
    if (HAS_LINE_BREAK.test(name) || HAS_LINE_BREAK.test(value)) return { sent: false, reason: "rejected" };
  }
  const tags = (message.tags ?? []).filter((t) => TAG_PART.test(t.name) && TAG_PART.test(t.value));

  const body: Record<string, unknown> = {
    from: cfg.from,
    to: [message.to],
    subject: message.subject,
    text: message.text,
  };
  if (message.html) body.html = message.html;
  if (message.headers && Object.keys(message.headers).length > 0) body.headers = message.headers;
  if (tags.length > 0) body.tags = tags;

  const headers: Record<string, string> = {
    Authorization: `Bearer ${cfg.apiKey}`,
    "Content-Type": "application/json",
    "User-Agent": "breakdate-web",
  };
  if (message.idempotencyKey) headers["Idempotency-Key"] = message.idempotencyKey.slice(0, 256);

  const doFetch = opts.fetch ?? fetch;
  let res: Response;
  try {
    res = await doFetch(RESEND_ENDPOINT, {
      method: "POST",
      headers,
      body: JSON.stringify(body),
      cache: "no-store",
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  } catch (err) {
    warn(`send failed (${err instanceof Error && err.name === "TimeoutError" ? "timeout" : "network error"})`);
    return { sent: false, reason: "error" };
  }

  if (res.ok) {
    let id: string | undefined;
    try {
      const data = (await res.json()) as { id?: unknown };
      if (typeof data.id === "string") id = data.id;
    } catch {
      // A 2xx without a JSON body still means Resend accepted the message.
    }
    return { sent: true, ...(id ? { id } : {}) };
  }

  // Drain the body without reading it into logs.
  await res.body?.cancel().catch(() => {});
  warn(`send failed (status ${res.status})`);
  if (res.status === 429) return { sent: false, reason: "rate-limited" };
  // 401/403: the API key or sending domain is wrong. 409: an idempotent request is still running.
  // Neither is the recipient's fault, so retry later.
  if (res.status === 401 || res.status === 403 || res.status === 409) return { sent: false, reason: "error" };
  if (res.status >= 400 && res.status < 500) return { sent: false, reason: "rejected" };
  return { sent: false, reason: "error" };
}
