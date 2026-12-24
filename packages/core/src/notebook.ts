// Jupyter notebooks: a tiny JSON reader that keeps raw offsets, so findings and edits point into the .ipynb file.

export type JNode =
  | { t: "o"; start: number; end: number; props: Map<string, JNode> }
  | { t: "a"; start: number; end: number; items: JNode[] }
  | { t: "s"; start: number; end: number }
  | { t: "v"; start: number; end: number };

class JsonReader {
  i = 0;
  constructor(readonly s: string) {}

  ws(): void {
    const s = this.s;
    while (this.i < s.length) {
      const c = s.charCodeAt(this.i);
      if (c === 32 || c === 9 || c === 10 || c === 13) this.i++;
      else break;
    }
  }

  value(): JNode {
    this.ws();
    const s = this.s;
    const c = s[this.i];
    const start = this.i;
    if (c === "{") {
      this.i++;
      const props = new Map<string, JNode>();
      this.ws();
      if (s[this.i] === "}") {
        this.i++;
        return { t: "o", start, end: this.i, props };
      }
      for (;;) {
        this.ws();
        const k = this.value();
        if (k.t !== "s") throw new Error("bad key");
        this.ws();
        if (s[this.i] !== ":") throw new Error("expected :");
        this.i++;
        const v = this.value();
        props.set(JSON.parse(s.slice(k.start, k.end)) as string, v);
        this.ws();
        if (s[this.i] === ",") {
          this.i++;
          continue;
        }
        if (s[this.i] === "}") {
          this.i++;
          return { t: "o", start, end: this.i, props };
        }
        throw new Error("expected , or }");
      }
    }
    if (c === "[") {
      this.i++;
      const items: JNode[] = [];
      this.ws();
      if (s[this.i] === "]") {
        this.i++;
        return { t: "a", start, end: this.i, items };
      }
      for (;;) {
        items.push(this.value());
        this.ws();
        if (s[this.i] === ",") {
          this.i++;
          continue;
        }
        if (s[this.i] === "]") {
          this.i++;
          return { t: "a", start, end: this.i, items };
        }
        throw new Error("expected , or ]");
      }
    }
    if (c === '"') {
      let k = this.i + 1;
      while (k < s.length) {
        const d = s.charCodeAt(k);
        if (d === 92) k += 2;
        else if (d === 34) break;
        else k++;
      }
      if (k >= s.length) throw new Error("unterminated string");
      this.i = k + 1;
      return { t: "s", start, end: this.i };
    }
    const m = /^(?:-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?|true|false|null)/.exec(s.slice(this.i, this.i + 64));
    if (!m) throw new Error("bad value");
    this.i += m[0].length;
    return { t: "v", start, end: this.i };
  }
}

export function parseJsonWithOffsets(text: string): JNode {
  const r = new JsonReader(text);
  // A UTF-8 byte order mark before the JSON is allowed. Raw offsets stay valid.
  if (text.charCodeAt(0) === 0xfeff) r.i = 1;
  const v = r.value();
  r.ws();
  if (r.i !== text.length) throw new Error("trailing data");
  return v;
}

/** Decode a JSON string node, recording the raw start (and optionally end) offset of every decoded UTF-16 unit. */
export function decodeWithOffsets(
  text: string,
  node: { start: number; end: number },
  out: string[],
  pos: number[],
  ends?: number[],
): void {
  let k = node.start + 1;
  const end = node.end - 1;
  while (k < end) {
    const c = text[k]!;
    if (c !== "\\") {
      out.push(c);
      pos.push(k);
      ends?.push(k + 1);
      k++;
      continue;
    }
    const e = text[k + 1];
    const map: Record<string, string> = { n: "\n", t: "\t", r: "\r", b: "\b", f: "\f", '"': '"', "\\": "\\", "/": "/" };
    if (e === "u") {
      out.push(String.fromCharCode(parseInt(text.slice(k + 2, k + 6), 16)));
      pos.push(k);
      ends?.push(k + 6);
      k += 6;
    } else {
      out.push(map[e ?? ""] ?? e ?? "");
      pos.push(k);
      ends?.push(k + 2);
      k += 2;
    }
  }
}

export interface NotebookCell {
  index: number;
  type: string;
  /** decoded source */
  source: string;
  /** raw offset in the .ipynb text for each decoded char */
  rawPos: number[];
  /** raw end offset (exclusive) for each decoded char */
  rawEnd: number[];
}

export function notebookCells(text: string): { cells: NotebookCell[]; language: string } {
  const root = parseJsonWithOffsets(text);
  if (root.t !== "o") throw new Error("not a notebook");
  let language = "python";
  const meta = root.props.get("metadata");
  if (meta?.t === "o") {
    const ks = meta.props.get("kernelspec");
    const li = meta.props.get("language_info");
    const pick = (n: JNode | undefined, key: string) => {
      if (n?.t !== "o") return undefined;
      const v = n.props.get(key);
      return v?.t === "s" ? (JSON.parse(text.slice(v.start, v.end)) as string) : undefined;
    };
    language = (pick(ks, "language") ?? pick(li, "name") ?? "python").toLowerCase();
  }
  const cellsNode = root.props.get("cells");
  const cells: NotebookCell[] = [];
  if (cellsNode?.t !== "a") return { cells, language };
  cellsNode.items.forEach((cell, index) => {
    if (cell.t !== "o") return;
    const typeNode = cell.props.get("cell_type");
    const type = typeNode?.t === "s" ? (JSON.parse(text.slice(typeNode.start, typeNode.end)) as string) : "";
    const src = cell.props.get("source");
    const out: string[] = [];
    const pos: number[] = [];
    const ends: number[] = [];
    if (src?.t === "s") decodeWithOffsets(text, src, out, pos, ends);
    else if (src?.t === "a") for (const it of src.items) if (it.t === "s") decodeWithOffsets(text, it, out, pos, ends);
    cells.push({ index, type, source: out.join(""), rawPos: pos, rawEnd: ends });
  });
  return { cells, language };
}
