import { describe, expect, it } from "vitest";
import { checkPermission } from "./intent";

const h = (o: Record<string, string>) => new Headers(o);

describe("checkPermission", () => {
  it("lets a person on this site, or a typed URL, start and refresh a check", () => {
    expect(checkPermission(h({ "sec-fetch-site": "same-origin", "sec-fetch-mode": "navigate", "sec-fetch-dest": "document" }))).toBe("full");
    expect(checkPermission(h({ "sec-fetch-site": "none", "sec-fetch-dest": "document" }))).toBe("full");
    // Client-side navigation in Next.js is a same-origin fetch.
    expect(checkPermission(h({ "sec-fetch-site": "same-origin", "sec-fetch-mode": "cors", "sec-fetch-dest": "empty" }))).toBe("full");
  });

  it("shows only stored results to requests that another site started", () => {
    // <img src="https://breakdate.dev/check/x/y?fresh=1"> on another site
    expect(checkPermission(h({ "sec-fetch-site": "cross-site", "sec-fetch-mode": "no-cors", "sec-fetch-dest": "image" }))).toBe("stored");
    // A link clicked on another site, a frame, an auto-submitted form
    expect(checkPermission(h({ "sec-fetch-site": "cross-site", "sec-fetch-mode": "navigate", "sec-fetch-dest": "document" }))).toBe("stored");
    expect(checkPermission(h({ "sec-fetch-site": "cross-site", "sec-fetch-dest": "iframe" }))).toBe("stored");
    expect(checkPermission(h({ "sec-fetch-site": "same-site", "sec-fetch-dest": "document" }))).toBe("stored");
    // Same origin but not a page load
    expect(checkPermission(h({ "sec-fetch-site": "same-origin", "sec-fetch-dest": "image" }))).toBe("stored");
  });

  it("never lets a prefetch or prerender start a check", () => {
    expect(checkPermission(h({ "sec-fetch-site": "same-origin", "sec-fetch-dest": "empty", "next-router-prefetch": "1" }))).toBe("stored");
    expect(checkPermission(h({ "sec-fetch-site": "none", "sec-fetch-dest": "document", "sec-purpose": "prefetch;prerender" }))).toBe("stored");
    expect(checkPermission(h({ purpose: "prefetch" }))).toBe("stored");
  });

  it("treats requests without Fetch Metadata as scripts: they may check, but not skip the cache", () => {
    expect(checkPermission(h({}))).toBe("cached");
    expect(checkPermission(h({ "user-agent": "curl/8" }))).toBe("cached");
  });
});
