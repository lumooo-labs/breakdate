// Test helpers: sample projects written to temp folders, and a runner for the built bundle.
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

export const PKG_DIR = fileURLToPath(new URL("..", import.meta.url));
export const BUNDLE = join(PKG_DIR, "dist", "index.js");

/** A project with three breaking lines on 14 Jan 2027 and two parameter risks. */
export const BASIC: Record<string, string> = {
  "src/chat.py": [
    "from openai import OpenAI",
    "",
    "client = OpenAI()",
    "",
    "def ask(q):",
    "    r = client.chat.completions.create(",
    '        model="gpt-4o",',
    "        temperature=0.2,",
    '        messages=[{"role": "user", "content": q}],',
    "    )",
    "    return r.choices[0].message.content",
    "",
  ].join("\n"),
  "src/agent.ts": [
    'import OpenAI from "openai";',
    "const openai = new OpenAI();",
    "export async function run() {",
    "  return openai.chat.completions.create({",
    '    model: "gpt-4.1-mini",',
    '    tools: [{ type: "function", function: { name: "f", parameters: {} } }],',
    '    messages: [{ role: "user", content: "hi" }],',
    "  });",
    "}",
    "",
  ].join("\n"),
  ".env.example": "OPENAI_MODEL=gpt-4o-mini\n",
  "README.md": "This app calls gpt-4o today.\n",
};

/** A project that already uses the replacement model. */
export const CLEAN: Record<string, string> = {
  "app.py": 'from openai import OpenAI\nclient = OpenAI()\nclient.responses.create(model="gpt-6-luna", input="hi")\n',
};

const made: string[] = [];

export function tempDir(label: string): string {
  const dir = mkdtempSync(join(tmpdir(), `breakdate-action-${label}-`));
  made.push(dir);
  return dir;
}

/** Remove every folder tempDir made in this test file. */
export function removeTempDirs(): void {
  for (const dir of made.splice(0)) rmSync(dir, { recursive: true, force: true });
}

export function writeProject(root: string, files: Record<string, string | Buffer>): string {
  for (const [rel, content] of Object.entries(files)) {
    const abs = join(root, rel);
    mkdirSync(dirname(abs), { recursive: true });
    writeFileSync(abs, content);
  }
  return root;
}

export function ensureBundle(): void {
  if (existsSync(BUNDLE)) return;
  const res = spawnSync(process.execPath, [join(PKG_DIR, "..", "..", "node_modules", "tsup", "dist", "cli-default.js")], {
    cwd: PKG_DIR,
    encoding: "utf8",
  });
  if (res.status !== 0 || !existsSync(BUNDLE)) {
    throw new Error(`Build the action first (npm run build -w @breakdate/action).\n${res.stdout}\n${res.stderr}`);
  }
}

export interface Annotation {
  level: "error" | "warning" | "notice";
  props: Record<string, string>;
  message: string;
}

export interface RunResult {
  code: number | null;
  stdout: string;
  stderr: string;
  outputs: Record<string, string>;
  summary: string;
  annotations: Annotation[];
}

function unescapeData(s: string): string {
  return s.replace(/%0D/g, "\r").replace(/%0A/g, "\n").replace(/%25/g, "%");
}

function unescapeProp(s: string): string {
  return unescapeData(s).replace(/%3A/g, ":").replace(/%2C/g, ",");
}

export function parseAnnotations(stdout: string): Annotation[] {
  const out: Annotation[] = [];
  for (const line of stdout.split("\n")) {
    const m = /^::(error|warning|notice)(?: ([^:]*))?::(.*)$/.exec(line);
    if (!m) continue;
    const props: Record<string, string> = {};
    for (const kv of (m[2] ?? "").split(",").filter(Boolean)) {
      const i = kv.indexOf("=");
      props[kv.slice(0, i)] = unescapeProp(kv.slice(i + 1));
    }
    out.push({ level: m[1] as Annotation["level"], props, message: unescapeData(m[3] ?? "") });
  }
  return out;
}

/** Parse the GITHUB_OUTPUT file format: name<<DELIM, value lines, DELIM. */
export function parseOutputs(text: string): Record<string, string> {
  const out: Record<string, string> = {};
  const lines = text.split("\n");
  for (let i = 0; i < lines.length; i++) {
    const m = /^([^<]+)<<(.+)$/.exec(lines[i]!);
    if (!m) continue;
    const value: string[] = [];
    let j = i + 1;
    while (j < lines.length && lines[j] !== m[2]) value.push(lines[j++]!);
    out[m[1]!] = value.join("\n");
    i = j;
  }
  return out;
}

export interface RunOptions {
  workspace: string;
  inputs?: Record<string, string>;
  today?: string;
  env?: Record<string, string>;
}

/** Run dist/index.js like the runner does: inputs as INPUT_* env vars, summary and output files. */
export function runAction(opts: RunOptions): RunResult {
  ensureBundle();
  const io = tempDir("io");
  const summaryFile = join(io, "summary.md");
  const outputFile = join(io, "output.txt");
  writeFileSync(summaryFile, "");
  writeFileSync(outputFile, "");
  const inputs: Record<string, string> = {
    path: ".",
    "fail-within": "",
    within: "",
    "include-docs": "false",
    sarif: "",
    summary: "true",
    ignore: "",
    tips: "true",
    ...opts.inputs,
  };
  // A clean environment, so a run inside GitHub Actions does not leak the real runner's files.
  const env: Record<string, string> = {
    PATH: process.env.PATH ?? "",
    HOME: process.env.HOME ?? io,
    GITHUB_WORKSPACE: opts.workspace,
    GITHUB_STEP_SUMMARY: summaryFile,
    GITHUB_OUTPUT: outputFile,
    BREAKDATE_TODAY: opts.today ?? "2026-12-22",
    ...opts.env,
  };
  for (const [k, v] of Object.entries(inputs)) env[`INPUT_${k.toUpperCase()}`] = v;
  const res = spawnSync(process.execPath, [BUNDLE], { cwd: opts.workspace, env, encoding: "utf8", timeout: 60_000 });
  return {
    code: res.status,
    stdout: res.stdout,
    stderr: res.stderr,
    outputs: parseOutputs(readFileSync(outputFile, "utf8")),
    summary: readFileSync(summaryFile, "utf8"),
    annotations: parseAnnotations(res.stdout),
  };
}
