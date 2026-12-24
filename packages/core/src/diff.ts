import type { VirtualFile } from "./contract.js";

type Op = { t: " " | "-" | "+"; a: number; b: number };

function splitLines(s: string): { lines: string[]; noEol: boolean } {
  if (s === "") return { lines: [], noEol: false };
  const lines = s.split("\n");
  if (lines[lines.length - 1] === "") {
    lines.pop();
    return { lines, noEol: false };
  }
  return { lines, noEol: true };
}

/** Myers O(ND) line diff on the middle part after trimming common prefix and suffix. */
function diffLines(a: string[], b: string[]): Op[] {
  let pre = 0;
  while (pre < a.length && pre < b.length && a[pre] === b[pre]) pre++;
  let suf = 0;
  while (suf < a.length - pre && suf < b.length - pre && a[a.length - 1 - suf] === b[b.length - 1 - suf]) suf++;
  const A = a.slice(pre, a.length - suf);
  const B = b.slice(pre, b.length - suf);
  const ops: Op[] = [];
  for (let i = 0; i < pre; i++) ops.push({ t: " ", a: i, b: i });
  const n = A.length;
  const m = B.length;
  const mid: Op[] = [];
  if (n === 0) for (let j = 0; j < m; j++) mid.push({ t: "+", a: pre, b: pre + j });
  else if (m === 0) for (let i = 0; i < n; i++) mid.push({ t: "-", a: pre + i, b: pre });
  else {
    const max = n + m;
    const off = max;
    const v = new Int32Array(2 * max + 2);
    const trace: Int32Array[] = [];
    let found = -1;
    for (let d = 0; d <= max && found < 0; d++) {
      trace.push(v.slice(off - d, off + d + 2));
      for (let k = -d; k <= d; k += 2) {
        let x = k === -d || (k !== d && v[off + k - 1]! < v[off + k + 1]!) ? v[off + k + 1]! : v[off + k - 1]! + 1;
        let y = x - k;
        while (x < n && y < m && A[x] === B[y]) {
          x++;
          y++;
        }
        v[off + k] = x;
        if (x >= n && y >= m) {
          found = d;
          break;
        }
      }
    }
    // backtrack
    let x = n;
    let y = m;
    const rev: Op[] = [];
    for (let d = found; d > 0; d--) {
      const vd = trace[d]!; // values of v at the start of step d, for k in [-d, d+1]
      const get = (k: number) => vd[k + d]!;
      const k = x - y;
      const prevK = k === -d || (k !== d && get(k - 1) < get(k + 1)) ? k + 1 : k - 1;
      const prevX = get(prevK);
      const prevY = prevX - prevK;
      while (x > prevX && y > prevY) {
        rev.push({ t: " ", a: pre + x - 1, b: pre + y - 1 });
        x--;
        y--;
      }
      if (x === prevX) rev.push({ t: "+", a: pre + x, b: pre + y - 1 });
      else rev.push({ t: "-", a: pre + x - 1, b: pre + y });
      x = prevX;
      y = prevY;
    }
    while (x > 0 && y > 0) {
      rev.push({ t: " ", a: pre + x - 1, b: pre + y - 1 });
      x--;
      y--;
    }
    mid.push(...rev.reverse());
  }
  // deletions before insertions inside each changed run
  for (let i = 0; i < mid.length; ) {
    if (mid[i]!.t === " ") {
      ops.push(mid[i]!);
      i++;
      continue;
    }
    let j = i;
    while (j < mid.length && mid[j]!.t !== " ") j++;
    const run = mid.slice(i, j);
    ops.push(...run.filter((o) => o.t === "-"), ...run.filter((o) => o.t === "+"));
    i = j;
  }
  for (let i = 0; i < suf; i++) ops.push({ t: " ", a: a.length - suf + i, b: b.length - suf + i });
  return ops;
}

function range(start: number, count: number): string {
  if (count === 0) return `${start - 1 < 0 ? 0 : start - 1},0`;
  if (count === 1) return `${start}`;
  return `${start},${count}`;
}

function fileDiff(path: string, before: string | null, after: string | null, context: number): string {
  const A = splitLines(before ?? "");
  const B = splitLines(after ?? "");
  // mark a missing final newline so "x" and "x\n" differ
  const ka = A.lines.map((l, i) => (A.noEol && i === A.lines.length - 1 ? l + "\u0000" : l));
  const kb = B.lines.map((l, i) => (B.noEol && i === B.lines.length - 1 ? l + "\u0000" : l));
  const ops = diffLines(ka, kb);
  if (!ops.some((o) => o.t !== " ")) return "";
  const out: string[] = [`--- ${before === null ? "/dev/null" : `a/${path}`}`, `+++ ${after === null ? "/dev/null" : `b/${path}`}`];
  const changeIdx = ops.map((o, i) => (o.t !== " " ? i : -1)).filter((i) => i >= 0);
  let h = 0;
  while (h < changeIdx.length) {
    const startOp = Math.max(0, changeIdx[h]! - context);
    let endOp = changeIdx[h]!;
    while (h + 1 < changeIdx.length && changeIdx[h + 1]! - endOp <= 2 * context + 1) endOp = changeIdx[++h]!;
    endOp = Math.min(ops.length - 1, endOp + context);
    h++;
    const slice = ops.slice(startOp, endOp + 1);
    let aStart = -1;
    let bStart = -1;
    let aCount = 0;
    let bCount = 0;
    for (const o of slice) {
      if (o.t !== "+") {
        if (aStart < 0) aStart = o.a;
        aCount++;
      }
      if (o.t !== "-") {
        if (bStart < 0) bStart = o.b;
        bCount++;
      }
    }
    const first = slice[0]!;
    if (aStart < 0) aStart = first.a;
    if (bStart < 0) bStart = first.b;
    out.push(`@@ -${range(aStart + 1, aCount)} +${range(bStart + 1, bCount)} @@`);
    for (const o of slice) {
      const line = o.t === "+" ? B.lines[o.b]! : A.lines[o.a]!;
      out.push(o.t + line);
      const lastA = o.t !== "+" && A.noEol && o.a === A.lines.length - 1;
      const lastB = o.t !== "-" && B.noEol && o.b === B.lines.length - 1;
      if (lastA || lastB) out.push("\\ No newline at end of file");
    }
  }
  return out.join("\n") + "\n";
}

/**
 * Standard unified diff (--- a/path, +++ b/path, @@ hunks) for files whose content changed.
 * Files only in `after` are shown as added, files only in `before` as deleted.
 */
export function unifiedDiff(before: VirtualFile[], after: VirtualFile[], context = 3): string {
  const afterMap = new Map(after.map((f) => [f.path, f.content]));
  const beforeMap = new Map(before.map((f) => [f.path, f.content]));
  const parts: string[] = [];
  for (const f of before) {
    const next = afterMap.has(f.path) ? afterMap.get(f.path)! : null;
    if (next === f.content) continue;
    parts.push(fileDiff(f.path, f.content, next, context));
  }
  for (const f of after) if (!beforeMap.has(f.path)) parts.push(fileDiff(f.path, null, f.content, context));
  return parts.filter(Boolean).join("");
}
