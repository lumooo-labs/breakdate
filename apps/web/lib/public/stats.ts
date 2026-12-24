// Counts taken from the dataset for public copy. Real numbers only. Owner: web-public.
import type { BreakEvent } from "@breakdate/data";
import { addDays } from "./dates";

/** Official model shutdowns from today through the next `days` days. */
export function officialModelShutdowns(list: readonly BreakEvent[], today: string, days = 365): number {
  const end = addDays(today, days);
  return list.filter((e) => e.kind === "model-retirement" && e.confidence === "official" && e.date >= today && e.date <= end).length;
}

/** Distinct providers with an official model shutdown in the same window. */
export function providersWithShutdowns(list: readonly BreakEvent[], today: string, days = 365): number {
  const end = addDays(today, days);
  return new Set(
    list.filter((e) => e.kind === "model-retirement" && e.confidence === "official" && e.date >= today && e.date <= end).map((e) => e.provider),
  ).size;
}
