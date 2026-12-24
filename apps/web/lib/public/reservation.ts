// The licence-keys reservation test. Owner: web-public.
// These are Breakdate's own promises, not vendor dates: build only if GOAL people reserve by
// DEADLINE, otherwise refund everyone. The $5 price lives in lib/site.ts (RESERVATION).
import { events, type BreakEvent } from "@breakdate/data";

export const RESERVATION_TEST = {
  goal: 10,
  deadline: "2027-01-25",
} as const;

/** Lemon Squeezy's shutdown, from the dataset (official source on the event). */
export function lemonSqueezyShutdown(): BreakEvent | undefined {
  return events.find((e) => e.provider === "lemon-squeezy" && e.kind === "service-shutdown");
}
