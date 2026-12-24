// Helpers for counting and ordering lines. A line can carry more than one finding (a serverless.yml line with
// two Lambda events, a table row with three models), so "N lines break" counts distinct file:line pairs.
import type { FileContext } from "@breakdate/core";

export interface Located {
  file: string;
  line: number;
  displayFile?: string;
  context?: FileContext;
}

/** "path:line", with the display path when there is one. */
export function lineKey(f: Located): string {
  return `${f.displayFile ?? f.file}:${f.line}`;
}

/** Number of distinct file:line pairs. */
export function countLines(findings: readonly Located[]): number {
  const seen = new Set<string>();
  for (const f of findings) seen.add(lineKey(f));
  return seen.size;
}

/** Code first, then config and env files, notebooks, docs, and tests last. */
export const CONTEXT_RANK: Record<FileContext, number> = { code: 0, config: 1, env: 1, notebook: 2, docs: 3, test: 4 };

export function contextRank(c: FileContext | undefined): number {
  return c === undefined ? 5 : CONTEXT_RANK[c];
}

/** Order by context rank, then path, then line. */
export function byContextThenPlace(a: Located, b: Located): number {
  const r = contextRank(a.context) - contextRank(b.context);
  if (r) return r;
  const fa = a.displayFile ?? a.file;
  const fb = b.displayFile ?? b.file;
  if (fa !== fb) return fa < fb ? -1 : 1;
  return a.line - b.line;
}
