// Note to the site owner when the site-wide cap on confirm emails is reached. Owner: web-alerts.
// Goes to SUPPORT_EMAIL at most once per cap window. Holds counts only, never an address.
import { renderEmail, siteHost, type RenderedEmail } from "./render";

export interface CapNoticeInput {
  window: "hour" | "day";
  /** The cap that was reached. */
  limit: number;
}

export function capNoticeEmail({ window, limit }: CapNoticeInput): RenderedEmail {
  const span = window === "hour" ? "the last hour" : "the last 24 hours";
  const constant = window === "hour" ? "CONFIRM_CAP_PER_HOUR" : "CONFIRM_CAP_PER_DAY";
  return renderEmail({
    subject: `Breakdate sign-ups paused: ${limit} confirm emails in ${span}`,
    blocks: [
      { kind: "h", text: "Sign-ups are paused" },
      {
        kind: "p",
        parts: [
          `${siteHost()} sent ${limit} confirm emails in ${span}, the most it allows. New sign-ups get "try again in an hour" until the count drops. Alert emails to confirmed addresses are not affected.`,
        ],
      },
      {
        kind: "p",
        parts: [
          "A launch or a link from a busy site can cause this. If neither happened, someone may be signing up addresses that did not ask. Look at the logs for POST /api/alerts/subscribe.",
        ],
      },
      { kind: "p", parts: ["To change the limit, edit ", { code: constant }, " in apps/web/lib/alerts/subscribe.ts."] },
      { kind: "small", parts: ["This note goes out at most once per " + window + "."] },
    ],
  });
}
