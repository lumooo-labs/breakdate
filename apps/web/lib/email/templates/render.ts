// A tiny block model that renders one email as plain text and as simple HTML from the same input,
// so both versions always say the same thing. Owner: web-alerts.
//
// Every dynamic string is HTML-escaped. Links render only for http(s) URLs. Email clients do not
// support CSS variables or stylesheets, so the HTML uses inline styles with a few fixed colours.
import { PLANS, SITE, absoluteUrl, siteUrl } from "@/lib/site";

export type Inline = string | { text: string; href: string } | { strong: string } | { code: string };

export type Block =
  | { kind: "h"; text: string }
  | { kind: "p"; parts: Inline[] }
  | { kind: "list"; items: Inline[][] }
  | { kind: "button"; label: string; href: string }
  | { kind: "small"; parts: Inline[] }
  | { kind: "rule" };

export interface RenderedEmail {
  subject: string;
  text: string;
  html: string;
}

const ESCAPES: Record<string, string> = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };

export function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (c) => ESCAPES[c] ?? c);
}

/** The URL if it is an absolute http(s) URL, else undefined. */
export function httpUrl(value: string | undefined | null): string | undefined {
  if (!value) return undefined;
  try {
    const url = new URL(value);
    return url.protocol === "https:" || url.protocol === "http:" ? url.toString() : undefined;
  } catch {
    return undefined;
  }
}

function inlineText(part: Inline): string {
  if (typeof part === "string") return part;
  if ("strong" in part) return part.strong;
  if ("code" in part) return part.code;
  const href = httpUrl(part.href);
  if (!href) return part.text;
  const bare = href.replace(/^https?:\/\//, "").replace(/\/$/, "");
  if (part.text === part.href || part.text === href || part.text === bare) return part.href.trim();
  return `${part.text} (${href})`;
}

const C = {
  text: "#1c1b19",
  muted: "#57544e",
  link: "#1d4f91",
  rule: "#dcd8cf",
  code: "#f1efe9",
  button: "#1c1b19",
  onButton: "#ffffff",
};

function inlineHtml(part: Inline): string {
  if (typeof part === "string") return escapeHtml(part);
  if ("strong" in part) return `<strong>${escapeHtml(part.strong)}</strong>`;
  if ("code" in part) {
    return `<code style="font-family:ui-monospace,Menlo,Consolas,monospace;font-size:14px;background:${C.code};padding:1px 4px;border-radius:2px">${escapeHtml(part.code)}</code>`;
  }
  const href = httpUrl(part.href);
  if (!href) return escapeHtml(part.text);
  return `<a href="${escapeHtml(href)}" style="color:${C.link};text-decoration:underline">${escapeHtml(part.text)}</a>`;
}

const join = (parts: Inline[], fn: (p: Inline) => string) => parts.map(fn).join("");

export function renderText(blocks: readonly Block[]): string {
  const out: string[] = [];
  for (const b of blocks) {
    switch (b.kind) {
      case "h":
        // Underlined rather than upper-cased, so repo names keep their spelling.
        out.push(`${b.text}\n${"=".repeat(Math.min(b.text.length, 60))}`);
        break;
      case "p":
      case "small":
        out.push(join(b.parts, inlineText));
        break;
      case "list":
        out.push(b.items.map((item) => `- ${join(item, inlineText)}`).join("\n"));
        break;
      case "button": {
        const href = httpUrl(b.href);
        out.push(href ? `${b.label}: ${href}` : b.label);
        break;
      }
      case "rule":
        out.push("--------");
        break;
    }
  }
  return out.join("\n\n") + "\n";
}

export function renderHtml(blocks: readonly Block[], opts: { title: string; preheader?: string }): string {
  const body: string[] = [];
  for (const b of blocks) {
    switch (b.kind) {
      case "h":
        body.push(
          `<h2 style="font-family:Georgia,'Times New Roman',serif;font-size:21px;line-height:1.3;font-weight:600;margin:28px 0 8px">${escapeHtml(b.text)}</h2>`,
        );
        break;
      case "p":
        body.push(`<p style="margin:0 0 16px">${join(b.parts, inlineHtml)}</p>`);
        break;
      case "small":
        body.push(`<p style="margin:0 0 10px;font-size:13px;line-height:1.5;color:${C.muted}">${join(b.parts, inlineHtml)}</p>`);
        break;
      case "list":
        body.push(
          `<ul style="margin:0 0 16px;padding-left:20px">${b.items.map((item) => `<li style="margin:0 0 8px">${join(item, inlineHtml)}</li>`).join("")}</ul>`,
        );
        break;
      case "button": {
        const href = httpUrl(b.href);
        if (!href) {
          body.push(`<p style="margin:0 0 16px">${escapeHtml(b.label)}</p>`);
          break;
        }
        body.push(
          `<p style="margin:8px 0 12px"><a href="${escapeHtml(href)}" style="display:inline-block;background:${C.button};color:${C.onButton};text-decoration:none;font-weight:600;padding:12px 22px;border-radius:4px">${escapeHtml(b.label)}</a></p>`,
          `<p style="margin:0 0 16px;font-size:13px;color:${C.muted}">Or open this link: <a href="${escapeHtml(href)}" style="color:${C.link};word-break:break-all">${escapeHtml(href)}</a></p>`,
        );
        break;
      }
      case "rule":
        body.push(`<hr style="border:0;border-top:1px solid ${C.rule};margin:28px 0 16px">`);
        break;
    }
  }
  const pre = opts.preheader
    ? `<div style="display:none;max-height:0;overflow:hidden;opacity:0">${escapeHtml(opts.preheader)}</div>`
    : "";
  return [
    "<!DOCTYPE html>",
    '<html lang="en">',
    '<head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">',
    `<title>${escapeHtml(opts.title)}</title></head>`,
    `<body style="margin:0;padding:0;background:#ffffff">`,
    pre,
    `<div style="max-width:600px;margin:0 auto;padding:24px 20px;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;font-size:16px;line-height:1.55;color:${C.text}">`,
    body.join("\n"),
    "</div>",
    "</body></html>",
  ].join("\n");
}

export function renderEmail(input: { subject: string; preheader?: string; blocks: readonly Block[] }): RenderedEmail {
  return {
    subject: input.subject,
    text: renderText(input.blocks),
    html: renderHtml(input.blocks, { title: input.subject, preheader: input.preheader }),
  };
}

/** "breakdate.dev" */
export function siteHost(): string {
  try {
    return new URL(siteUrl()).host;
  } catch {
    return "breakdate.dev";
  }
}

export interface FooterInput {
  /** Why this person gets the email, one sentence. */
  reason: string;
  /** Unsubscribe link for this email. Omit for confirm emails. */
  unsubscribe?: { label: string; href: string };
}

/**
 * The same footer on every email: one line about the dashboard (the only marketing allowed),
 * why they get it, the unsubscribe link and who sends it.
 */
export function footerBlocks({ reason, unsubscribe }: FooterInput): Block[] {
  const pricing = absoluteUrl("/pricing");
  const blocks: Block[] = [
    { kind: "rule" },
    {
      kind: "small",
      parts: [
        `Look after many projects? The ${SITE.name} dashboard watches them in one place, free for up to ${PLANS.free.projects} public repos: `,
        { text: pricing, href: pricing },
      ],
    },
    { kind: "small", parts: [reason] },
  ];
  if (unsubscribe) blocks.push({ kind: "small", parts: [{ text: unsubscribe.label, href: unsubscribe.href }] });
  blocks.push({ kind: "small", parts: [`${SITE.name}, made by ${SITE.maker}. `, { text: siteHost(), href: siteUrl() }] });
  return blocks;
}

/** "1 line", "3 lines" */
export function plural(n: number, one: string, many = `${one}s`): string {
  return `${n} ${n === 1 ? one : many}`;
}

/** "a", "a and b", "a, b and c" */
export function listJoin(items: readonly string[]): string {
  if (items.length <= 1) return items[0] ?? "";
  return `${items.slice(0, -1).join(", ")} and ${items[items.length - 1]}`;
}
