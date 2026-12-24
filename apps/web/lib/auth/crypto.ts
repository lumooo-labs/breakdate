// Small crypto helpers on node:crypto. Owner: web-scaffold.
// No secrets are read here: callers pass keys in, so every function is easy to test.
import { createCipheriv, createDecipheriv, createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";

const FORMAT = "v1";
const IV_BYTES = 12;
const TAG_BYTES = 16;

/**
 * Parse ENCRYPTION_KEY: 32 bytes written as 64 hex characters or as base64 / base64url.
 * Make one with: openssl rand -base64 32
 */
export function parseEncryptionKey(raw: string): Buffer {
  const s = raw.trim();
  let key: Buffer | undefined;
  if (/^[0-9a-f]{64}$/i.test(s)) key = Buffer.from(s, "hex");
  else if (/^[A-Za-z0-9+/_-]+={0,2}$/.test(s)) key = Buffer.from(s, "base64");
  if (!key || key.length !== 32) {
    throw new Error("ENCRYPTION_KEY must be 32 bytes: 64 hex characters or base64. Make one with: openssl rand -base64 32");
  }
  return key;
}

/**
 * AES-256-GCM. Output: "v1.<iv>.<ciphertext>.<tag>" in base64url. A new random IV every call.
 * `aad` binds the value to where it is stored (for example "user_tokens:<userId>:access"),
 * so a value copied to another row fails to decrypt.
 */
export function encrypt(plaintext: string, key: Buffer, aad?: string): string {
  const iv = randomBytes(IV_BYTES);
  const cipher = createCipheriv("aes-256-gcm", key, iv, { authTagLength: TAG_BYTES });
  if (aad !== undefined) cipher.setAAD(Buffer.from(aad, "utf8"));
  const ciphertext = Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  return [FORMAT, iv.toString("base64url"), ciphertext.toString("base64url"), tag.toString("base64url")].join(".");
}

/** Reverse of encrypt(). Throws if the key, the aad or any byte is wrong. */
export function decrypt(payload: string, key: Buffer, aad?: string): string {
  const parts = payload.split(".");
  if (parts.length !== 4 || parts[0] !== FORMAT) throw new Error("Unknown encrypted value format.");
  const iv = Buffer.from(parts[1]!, "base64url");
  const ciphertext = Buffer.from(parts[2]!, "base64url");
  const tag = Buffer.from(parts[3]!, "base64url");
  if (iv.length !== IV_BYTES || tag.length !== TAG_BYTES) throw new Error("Unknown encrypted value format.");
  const decipher = createDecipheriv("aes-256-gcm", key, iv, { authTagLength: TAG_BYTES });
  if (aad !== undefined) decipher.setAAD(Buffer.from(aad, "utf8"));
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString("utf8");
}

/** URL-safe random string with `bytes` bytes of entropy. */
export function randomToken(bytes = 32): string {
  return randomBytes(bytes).toString("base64url");
}

/** HMAC-SHA256 as base64url. */
export function hmac(key: string | Buffer, data: string): string {
  return createHmac("sha256", key).update(data, "utf8").digest("base64url");
}

/** SHA-256 as base64url. */
export function sha256(data: string): string {
  return createHash("sha256").update(data, "utf8").digest("base64url");
}

/** Constant-time string comparison (lengths are hidden by hashing first). */
export function safeEqual(a: string, b: string): boolean {
  const ha = createHash("sha256").update(a, "utf8").digest();
  const hb = createHash("sha256").update(b, "utf8").digest();
  return timingSafeEqual(ha, hb) && a.length === b.length;
}
