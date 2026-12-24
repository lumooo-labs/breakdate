// Security headers from next.config.ts, for each way the site is built.
import { afterEach, describe, expect, it, vi } from "vitest";

async function headersFor(env: Record<string, string | undefined>): Promise<Record<string, string>> {
  for (const [k, v] of Object.entries(env)) vi.stubEnv(k, v as string);
  vi.resetModules();
  const config = (await import("./next.config")).default;
  const routes = await config.headers!();
  return Object.fromEntries(routes[0]!.headers.map((h) => [h.key, h.value]));
}

afterEach(() => {
  vi.unstubAllEnvs();
  vi.resetModules();
});

describe("next.config security headers", () => {
  it("adds HSTS and upgrade-insecure-requests for an https site", async () => {
    const h = await headersFor({ NODE_ENV: "production", NEXT_PUBLIC_SITE_URL: "https://breakdate.dev", VERCEL: undefined });
    expect(h["Content-Security-Policy"]).toContain("upgrade-insecure-requests");
    expect(h["Strict-Transport-Security"]).toMatch(/max-age=\d+/);
    expect(h["Content-Security-Policy"]).toContain("frame-ancestors 'none'");
  });

  it("leaves both out for a self-hosted plain http build", async () => {
    for (const url of ["http://192.168.1.20:3000", undefined]) {
      const h = await headersFor({ NODE_ENV: "production", NEXT_PUBLIC_SITE_URL: url, VERCEL: undefined });
      expect(h["Content-Security-Policy"]).not.toContain("upgrade-insecure-requests");
      expect(h["Strict-Transport-Security"]).toBeUndefined();
      expect(h["X-Frame-Options"]).toBe("DENY");
    }
  });

  it("treats Vercel as https when the site URL is unset", async () => {
    const h = await headersFor({ NODE_ENV: "production", NEXT_PUBLIC_SITE_URL: undefined, VERCEL: "1" });
    expect(h["Strict-Transport-Security"]).toBeDefined();
  });

  it("never sends HSTS from next dev", async () => {
    const h = await headersFor({ NODE_ENV: "development", NEXT_PUBLIC_SITE_URL: "https://breakdate.dev" });
    expect(h["Strict-Transport-Security"]).toBeUndefined();
    expect(h["Content-Security-Policy"]).toContain("'unsafe-eval'");
  });
});
