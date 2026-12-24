// Who sent a request for a result page, from the browser's Fetch Metadata headers. Owner: web-checker.
//
// A result page (/check/owner/name) can start a check, which spends the GitHub lookup and scan
// budgets that everyone shares. Any other site could embed <img src="https://breakdate.dev/check/x/y">
// and make its visitors' browsers spend them. Browsers mark such requests "Sec-Fetch-Site: cross-site",
// so they get the stored result only. Safe in client and server code: no imports.
//
//   "full"   A person on this site (same-origin) or a typed URL or bookmark (none). May start a check
//            and may skip the lookup cache (?fresh=1).
//   "cached" No Fetch Metadata at all: scripts, crawlers, very old browsers. May start a check, but
//            ?fresh=1 is ignored, so a crawled link never skips the cache. Scripts should use the API.
//   "stored" Sent by another site (a link, an image, a frame or a form there), or a prefetch.
//            Shows the stored result, or a button to start the first check, and spends nothing.
export type CheckPermission = "full" | "cached" | "stored";

/** Destinations of a page load: a document, or a client-side navigation fetch (Next.js uses fetch). */
const PAGE_DESTS = new Set(["document", "empty"]);

/** Prefetches and prerenders (Next.js router, browser speculation) never start a check. */
function isPrefetch(headers: Headers): boolean {
  if (headers.has("next-router-prefetch")) return true;
  const purpose = `${headers.get("sec-purpose") ?? ""} ${headers.get("purpose") ?? ""}`.toLowerCase();
  return purpose.includes("prefetch") || purpose.includes("prerender");
}

export function checkPermission(headers: Headers): CheckPermission {
  if (isPrefetch(headers)) return "stored";
  const site = headers.get("sec-fetch-site")?.trim().toLowerCase();
  if (!site) return "cached";
  if (site !== "same-origin" && site !== "none") return "stored";
  const dest = headers.get("sec-fetch-dest")?.trim().toLowerCase();
  return !dest || PAGE_DESTS.has(dest) ? "full" : "stored";
}
