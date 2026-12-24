// @breakdate/core: find the lines that break when AI models shut down, and fix the safe cases.
// Pure TypeScript: no filesystem, no network, no clock.
export type * from "./contract.js";
export { readWithoutDocs, scan } from "./scan.js";
export { planFixes } from "./fix.js";
export { applyEdits } from "./edits.js";
export { groupFindings } from "./group.js";
export { unifiedDiff } from "./diff.js";
export { daysBetween, formatDate } from "./dates.js";
export {
  BINARY_SNIFF_CHARS,
  binaryExtension,
  classifyPath,
  readOrder,
  DEFAULT_IGNORES,
  LOCKFILES,
  MAX_FILE_CHARS,
  matchesIgnore,
  skipReason,
  type SkipReason,
} from "./paths.js";
export {
  LUNA_RULE,
  LUNA_MODEL,
  LUNA_DOCS_URL,
  LUNA_EFFORTS,
  AZURE_RETIREMENTS_URL,
  NON_REASONING_SOURCE,
  OVERRIDE_RULES,
  SDK_MIN,
  RULE,
  STEP,
  addsEffortNone,
} from "./rules.js";
