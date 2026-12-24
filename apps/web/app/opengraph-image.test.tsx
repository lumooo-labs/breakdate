import { describe, expect, it } from "vitest";
import OpengraphImage, { alt, contentType, size } from "./opengraph-image";

describe("opengraph image", () => {
  it("renders a 1200 by 630 PNG", async () => {
    expect(size).toEqual({ width: 1200, height: 630 });
    expect(contentType).toBe("image/png");
    expect(alt).toBe("Breakdate: Know your break date. Fix it first.");
    const res = await OpengraphImage();
    const buf = new Uint8Array(await res.arrayBuffer());
    expect(Array.from(buf.slice(0, 8))).toEqual([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    // IHDR width and height, big-endian, at bytes 16 to 23.
    const view = new DataView(buf.buffer, buf.byteOffset);
    expect(view.getUint32(16)).toBe(1200);
    expect(view.getUint32(20)).toBe(630);
  }, 30_000);
});
