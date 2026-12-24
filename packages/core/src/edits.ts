import type { TextEdit, VirtualFile } from "./contract.js";

function sameEdit(a: TextEdit, b: TextEdit): boolean {
  return a.start === b.start && a.end === b.end && a.newText === b.newText;
}

/** Edits that conflict: overlapping ranges, two inserts at one spot, or an insert strictly inside a replaced range. */
export function editsOverlap(a: TextEdit, b: TextEdit): boolean {
  if (a.file !== b.file) return false;
  if (sameEdit(a, b)) return false;
  const aEmpty = a.start === a.end;
  const bEmpty = b.start === b.end;
  if (aEmpty && bEmpty) return a.start === b.start;
  if (aEmpty) return a.start > b.start && a.start < b.end;
  if (bEmpty) return b.start > a.start && b.start < a.end;
  return a.start < b.end && b.start < a.end;
}

/**
 * Apply edits and return new file contents. Offsets refer to the original content.
 * Identical duplicate edits are applied once. Overlapping edits throw.
 */
export function applyEdits(files: VirtualFile[], edits: TextEdit[]): VirtualFile[] {
  const byFile = new Map<string, TextEdit[]>();
  const seen = new Set<string>();
  for (const e of edits) {
    const key = `${e.file}\u0000${e.start}\u0000${e.end}\u0000${e.newText}`;
    if (seen.has(key)) continue;
    seen.add(key);
    let list = byFile.get(e.file);
    if (!list) byFile.set(e.file, (list = []));
    list.push(e);
  }
  const known = new Set(files.map((f) => f.path));
  for (const path of byFile.keys()) {
    if (!known.has(path)) throw new Error(`applyEdits: no file named ${path}`);
  }
  return files.map((f) => {
    const list = byFile.get(f.path);
    if (!list || list.length === 0) return f;
    for (const e of list) {
      if (!(Number.isInteger(e.start) && Number.isInteger(e.end) && e.start >= 0 && e.start <= e.end && e.end <= f.content.length)) {
        throw new Error(`applyEdits: edit out of range in ${f.path} (${e.start}-${e.end})`);
      }
    }
    // ascending by start; at one start, inserts before replacements
    const sorted = [...list].sort((a, b) => a.start - b.start || (a.end - a.start) - (b.end - b.start));
    for (let i = 0; i < sorted.length; i++) {
      for (let j = i + 1; j < sorted.length && sorted[j]!.start <= sorted[i]!.end; j++) {
        if (editsOverlap(sorted[i]!, sorted[j]!)) {
          const a = sorted[i]!;
          const b = sorted[j]!;
          throw new Error(`applyEdits: overlapping edits in ${f.path} at ${a.start}-${a.end} and ${b.start}-${b.end}`);
        }
      }
    }
    // Same result as applying from the end backwards, built in one pass.
    const parts: string[] = [];
    let pos = 0;
    for (const e of sorted) {
      parts.push(f.content.slice(pos, e.start), e.newText);
      pos = e.end;
    }
    parts.push(f.content.slice(pos));
    return { ...f, content: parts.join("") };
  });
}
