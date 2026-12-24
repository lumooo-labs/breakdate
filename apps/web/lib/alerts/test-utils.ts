// Test helpers for the alerts area. Owner: web-alerts. Imported only by *.test.ts files.
import { vi } from "vitest";
import { resetEnvCache } from "@/lib/env";

export const TEST_ENV = {
  RESEND_API_KEY: "re_test_key_not_real",
  EMAIL_FROM: "Breakdate <alerts@example.test>",
  NEXT_PUBLIC_SITE_URL: "http://localhost:3000",
  SESSION_SECRET: "alerts-test-secret-that-is-at-least-32-chars",
  CRON_SECRET: "cron-test-secret-0123456789",
  SUPPORT_EMAIL: "support@example.test",
} as const;

export function setTestEnv(overrides: Partial<Record<keyof typeof TEST_ENV, string | undefined>> = {}): void {
  for (const [k, v] of Object.entries({ ...TEST_ENV, ...overrides })) {
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
  resetEnvCache();
}

export function clearTestEnv(): void {
  for (const k of Object.keys(TEST_ENV)) delete process.env[k];
  resetEnvCache();
  vi.unstubAllGlobals();
}

export interface SentEmail {
  body: {
    from: string;
    to: string[];
    subject: string;
    text: string;
    html?: string;
    headers?: Record<string, string>;
    tags?: { name: string; value: string }[];
  };
  headers: Record<string, string>;
}

/**
 * Replaces global fetch with a fake Resend API. `respond` picks the status for each call (default 200).
 * Any other URL fails the call with 599 so a stray request shows up in the test.
 */
export function mockResend(respond: (n: number) => number = () => 200) {
  const sent: SentEmail[] = [];
  const calls: string[] = [];
  const fn = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input instanceof Request ? input.url : input);
    calls.push(url);
    if (url !== "https://api.resend.com/emails") return new Response("unexpected", { status: 599 });
    const status = respond(calls.length);
    if (status >= 200 && status < 300) {
      sent.push({ body: JSON.parse(String(init?.body)), headers: { ...(init?.headers as Record<string, string>) } });
      return Response.json({ id: `msg_${sent.length}` }, { status });
    }
    return Response.json({ statusCode: status, message: "refused" }, { status });
  });
  vi.stubGlobal("fetch", fn);
  return { fn, sent, calls };
}

const TOKEN = "([A-Za-z0-9_-]{43})";

export function confirmTokenFrom(email: SentEmail): string {
  const m = new RegExp(`/alerts/confirm\\?token=${TOKEN}`).exec(email.body.text);
  if (!m) throw new Error("no confirm link in email");
  return m[1]!;
}

export function unsubscribeTokenFrom(email: SentEmail): string {
  const m = new RegExp(`/alerts/unsubscribe\\?token=${TOKEN}`).exec(email.body.text);
  if (!m) throw new Error("no unsubscribe link in email");
  return m[1]!;
}

export function subscribeRequest(
  fields: Record<string, string>,
  opts: { json?: boolean; headers?: Record<string, string>; path?: string } = {},
): Request {
  return new Request(`http://localhost:3000${opts.path ?? "/api/alerts/subscribe"}`, {
    method: "POST",
    headers: {
      "content-type": "application/x-www-form-urlencoded",
      "sec-fetch-site": "same-origin",
      "x-forwarded-for": "203.0.113.9",
      ...(opts.json === false ? { accept: "text/html" } : { accept: "application/json" }),
      ...opts.headers,
    },
    body: new URLSearchParams(fields).toString(),
  });
}
