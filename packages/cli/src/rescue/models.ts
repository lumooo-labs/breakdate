// Fine-tuned model IDs, their base models, shutdown dates from the dataset, and official prices.
import { daysBetween } from "@breakdate/core";
import { events as allEvents, type BreakEvent } from "@breakdate/data";

/** "ft:gpt-4o-mini-2024-07-18:acme::abc123" -> "gpt-4o-mini-2024-07-18" */
export function fineTuneBase(id: string): string | undefined {
  if (!id.startsWith("ft:")) return undefined;
  const base = id.slice(3).split(":")[0];
  return base ? base : undefined;
}

export interface Shutdown {
  event: BreakEvent;
  date: string;
  daysLeft: number;
}

/**
 * Shutdown date for a model or fine-tune, from OpenAI events in the dataset. OpenAI: "Fine-tuned versions
 * of the models listed above follow the same shutdown schedule as their underlying base models."
 * Official entries win over tracker entries; then the earliest date.
 */
export function shutdownFor(modelId: string, today: string, events: BreakEvent[] = allEvents): Shutdown | undefined {
  const base = fineTuneBase(modelId) ?? modelId;
  const candidates = [base, base.replace(/-\d{4}-\d{2}-\d{2}$/, ""), base.replace(/-\d{4}$/, "")];
  for (const name of [...new Set(candidates)]) {
    const found = events
      .filter((e) => e.kind === "model-retirement" && e.provider === "openai" && e.models?.includes(name))
      .sort((a, b) => (a.confidence !== b.confidence ? (a.confidence === "official" ? -1 : 1) : a.date.localeCompare(b.date)));
    const e = found[0];
    if (e) return { event: e, date: e.date, daysLeft: daysBetween(today, e.date) };
  }
  return undefined;
}

/**
 * Fine-tuned model prices per 1M tokens, Standard tier, from OpenAI's pricing page:
 * https://developers.openai.com/api/docs/pricing (Fine-tuning table), read 2026-12-22.
 * A copy of the page as read is kept outside the repo (scratch folder of the build, file
 * openai-pricing-2026-12-22.md, sha256 6afeb283f6b6c552a91a5157be8b1c81dc9090d0f189e1f7ad8988fbf4917030).
 * Only these four bases are priced. Anything else shows a token estimate only.
 */
export const FINE_TUNE_PRICES_URL = "https://developers.openai.com/api/docs/pricing";
export const FINE_TUNE_PRICES_READ_ON = "2026-12-22";
export const FINE_TUNE_PRICES: Readonly<Record<string, { input: number; output: number }>> = {
  "gpt-4.1-2025-04-14": { input: 3.0, output: 12.0 },
  "gpt-4.1-mini-2025-04-14": { input: 0.8, output: 3.2 },
  "gpt-4o-2024-08-06": { input: 3.75, output: 15.0 },
  "gpt-4o-mini-2024-07-18": { input: 0.3, output: 1.2 },
};

export function fineTunePrice(modelId: string): { input: number; output: number } | undefined {
  const base = fineTuneBase(modelId);
  return base ? FINE_TUNE_PRICES[base] : undefined;
}
