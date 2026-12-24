import { describe, expect, it } from "vitest";
import { bodyText, readBodyLimited } from "./request";

const MB = 1024 * 1024;

/** A streamed upload with no Content-Length (chunked), counting how many chunks were pulled. */
function chunkedRequest(chunks: number, chunkSize: number, opts: { failAt?: number } = {}) {
  let pulled = 0;
  const body = new ReadableStream<Uint8Array>({
    pull(controller) {
      if (opts.failAt !== undefined && pulled === opts.failAt) {
        controller.error(new Error("client went away"));
        return;
      }
      if (pulled >= chunks) {
        controller.close();
        return;
      }
      pulled++;
      controller.enqueue(new Uint8Array(chunkSize).fill(97));
    },
  });
  const req = new Request("http://localhost:3000/api/x", { method: "POST", body, duplex: "half" } as RequestInit);
  return { req, pulled: () => pulled };
}

describe("readBodyLimited", () => {
  it("stops reading a chunked body as soon as it passes the limit", async () => {
    const { req, pulled } = chunkedRequest(64, MB);
    expect(req.headers.get("content-length")).toBeNull();
    const r = await readBodyLimited(req, MB);
    expect(r).toEqual({ ok: false, error: "too-large" });
    expect(pulled()).toBeLessThanOrEqual(3);
  });

  it("refuses a declared Content-Length over the limit without reading", async () => {
    const req = new Request("http://localhost:3000/api/x", { method: "POST", body: "x".repeat(100), headers: { "content-length": "100" } });
    expect(await readBodyLimited(req, 99)).toEqual({ ok: false, error: "too-large" });
  });

  it("returns small bodies whole, including multi-byte text", async () => {
    const req = new Request("http://localhost:3000/api/x", { method: "POST", body: '{"repo":"a/b","note":"caf\u00e9"}' });
    const r = await readBodyLimited(req, 1024);
    expect(r.ok).toBe(true);
    if (r.ok) expect(JSON.parse(bodyText(r.bytes))).toEqual({ repo: "a/b", note: "caf\u00e9" });
    const exact = await readBodyLimited(new Request("http://x/", { method: "POST", body: "abcd" }), 4);
    expect(exact.ok).toBe(true);
  });

  it("handles no body and broken uploads", async () => {
    const empty = await readBodyLimited(new Request("http://x/", { method: "POST" }), 10);
    expect(empty.ok && empty.bytes.byteLength).toBe(0);
    const { req } = chunkedRequest(5, 10, { failAt: 2 });
    expect(await readBodyLimited(req, 1000)).toEqual({ ok: false, error: "unreadable" });
  });

  it("keeps form posts readable after the limited read", async () => {
    const req = new Request("http://x/", {
      method: "POST",
      body: new URLSearchParams({ repo: "acme/app" }).toString(),
      headers: { "content-type": "application/x-www-form-urlencoded" },
    });
    const r = await readBodyLimited(req, 1024);
    if (!r.ok) throw new Error("expected ok");
    const form = await new Response(r.bytes, { headers: { "content-type": req.headers.get("content-type") ?? "" } }).formData();
    expect(form.get("repo")).toBe("acme/app");
  });
});
