// Safe "return to" paths after sign-in. Owner: web-scaffold.
// Only same-site relative paths pass. Anything else falls back to the default.

export const DEFAULT_RETURN_TO = "/app";
const BASE = "https://return-to.invalid";

/**
 * Returns a path like "/app/projects/1?tab=x", or `fallback`.
 * Rejects: absolute URLs, protocol-relative ("//host"), backslashes, control characters,
 * paths that normalise to "//host" (for example "/.//host"), /api/auth/* (loops), and over-long input.
 */
export function safeReturnTo(input: string | null | undefined, fallback: string = DEFAULT_RETURN_TO): string {
  if (typeof input !== "string") return fallback;
  if (input.length === 0 || input.length > 2048) return fallback;
  if (!input.startsWith("/") || input.startsWith("//")) return fallback;
  if (input.includes("\\")) return fallback;
  // eslint-disable-next-line no-control-regex
  if (/[\u0000-\u001f\u007f]/.test(input)) return fallback;
  let url: URL;
  try {
    url = new URL(input, BASE);
  } catch {
    return fallback;
  }
  if (url.origin !== BASE) return fallback;
  const path = url.pathname + url.search + url.hash;
  if (!path.startsWith("/") || path.startsWith("//") || path.startsWith("/\\")) return fallback;
  if (url.pathname === "/api/auth" || url.pathname.startsWith("/api/auth/")) return fallback;
  return path;
}
