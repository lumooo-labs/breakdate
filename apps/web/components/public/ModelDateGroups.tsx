// Model IDs grouped by date, then by provider, for /models. Each ID links to its page, which has the
// replacement, what breaks, the fix and every source. Shapes the rows on the server and hands the
// compact result to the client list renderer (see DateLists.tsx for why). Owner: web-weight.
import { ModelDayList } from "./DateLists";
import { modelDays, type ModelRow } from "./date-list-data";

export type { ModelRow } from "./date-list-data";

export function ModelDateGroups({ rows, today, showDays }: { rows: readonly ModelRow[]; today: string; showDays: boolean }) {
  return <ModelDayList {...modelDays(rows, today, showDays)} />;
}
