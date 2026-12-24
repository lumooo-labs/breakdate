// Typed, lazy access to environment variables. Owner: web-scaffold.
//
// - Nothing is read or checked at import time. The first call to env() parses process.env once.
// - Every variable is optional, so local development works with no .env file at all.
// - Empty strings count as "not set" (the .env.example file ships empty values).
// - A variable that is set but malformed throws only when that variable is read, with a message
//   that names the variable and never prints its value.
// - Server only. Client code reads NEXT_PUBLIC_SITE_URL through lib/site.ts instead.
import "server-only";
import { z } from "zod";

const emptyToUndefined = (v: unknown) => (typeof v === "string" && v.trim() === "" ? undefined : v);
const opt = <T extends z.ZodType>(schema: T) => z.preprocess(emptyToUndefined, schema.optional());
const str = (min = 1) => opt(z.string().trim().min(min));

const schema = {
  // Read it through siteUrl() in lib/site.ts, which also applies the default.
  NEXT_PUBLIC_SITE_URL: opt(
    z
      .string()
      .trim()
      .refine((v) => /^https?:\/\/[^\s/]+/i.test(v), "must start with http:// or https://")
      .transform((v) => v.replace(/\/+$/, "")),
  ),
  DATABASE_URL: opt(
    z
      .string()
      .trim()
      .refine((v) => /^postgres(ql)?:\/\//i.test(v), "must start with postgres:// or postgresql://"),
  ),
  SESSION_SECRET: str(32),
  ENCRYPTION_KEY: str(),
  GITHUB_APP_ID: opt(z.string().trim().regex(/^\d+$/, "must be the numeric App ID")),
  GITHUB_APP_SLUG: opt(z.string().trim().regex(/^[a-z0-9-]+$/i, "must be the App's URL slug")),
  GITHUB_APP_PRIVATE_KEY: opt(
    z
      .string()
      .transform((v) => v.replace(/\\n/g, "\n").trim())
      .refine((v) => v.includes("PRIVATE KEY"), "must be a PEM private key"),
  ),
  GITHUB_APP_CLIENT_ID: str(),
  GITHUB_APP_CLIENT_SECRET: str(),
  GITHUB_APP_WEBHOOK_SECRET: str(),
  GITHUB_PUBLIC_TOKEN: str(),
  STRIPE_SECRET_KEY: opt(z.string().trim().regex(/^(sk|rk)_(test|live)_/, "must be a Stripe secret or restricted key")),
  STRIPE_WEBHOOK_SECRET: opt(z.string().trim().regex(/^whsec_/, "must start with whsec_")),
  STRIPE_PRICE_CARE: opt(z.string().trim().regex(/^price_/, "must be a Stripe price id")),
  STRIPE_PRICE_AGENCY: opt(z.string().trim().regex(/^price_/, "must be a Stripe price id")),
  STRIPE_PRICE_FIXNOW: opt(z.string().trim().regex(/^price_/, "must be a Stripe price id")),
  STRIPE_PRICE_RESERVATION: opt(z.string().trim().regex(/^price_/, "must be a Stripe price id")),
  STRIPE_COUPON_FOUNDING: str(),
  RESEND_API_KEY: str(),
  EMAIL_FROM: str(),
  SUPPORT_EMAIL: opt(z.string().trim().email("must be an email address")),
  CRON_SECRET: str(16),
  /** "1": this server runs its own scheduled jobs (lib/cron/scheduler.ts). For Railway and Docker, not Vercel. */
  BREAKDATE_INTERNAL_CRON: str(),
  /**
   * Numeric GitHub user ids (not logins) that can see /app/admin. Logins can be renamed and then
   * registered by someone else; ids never change. Find yours at https://api.github.com/users/<login>.
   */
  ADMIN_GITHUB_IDS: z.preprocess(
    emptyToUndefined,
    z
      .string()
      .optional()
      .transform((v) =>
        (v ?? "")
          .split(",")
          .map((s) => s.trim())
          .filter(Boolean),
      )
      .refine((ids) => ids.every((id) => /^\d{1,15}$/.test(id)), "must be numeric GitHub user ids, not logins")
      .transform((ids) => ids.map(Number)),
  ),
  /**
   * How many reverse proxies that append to X-Forwarded-For sit in front of the app when it is not
   * on Railway or Vercel. The client address is that many entries from the right. Default 1. See lib/rate-limit.ts.
   */
  TRUSTED_PROXY_HOPS: opt(
    z
      .string()
      .trim()
      .regex(/^\d+$/, "must be a whole number")
      .transform(Number)
      .refine((n) => n >= 1 && n <= 10, "must be between 1 and 10"),
  ),
  /**
   * The registered company you contract with, and the country whose law governs the terms. Shown on
   * /terms and /privacy. Read them through legalDetails() in lib/public/legal.ts, which also treats
   * a value over 200 characters or with a line break as not set.
   */
  LEGAL_ENTITY_NAME: str(),
  LEGAL_COUNTRY: str(),
  /** "1" lets a production server use the local PGlite database when DATABASE_URL is empty. */
  BREAKDATE_ALLOW_PGLITE: z.preprocess(
    emptyToUndefined,
    z
      .string()
      .optional()
      .transform((v) => v !== undefined && /^(1|true|yes)$/i.test(v.trim())),
  ),
} as const;

type Schema = typeof schema;
export type EnvKey = keyof Schema;
export type Env = { readonly [K in EnvKey]: z.output<Schema[K]> };

/** Every variable the app reads. .env.example lists the same names. */
export const ENV_KEYS = Object.keys(schema) as EnvKey[];

export class EnvError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "EnvError";
  }
}

let cached: Env | undefined;

function build(source: Record<string, string | undefined>): Env {
  const out = {} as Record<EnvKey, unknown>;
  for (const key of ENV_KEYS) {
    const parsed = (schema[key] as z.ZodType).safeParse(source[key]);
    if (parsed.success) {
      Object.defineProperty(out, key, { value: parsed.data, enumerable: true });
    } else {
      const reason = parsed.error.issues[0]?.message ?? "invalid value";
      Object.defineProperty(out, key, {
        enumerable: true,
        get() {
          throw new EnvError(`${key} is set but invalid: ${reason}.`);
        },
      });
    }
  }
  return Object.freeze(out) as Env;
}

/** Parsed environment. Cached after the first call. */
export function env(): Env {
  cached ??= build(process.env);
  return cached;
}

/** The value of a variable, or an EnvError naming it when it is not set. */
export function requireEnv<K extends EnvKey>(key: K): NonNullable<Env[K]> {
  const value = env()[key];
  if (value === undefined || value === null || (Array.isArray(value) && value.length === 0)) {
    throw new EnvError(`${key} is not set. See apps/web/.env.example.`);
  }
  return value as NonNullable<Env[K]>;
}

/** Forget the cached parse. Tests call this after changing process.env. */
export function resetEnvCache(): void {
  cached = undefined;
}

export const isProduction = (): boolean => process.env.NODE_ENV === "production";
export const isTest = (): boolean => process.env.NODE_ENV === "test" || Boolean(process.env.VITEST);

function has(...keys: EnvKey[]): boolean {
  try {
    const e = env();
    return keys.every((k) => e[k] !== undefined);
  } catch {
    return false;
  }
}

/** Which optional integrations are configured. Each returns false rather than throwing. */
export const features = {
  database: () => has("DATABASE_URL"),
  /** Sign-in needs the OAuth client, and in production the session and encryption secrets too. */
  githubSignIn: () =>
    has("GITHUB_APP_CLIENT_ID", "GITHUB_APP_CLIENT_SECRET") &&
    (!isProduction() || has("SESSION_SECRET", "ENCRYPTION_KEY")),
  githubApp: () => has("GITHUB_APP_ID", "GITHUB_APP_PRIVATE_KEY"),
  githubWebhooks: () => has("GITHUB_APP_WEBHOOK_SECRET"),
  stripe: () => has("STRIPE_SECRET_KEY", "STRIPE_WEBHOOK_SECRET"),
  email: () => has("RESEND_API_KEY", "EMAIL_FROM"),
  cron: () => has("CRON_SECRET"),
};
