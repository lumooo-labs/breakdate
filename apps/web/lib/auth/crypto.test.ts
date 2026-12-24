import { randomBytes } from "node:crypto";
import { describe, expect, it } from "vitest";
import { decrypt, encrypt, hmac, parseEncryptionKey, randomToken, safeEqual } from "./crypto";

const key = randomBytes(32);

describe("encrypt / decrypt (AES-256-GCM)", () => {
  it("round-trips text, including empty and non-ASCII strings", () => {
    for (const plain of ["gho_exampletoken123", "", "ünïcødé ✓", "x".repeat(10_000)]) {
      expect(decrypt(encrypt(plain, key), key)).toBe(plain);
    }
  });

  it("uses a new IV every time", () => {
    const a = encrypt("same", key);
    const b = encrypt("same", key);
    expect(a).not.toBe(b);
    expect(a.split(".")[1]).not.toBe(b.split(".")[1]);
  });

  it("does not contain the plaintext", () => {
    expect(encrypt("ghu_secret_value", key)).not.toContain("ghu_secret_value");
  });

  it("fails with the wrong key", () => {
    expect(() => decrypt(encrypt("t", key), randomBytes(32))).toThrow();
  });

  it("fails when any part is changed", () => {
    const payload = encrypt("token", key);
    const parts = payload.split(".");
    for (const i of [1, 2, 3]) {
      const bytes = Buffer.from(parts[i]!, "base64url");
      bytes[0] = (bytes[0] ?? 0) ^ 0xff;
      const tampered = [...parts];
      tampered[i] = bytes.toString("base64url");
      expect(() => decrypt(tampered.join("."), key)).toThrow();
    }
    expect(() => decrypt("v2." + parts.slice(1).join("."), key)).toThrow();
    expect(() => decrypt("not-a-payload", key)).toThrow();
  });

  it("binds the value to its context with additional data", () => {
    const payload = encrypt("token", key, "user_tokens:user-a:access");
    expect(decrypt(payload, key, "user_tokens:user-a:access")).toBe("token");
    expect(() => decrypt(payload, key, "user_tokens:user-b:access")).toThrow();
    expect(() => decrypt(payload, key)).toThrow();
  });
});

describe("parseEncryptionKey", () => {
  it("accepts 64 hex characters, base64 and base64url", () => {
    const raw = randomBytes(32);
    expect(parseEncryptionKey(raw.toString("hex")).equals(raw)).toBe(true);
    expect(parseEncryptionKey(raw.toString("base64")).equals(raw)).toBe(true);
    expect(parseEncryptionKey(` ${raw.toString("base64url")} `).equals(raw)).toBe(true);
  });

  it("rejects keys that are not 32 bytes", () => {
    expect(() => parseEncryptionKey(randomBytes(16).toString("base64"))).toThrow(/32 bytes/);
    expect(() => parseEncryptionKey("not a key!")).toThrow(/32 bytes/);
    expect(() => parseEncryptionKey("")).toThrow(/32 bytes/);
  });
});

describe("small helpers", () => {
  it("randomToken is URL safe and unique", () => {
    const a = randomToken();
    expect(a).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(randomToken()).not.toBe(a);
  });

  it("safeEqual compares exactly", () => {
    expect(safeEqual("abc", "abc")).toBe(true);
    expect(safeEqual("abc", "abd")).toBe(false);
    expect(safeEqual("abc", "abcd")).toBe(false);
    expect(safeEqual("", "")).toBe(true);
  });

  it("hmac depends on key and data", () => {
    expect(hmac("k", "d")).toBe(hmac("k", "d"));
    expect(hmac("k", "d")).not.toBe(hmac("k2", "d"));
    expect(hmac("k", "d")).not.toBe(hmac("k", "d2"));
  });
});
