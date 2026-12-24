import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { clearTestEnv, mockResend, setTestEnv, TEST_ENV } from "@/lib/alerts/test-utils";
import { useTestDb } from "@/test/helpers/db";
import { GET } from "./route";

const checker = vi.hoisted(() => ({ getLatestPublicScan: vi.fn(async () => null), checkPublicRepo: vi.fn() }));
vi.mock("@/lib/checker", () => checker);

useTestDb();

const req = (auth?: string) => new Request("http://localhost:3000/api/cron/alerts", { headers: auth ? { authorization: auth } : {} });

beforeEach(() => setTestEnv());
afterEach(() => clearTestEnv());

describe("GET /api/cron/alerts", () => {
  it("refuses requests without the cron secret", async () => {
    expect((await GET(req())).status).toBe(401);
    expect((await GET(req("Bearer wrong-secret-0000000"))).status).toBe(401);
    setTestEnv({ CRON_SECRET: undefined });
    expect((await GET(req(`Bearer ${TEST_ENV.CRON_SECRET}`))).status).toBe(401);
  });

  it("runs the job and returns a summary with no personal data", async () => {
    mockResend();
    const res = await GET(req(`Bearer ${TEST_ENV.CRON_SECRET}`));
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("no-store");
    const body = await res.json();
    expect(body).toMatchObject({ ok: true, repos: 0, countdown: 0, digests: 0, more: false });
    expect(body.today).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });

  it("reports that email is off when the keys are missing", async () => {
    setTestEnv({ EMAIL_FROM: undefined });
    const res = await GET(req(`Bearer ${TEST_ENV.CRON_SECRET}`));
    expect((await res.json()).skipped).toBe("email-not-configured");
  });
});
