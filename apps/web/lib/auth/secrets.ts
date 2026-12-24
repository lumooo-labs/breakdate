// Session and encryption secrets. Owner: web-scaffold.
// Production: SESSION_SECRET and ENCRYPTION_KEY must be set, or sign-in fails with a clear error.
// Development and tests: if unset, a random value is made per process, so sessions and stored
// tokens stop working after a restart. Set both in .env.local to keep them.
import "server-only";
import { randomBytes } from "node:crypto";
import { EnvError, env, isProduction, isTest } from "@/lib/env";
import { parseEncryptionKey } from "./crypto";

const store = globalThis as typeof globalThis & {
  __breakdateDevSecrets?: { session: string; key: Buffer; warned: Set<string> };
};

function dev() {
  store.__breakdateDevSecrets ??= {
    session: randomBytes(32).toString("base64url"),
    key: randomBytes(32),
    warned: new Set(),
  };
  return store.__breakdateDevSecrets;
}

function warnOnce(name: string) {
  const d = dev();
  if (isTest() || d.warned.has(name)) return;
  d.warned.add(name);
  console.warn(`[breakdate] ${name} is not set. Using a random value until this process stops.`);
}

/** Secret for signing session and sign-in state cookies (HS256). */
export function sessionSecret(): string {
  const value = env().SESSION_SECRET;
  if (value) return value;
  if (isProduction()) throw new EnvError("SESSION_SECRET is not set. Make one with: openssl rand -base64 32");
  warnOnce("SESSION_SECRET");
  return dev().session;
}

/** 32-byte key for AES-256-GCM token encryption. */
export function encryptionKey(): Buffer {
  const value = env().ENCRYPTION_KEY;
  if (value) return parseEncryptionKey(value);
  if (isProduction()) throw new EnvError("ENCRYPTION_KEY is not set. Make one with: openssl rand -base64 32");
  warnOnce("ENCRYPTION_KEY");
  return dev().key;
}
