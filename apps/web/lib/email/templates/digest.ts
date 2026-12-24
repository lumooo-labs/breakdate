// The weekly Switch List email. Owner: web-alerts.
import { formatDate } from "@breakdate/core";
import type { Digest, DigestEntry } from "@/lib/alerts/digest";
import { absoluteUrl } from "@/lib/site";
import { footerBlocks, httpUrl, plural, renderEmail, type Block, type Inline, type RenderedEmail } from "./render";

function daysText(days: number): string {
  if (days === 0) return "today";
  return `${plural(days, "day")} left`;
}

function entryItem(e: DigestEntry): Inline[] {
  const parts: Inline[] = [
    { strong: formatDate(e.date) },
    ` (${daysText(e.daysLeft)}). ${e.label}. `,
    e.confidence === "official" ? "Official." : "Reported, check vendor.",
  ];
  const href = httpUrl(e.sourceUrl);
  if (href) parts.push(" ", { text: "Source", href });
  return parts;
}

export function digestSubject(digest: Digest): string {
  return `The Switch List, week of ${formatDate(digest.weekOf)}: ${plural(digest.next30, "change")} in the next 30 days`;
}

export function digestEmail(digest: Digest, unsubscribeUrl: string): RenderedEmail {
  const calendar = absoluteUrl("/calendar");
  const check = absoluteUrl("/check");
  const blocks: Block[] = [
    { kind: "h", text: "The Switch List" },
    {
      kind: "p",
      parts: [
        `Week of ${formatDate(digest.weekOf)}. What switches off soon in AI models and developer services. Days left are counted from ${formatDate(digest.today)}. Data as of ${formatDate(digest.dataAsOf)}.`,
      ],
    },
  ];

  if (digest.openai.length > 0) {
    blocks.push({ kind: "h", text: "Next OpenAI dates" });
    blocks.push({ kind: "list", items: digest.openai.map(entryItem) });
  }

  for (const s of digest.sections) {
    blocks.push({ kind: "h", text: `${s.title}: ${plural(s.total, "entry", "entries")}` });
    if (s.entries.length === 0) {
      blocks.push({ kind: "p", parts: ["Nothing in this window."] });
      continue;
    }
    blocks.push({ kind: "list", items: s.entries.map(entryItem) });
    if (s.total > s.entries.length) {
      blocks.push({ kind: "p", parts: [`And ${s.total - s.entries.length} more on the calendar: `, { text: calendar, href: calendar }] });
    }
  }

  blocks.push({
    kind: "p",
    parts: ["Check your own code: run ", { code: "npx breakdate check" }, ", or paste a public repo at ", { text: check, href: check }, "."],
  });
  blocks.push(
    ...footerBlocks({
      reason: "You get this email because you signed up for the weekly Switch List.",
      unsubscribe: { label: "Stop the weekly Switch List", href: unsubscribeUrl },
    }),
  );

  const first = digest.openai[0] ?? digest.sections.find((s) => s.entries.length > 0)?.entries[0];
  const preheader = first
    ? `Next: ${formatDate(first.date)}, ${daysText(first.daysLeft)}${first.confidence === "official" ? "" : ", reported, check vendor"}. ${first.label}.`
    : undefined;
  return renderEmail({ subject: digestSubject(digest), preheader, blocks });
}
