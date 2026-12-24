import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { resetEnvCache } from "@/lib/env";
import { getPublicReadToken, resetPublicToken, RETRY_MS } from "./public-token";

const KEYS = ["GITHUB_PUBLIC_TOKEN", "GITHUB_APP_ID", "GITHUB_APP_PRIVATE_KEY"] as const;
const saved = Object.fromEntries(KEYS.map((k) => [k, process.env[k]]));

function setEnv(values: Partial<Record<(typeof KEYS)[number], string>>) {
  for (const k of KEYS) delete process.env[k];
  Object.assign(process.env, values);
  resetEnvCache();
}
const APP = { GITHUB_APP_ID: "123", GITHUB_APP_PRIVATE_KEY: "-----BEGIN RSA PRIVATE KEY-----\nabc\n-----END RSA PRIVATE KEY-----" };

beforeEach(() => resetPublicToken());
afterEach(() => {
  for (const k of KEYS) {
    if (saved[k] === undefined) delete process.env[k];
    else process.env[k] = saved[k];
  }
  resetEnvCache();
  resetPublicToken();
  vi.restoreAllMocks();
});

describe("getPublicReadToken", () => {
  it("uses GITHUB_PUBLIC_TOKEN when it is set, and does not touch the app", async () => {
    setEnv({ ...APP, GITHUB_PUBLIC_TOKEN: "own-token" });
    const homeInstallation = vi.fn();
    expect(await getPublicReadToken({ homeInstallation })).toBe("own-token");
    expect(homeInstallation).not.toHaveBeenCalled();
  });

  it("gives nothing when neither the token nor the app is set", async () => {
    setEnv({});
    const homeInstallation = vi.fn();
    expect(await getPublicReadToken({ homeInstallation })).toBeUndefined();
    expect(homeInstallation).not.toHaveBeenCalled();
  });

  it("falls back to the app's own installation and looks it up once", async () => {
    setEnv(APP);
    const homeInstallation = vi.fn(async () => 77);
    const metadataToken = vi.fn(async (id: number) => `app-token-${id}`);
    expect(await getPublicReadToken({ homeInstallation, metadataToken })).toBe("app-token-77");
    expect(await getPublicReadToken({ homeInstallation, metadataToken })).toBe("app-token-77");
    expect(homeInstallation).toHaveBeenCalledTimes(1);
    expect(metadataToken).toHaveBeenCalledTimes(2);
  });

  it("when the app is not installed at home, asks again only after 10 minutes", async () => {
    setEnv(APP);
    let at = 1_000;
    const homeInstallation = vi.fn(async (): Promise<number | null> => null);
    const deps = { homeInstallation, metadataToken: async () => "t", now: () => at };
    expect(await getPublicReadToken(deps)).toBeUndefined();
    at += RETRY_MS - 1;
    expect(await getPublicReadToken(deps)).toBeUndefined();
    expect(homeInstallation).toHaveBeenCalledTimes(1);
    at += 1;
    homeInstallation.mockResolvedValue(5);
    expect(await getPublicReadToken(deps)).toBe("t");
  });

  it("never throws: an error means no token, no secret in the log, and a fresh lookup later", async () => {
    setEnv(APP);
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    let at = 1_000;
    const homeInstallation = vi.fn(async () => 5);
    const metadataToken = vi.fn(async () => {
      throw Object.assign(new Error("secret-detail"), { status: 401 });
    });
    expect(await getPublicReadToken({ homeInstallation, metadataToken, now: () => at })).toBeUndefined();
    expect(warn).toHaveBeenCalledTimes(1);
    expect(String(warn.mock.calls[0]![0])).toContain("401");
    expect(String(warn.mock.calls[0]![0])).not.toContain("secret-detail");
    at += RETRY_MS;
    expect(await getPublicReadToken({ homeInstallation, metadataToken: async () => "ok", now: () => at })).toBe("ok");
    expect(homeInstallation).toHaveBeenCalledTimes(2);
  });

  it("gives up after the time limit instead of holding up a check", async () => {
    setEnv(APP);
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const homeInstallation = () => new Promise<number>(() => {});
    expect(await getPublicReadToken({ homeInstallation, timeoutMs: 20 })).toBeUndefined();
  });
});
