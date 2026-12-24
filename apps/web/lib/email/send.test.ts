import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { clearTestEnv, mockResend, setTestEnv, TEST_ENV } from "@/lib/alerts/test-utils";
import { emailConfigured, RESEND_ENDPOINT, sendEmail } from "./send";

const message = {
  to: "dev@example.com",
  subject: "acme/app breaks in 7 days (14 Jan 2027)",
  text: "Plain text",
  html: "<p>Plain text</p>",
  headers: { "List-Unsubscribe": "<https://breakdate.dev/api/alerts/unsubscribe?token=abc>", "List-Unsubscribe-Post": "List-Unsubscribe=One-Click" },
  idempotencyKey: "alert-123",
  tags: [{ name: "kind", value: "countdown" }],
};

beforeEach(() => setTestEnv());
afterEach(() => {
  clearTestEnv();
  vi.restoreAllMocks();
});

describe("sendEmail", () => {
  it("sends nothing and says not-configured when the keys are missing", async () => {
    setTestEnv({ RESEND_API_KEY: undefined });
    const resend = mockResend();
    expect(emailConfigured()).toBe(false);
    expect(await sendEmail(message)).toEqual({ sent: false, reason: "not-configured" });
    setTestEnv({ EMAIL_FROM: undefined });
    expect(await sendEmail(message)).toEqual({ sent: false, reason: "not-configured" });
    expect(resend.fn).not.toHaveBeenCalled();
  });

  it("posts to the Resend API with the key, the from address and the unsubscribe headers", async () => {
    const resend = mockResend();
    const result = await sendEmail(message);
    expect(result).toEqual({ sent: true, id: "msg_1" });
    expect(resend.calls).toEqual([RESEND_ENDPOINT]);
    const [{ body, headers }] = resend.sent as [(typeof resend.sent)[number]];
    expect(headers.Authorization).toBe(`Bearer ${TEST_ENV.RESEND_API_KEY}`);
    expect(headers["Idempotency-Key"]).toBe("alert-123");
    expect(body.from).toBe(TEST_ENV.EMAIL_FROM);
    expect(body.to).toEqual(["dev@example.com"]);
    expect(body.subject).toBe(message.subject);
    expect(body.text).toBe("Plain text");
    expect(body.html).toBe("<p>Plain text</p>");
    expect(body.headers).toEqual(message.headers);
    expect(body.tags).toEqual([{ name: "kind", value: "countdown" }]);
  });

  it("maps provider answers to reasons", async () => {
    for (const [status, reason] of [
      [422, "rejected"],
      [400, "rejected"],
      [429, "rate-limited"],
      [401, "error"],
      [409, "error"],
      [500, "error"],
      [503, "error"],
    ] as const) {
      mockResend(() => status);
      expect(await sendEmail(message)).toEqual({ sent: false, reason });
    }
  });

  it("returns error on network failure instead of throwing", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => Promise.reject(new TypeError("fetch failed"))));
    expect(await sendEmail(message)).toEqual({ sent: false, reason: "error" });
  });

  it("refuses addresses and headers with line breaks without calling the API", async () => {
    const resend = mockResend();
    expect(await sendEmail({ ...message, to: "a@example.com\r\nBcc: x@example.com" })).toEqual({ sent: false, reason: "rejected" });
    expect(await sendEmail({ ...message, to: "not-an-address" })).toEqual({ sent: false, reason: "rejected" });
    expect(await sendEmail({ ...message, subject: "Hi\nBcc: x@example.com" })).toEqual({ sent: false, reason: "rejected" });
    expect(await sendEmail({ ...message, headers: { "X-Test": "a\r\nb" } })).toEqual({ sent: false, reason: "rejected" });
    expect(resend.fn).not.toHaveBeenCalled();
  });

  it("drops tags that Resend would refuse", async () => {
    const resend = mockResend();
    await sendEmail({ ...message, tags: [{ name: "kind", value: "a b" }, { name: "ok", value: "yes" }] });
    expect(resend.sent[0]!.body.tags).toEqual([{ name: "ok", value: "yes" }]);
  });

  it("never logs the address, the subject or the key", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    mockResend(() => 422);
    await sendEmail(message);
    vi.stubGlobal("fetch", vi.fn(async () => Promise.reject(new Error("dev@example.com unreachable"))));
    await sendEmail(message);
    const logged = JSON.stringify([...warn.mock.calls, ...error.mock.calls]);
    expect(warn).toHaveBeenCalled();
    expect(logged).not.toContain("dev@example.com");
    expect(logged).not.toContain("acme/app");
    expect(logged).not.toContain(TEST_ENV.RESEND_API_KEY);
  });
});
