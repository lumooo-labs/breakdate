import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { fileURLToPath } from "node:url";
import type { Ctx } from "../src/context.js";
import { run } from "../src/main.js";

export const FIXTURES = fileURLToPath(new URL("./fixtures/", import.meta.url));
export const TODAY = "2026-12-22";

const made: string[] = [];

/** A fresh empty folder outside any git repo. Removed by cleanup(). */
export function tmpDir(prefix = "breakdate-cli-"): string {
  const d = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), prefix)));
  made.push(d);
  return d;
}

export function cleanup(): void {
  while (made.length) fs.rmSync(made.pop()!, { recursive: true, force: true });
}

/** Copy a fixture project into a temp folder so tests can change it. */
export function copyFixture(name: string): string {
  const d = tmpDir(`breakdate-${name}-`);
  fs.cpSync(path.join(FIXTURES, name), d, { recursive: true });
  return d;
}

export interface TestRun {
  code: number;
  stdout: string;
  stderr: string;
}

export interface CtxOptions {
  cwd: string;
  env?: Record<string, string | undefined>;
  stdoutTTY?: boolean;
  stderrTTY?: boolean;
  stdinIsTTY?: boolean;
  answer?: string | null;
  fetch?: typeof fetch;
  sleep?: (ms: number) => Promise<void>;
}

export function makeCtx(argv: string[], o: CtxOptions): { ctx: Ctx; out: () => string; err: () => string; questions: string[] } {
  let stdout = "";
  let stderr = "";
  const questions: string[] = [];
  const ctx: Ctx = {
    argv,
    cwd: o.cwd,
    env: o.env ?? {},
    stdout: { write: (s) => void (stdout += s), isTTY: o.stdoutTTY ?? false },
    stderr: { write: (s) => void (stderr += s), isTTY: o.stderrTTY ?? false },
    stdinIsTTY: o.stdinIsTTY ?? false,
    prompt: async (q) => {
      questions.push(q);
      return o.answer ?? null;
    },
    fetch:
      o.fetch ??
      (async () => {
        throw new Error("network is not allowed in tests");
      }),
    now: () => new Date("2026-12-22T12:00:00Z"),
    sleep: o.sleep ?? (async () => {}),
  };
  return { ctx, out: () => stdout, err: () => stderr, questions };
}

export async function runCli(argv: string[], o: CtxOptions): Promise<TestRun & { questions: string[] }> {
  const { ctx, out, err, questions } = makeCtx(argv, o);
  const code = await run(ctx);
  return { code, stdout: out(), stderr: err(), questions };
}

// eslint-disable-next-line no-control-regex
export const ANSI = /\u001b\[[0-9;]*m/;
