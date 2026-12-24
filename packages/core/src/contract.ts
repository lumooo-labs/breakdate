// Public API contract for @breakdate/core. Implementations live in other files and
// are re-exported from index.ts. Keep this file types-only.
import type { BreakEvent } from "@breakdate/data";
export type { BreakEvent } from "@breakdate/data";

export interface VirtualFile {
  /** POSIX path relative to the project root, e.g. "src/chat.py" */
  path: string;
  content: string;
}

export type FileContext = "code" | "config" | "env" | "docs" | "test" | "notebook";

/** breaks: stops working on the date. changes: still runs but behaviour or price changes. info: worth knowing. */
export type Severity = "breaks" | "changes" | "info";

export interface Finding {
  /** e.g. "model-id", "fine-tune-id", "param-temperature-with-reasoning", "chat-tools-needs-effort-none" */
  ruleId: string;
  eventId: string;
  file: string;
  /** 1-based */
  line: number;
  /** 1-based, inclusive start column of the match */
  column: number;
  /** exact text matched, e.g. "gpt-4o-mini" */
  match: string;
  model?: string;
  /** ISO date the thing breaks */
  date: string;
  /** whole days from options.today to date; negative if already past */
  daysLeft: number;
  severity: Severity;
  context: FileContext;
  /** Plain English, one sentence */
  message: string;
  replacement?: string;
  fixable: boolean;
  fineTune?: boolean;
  confidence: "official" | "tracker";
  /**
   * A retiring model is named here, but nothing shows it is used: no call to a provider in the file, no model call
   * around it. Severity is "info". Show these apart from other notes, as lines for a person to check.
   */
  check?: true;
  /** Optional link that explains the finding: the event's first source, or the migration guide for parameter risks. */
  docsUrl?: string;
}

export interface ScanOptions {
  /** ISO date treated as today. Required: core never reads the clock. */
  today: string;
  /** Events to check against. Defaults to the bundled dataset. */
  events?: BreakEvent[];
  /** Only report events whose date is within this many days (past events always reported). */
  withinDays?: number;
  /** Include Markdown/text docs (default false). */
  includeDocs?: boolean;
  /** Extra glob-like path prefixes to skip. */
  ignore?: string[];
}

export interface ScanResult {
  findings: Finding[];
  filesScanned: number;
  filesSkipped: number;
  /** earliest breaking date among findings with severity "breaks", with that event's confidence ("tracker" dates are reported, check vendor) */
  earliest?: { date: string; daysLeft: number; eventId: string; confidence?: "official" | "tracker" };
  /** counts by eventId */
  byEvent: Record<string, number>;
}

export interface TextEdit {
  file: string;
  /** 0-based character offsets into the original content, end exclusive */
  start: number;
  end: number;
  newText: string;
  /** rule that produced it, for explaining the diff */
  ruleId: string;
}

export interface ManualStep {
  file: string;
  line: number;
  message: string;
  docsUrl?: string;
  ruleId: string;
}

export interface FixPlan {
  edits: TextEdit[];
  manual: ManualStep[];
}

export interface FixOptions {
  today: string;
  events?: BreakEvent[];
  /** Override the replacement model, e.g. "gpt-6.1-terra". Must be a known replacement or an explicit choice. */
  replacementOverride?: string;
  /**
   * Also change model IDs where Breakdate cannot set reasoning effort at the call: env files, config,
   * framework settings and constants with no call in sight. Off by default: gpt-6-luna then runs at its
   * default effort "medium", which rejects temperature, top_p, logprobs and Chat Completions tools set
   * anywhere else. When on, each such change comes with a manual step to set the effort.
   */
  swapModelOnly?: boolean;
}

/** The findings of one event, for display. */
export interface FindingGroup {
  eventId: string;
  /** ISO date the event breaks or changes */
  date: string;
  /** whole days from today to date, as on the findings */
  daysLeft: number;
  confidence: "official" | "tracker";
  /** in file, line and column order */
  findings: Finding[];
  total: number;
  /** findings with severity "breaks" */
  breaking: number;
  /** findings Breakdate can fix */
  fixable: number;
}

export type ScanFn = (files: VirtualFile[], options: ScanOptions) => ScanResult;
export type PlanFixesFn = (files: VirtualFile[], result: ScanResult, options: FixOptions) => FixPlan;
export type ApplyEditsFn = (files: VirtualFile[], edits: TextEdit[]) => VirtualFile[];
/** Unified diff text for display */
export type DiffFn = (before: VirtualFile[], after: VirtualFile[]) => string;
export type GroupFindingsFn = (findings: readonly Finding[]) => FindingGroup[];
