import type { BreakEvent } from "./types.js";
import { openaiEvents } from "./events/openai.js";
import { anthropicEvents } from "./events/anthropic.js";
import { googleEvents } from "./events/google.js";
import { mistralEvents } from "./events/mistral.js";
import { awsBedrockEvents } from "./events/aws-bedrock.js";
import { azureOpenaiEvents } from "./events/azure-openai.js";
import { trackerEvents } from "./events/tracker.js";
import { servicesEvents } from "./events/services.js";
import { validateEvents } from "./validate.js";

export type { BreakEvent, DetectRule, EventKind, Confidence, Source } from "./types.js";
export { validateEvents } from "./validate.js";

/** Every event, sorted by date then id. Official entries win over tracker entries for the same model and provider. */
export const events: BreakEvent[] = [
  ...openaiEvents,
  ...anthropicEvents,
  ...googleEvents,
  ...mistralEvents,
  ...awsBedrockEvents,
  ...azureOpenaiEvents,
  ...trackerEvents,
  ...servicesEvents,
].sort((a, b) => (a.date === b.date ? a.id.localeCompare(b.id) : a.date.localeCompare(b.date)));

export function getEvent(id: string): BreakEvent | undefined {
  return events.find((e) => e.id === id);
}

/** Model events only. */
export function modelEvents(): BreakEvent[] {
  return events.filter((e) => e.kind === "model-retirement" && (e.models?.length ?? 0) > 0);
}

/** ISO date of the data snapshot. Update when events change. */
export const DATA_AS_OF = "2026-12-22";

const problems = validateEvents(events);
if (problems.length > 0) {
  throw new Error("Invalid @breakdate/data:\n" + problems.join("\n"));
}
