// Links that go into alert emails. Owner: web-alerts.
import { absoluteUrl } from "@/lib/site";

const q = (token: string) => encodeURIComponent(token);

/** The confirm page. GET shows what the sign-up covers and a Confirm button; only the button (POST) confirms. */
export function confirmUrl(token: string): string {
  return absoluteUrl(`/alerts/confirm?token=${q(token)}`);
}

/** The unsubscribe page linked in the email body. It shows one button; GET never unsubscribes. */
export function unsubscribePageUrl(token: string): string {
  return absoluteUrl(`/alerts/unsubscribe?token=${q(token)}`);
}

/** The RFC 8058 one-click endpoint for the List-Unsubscribe header (POST unsubscribes at once). */
export function oneClickUnsubscribeUrl(token: string): string {
  return absoluteUrl(`/api/alerts/unsubscribe?token=${q(token)}`);
}

/** "/check?repo=owner/name", with the slash kept readable. */
export function checkPath(repo: string): string {
  return `/check?repo=${encodeURIComponent(repo).replace(/%2F/gi, "/")}`;
}

/** The public check page for a repo, as an absolute URL for emails. */
export function checkUrl(repo: string): string {
  return absoluteUrl(checkPath(repo));
}

/** List-Unsubscribe headers for one-click unsubscribe in mail apps (RFC 2369 and RFC 8058). */
export function listUnsubscribeHeaders(token: string): Record<string, string> {
  return {
    "List-Unsubscribe": `<${oneClickUnsubscribeUrl(token)}>`,
    "List-Unsubscribe-Post": "List-Unsubscribe=One-Click",
  };
}
