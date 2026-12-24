import { afterEach, describe, expect, it, vi } from "vitest";
import { ENV_KEYS, EnvError, env, features, requireEnv, resetEnvCache } from "./env";

const touched = new Set<string>();
function set(vars: Record<string, string | undefined>) {
  for (const [k, v] of Object.entries(vars)) {
    touched.add(k);
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
  resetEnvCache();
}

afterEach(() => {
  for (const k of touched) delete process.env[k];
  touched.clear();
  resetEnvCache();
});

describe("env", () => {
  it("does not throw when nothing is set", () => {
    set(Object.fromEntries(ENV_KEYS.map((k) => [k, undefined])));
    const e = env();
    expect(e.DATABASE_URL).toBeUndefined();
    expect(e.ADMIN_GITHUB_IDS).toEqual([]);
    expect(e.TRUSTED_PROXY_HOPS).toBeUndefined();
    expect(e.BREAKDATE_ALLOW_PGLITE).toBe(false);
    expect(features.stripe()).toBe(false);
  });

  it("treats empty strings as not set", () => {
    set({ STRIPE_SECRET_KEY: "", RESEND_API_KEY: "   " });
    expect(env().STRIPE_SECRET_KEY).toBeUndefined();
    expect(env().RESEND_API_KEY).toBeUndefined();
  });

  it("throws only when a malformed variable is read, and never prints its value", () => {
    set({ STRIPE_SECRET_KEY: "pk_live_should_not_print", RESEND_API_KEY: "re_ok" });
    const e = env();
    expect(e.RESEND_API_KEY).toBe("re_ok");
    let message = "";
    try {
      void e.STRIPE_SECRET_KEY;
    } catch (err) {
      expect(err).toBeInstanceOf(EnvError);
      message = (err as Error).message;
    }
    expect(message).toContain("STRIPE_SECRET_KEY");
    expect(message).not.toContain("pk_live_should_not_print");
    expect(features.stripe()).toBe(false);
  });

  it("parses lists, URLs and PEM keys", () => {
    set({
      ADMIN_GITHUB_IDS: " 583231, 7 ,,",
      TRUSTED_PROXY_HOPS: "2",
      BREAKDATE_ALLOW_PGLITE: "1",
      NEXT_PUBLIC_SITE_URL: "https://breakdate.dev/",
      GITHUB_APP_PRIVATE_KEY: "-----BEGIN RSA PRIVATE KEY-----\\nabc\\n-----END RSA PRIVATE KEY-----",
      DATABASE_URL: "postgres://u:p@localhost:5432/db",
    });
    const e = env();
    expect(e.ADMIN_GITHUB_IDS).toEqual([583231, 7]);
    expect(e.TRUSTED_PROXY_HOPS).toBe(2);
    expect(e.BREAKDATE_ALLOW_PGLITE).toBe(true);
    expect(e.NEXT_PUBLIC_SITE_URL).toBe("https://breakdate.dev");
    expect(e.GITHUB_APP_PRIVATE_KEY).toContain("\nabc\n");
    expect(e.DATABASE_URL).toBe("postgres://u:p@localhost:5432/db");
  });

  it("refuses admin logins and out-of-range proxy hops", () => {
    set({ ADMIN_GITHUB_IDS: "octocat", TRUSTED_PROXY_HOPS: "0" });
    expect(() => env().ADMIN_GITHUB_IDS).toThrow(/ADMIN_GITHUB_IDS is set but invalid: must be numeric GitHub user ids/);
    expect(() => env().TRUSTED_PROXY_HOPS).toThrow(/TRUSTED_PROXY_HOPS is set but invalid/);
    set({ TRUSTED_PROXY_HOPS: "11" });
    expect(() => env().TRUSTED_PROXY_HOPS).toThrow(/between 1 and 10/);
  });

  it("requireEnv names the missing variable", () => {
    set({ CRON_SECRET: undefined });
    expect(() => requireEnv("CRON_SECRET")).toThrow(/CRON_SECRET is not set/);
    set({ CRON_SECRET: "a-long-enough-cron-secret" });
    expect(requireEnv("CRON_SECRET")).toBe("a-long-enough-cron-secret");
  });

  it("treats sign-in as not set up in production until both secrets exist", () => {
    set({ GITHUB_APP_CLIENT_ID: "Iv1.x", GITHUB_APP_CLIENT_SECRET: "s", SESSION_SECRET: undefined, ENCRYPTION_KEY: undefined });
    expect(features.githubSignIn()).toBe(true);
    vi.stubEnv("NODE_ENV", "production");
    try {
      expect(features.githubSignIn()).toBe(false);
      set({ SESSION_SECRET: "a-session-secret-that-is-at-least-32-chars", ENCRYPTION_KEY: "k" });
      expect(features.githubSignIn()).toBe(true);
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it("lists the same variables as .env.example", async () => {
    const { readFileSync } = await import("node:fs");
    const example = readFileSync(new URL("../.env.example", import.meta.url), "utf8");
    const names = [...example.matchAll(/^([A-Z0-9_]+)=/gm)].map((m) => m[1]);
    expect(names.sort()).toEqual([...ENV_KEYS].sort());
  });
});
