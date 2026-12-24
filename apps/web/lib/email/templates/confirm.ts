// Double opt-in email. Owner: web-alerts.
import { footerBlocks, renderEmail, siteHost, type Block, type Inline, type RenderedEmail } from "./render";

export interface ConfirmEmailInput {
  confirmUrl: string;
  /** Repos this confirmation turns on, "owner/name". */
  repos: readonly string[];
  /** True when it also turns on the weekly Switch List. */
  general: boolean;
  /** How long the link works. */
  validDays: number;
}

export function confirmEmail({ confirmUrl, repos, general, validDays }: ConfirmEmailInput): RenderedEmail {
  const items: Inline[][] = repos.map((repo) => [
    { strong: repo },
    ": an email 30, 7 and 1 day before its earliest break date, and one when a weekly check finds new lines that break.",
  ]);
  if (general) {
    items.push([
      { strong: "The Switch List" },
      ": every Monday, what AI models and developer services switch off in the next 7, 30 and 90 days, with sources.",
    ]);
  }
  const blocks: Block[] = [
    { kind: "h", text: "Confirm your email" },
    { kind: "p", parts: ["You asked Breakdate for these emails:"] },
    { kind: "list", items },
    { kind: "button", label: "Confirm", href: confirmUrl },
    {
      kind: "p",
      parts: [`The link works for ${validDays} days. If you did not ask for this, ignore this email. Nothing more will be sent.`],
    },
    ...footerBlocks({ reason: `You get this email because someone entered this address on ${siteHost()}.` }),
  ];
  return renderEmail({
    subject: "Confirm your Breakdate alerts",
    preheader: "Confirm to start your alerts. Ignore this email if it was not you.",
    blocks,
  });
}
