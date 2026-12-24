// Everything a command touches outside its own code goes through Ctx, so tests can run commands in-process
// with fake output streams, a fixed clock and a mocked fetch.
import { createInterface } from "node:readline";

export interface Writer {
  write(s: string): void;
  isTTY?: boolean;
}

export type Env = Record<string, string | undefined>;

export interface Ctx {
  argv: string[];
  cwd: string;
  env: Env;
  stdout: Writer;
  stderr: Writer;
  /** True when stdin is a terminal, so we can ask a yes or no question. */
  stdinIsTTY: boolean;
  /** Ask a question on the terminal. Resolves to the answer, or null if stdin closed. */
  prompt(question: string): Promise<string | null>;
  fetch: typeof fetch;
  now(): Date;
  sleep(ms: number): Promise<void>;
}

export function nodeCtx(): Ctx {
  return {
    argv: process.argv.slice(2),
    cwd: process.cwd(),
    env: process.env,
    stdout: { write: (s) => void process.stdout.write(s), isTTY: !!process.stdout.isTTY },
    stderr: { write: (s) => void process.stderr.write(s), isTTY: !!process.stderr.isTTY },
    stdinIsTTY: !!process.stdin.isTTY,
    prompt: (question) =>
      new Promise((resolve) => {
        const rl = createInterface({ input: process.stdin, output: process.stderr });
        let answered = false;
        rl.on("close", () => {
          if (!answered) resolve(null);
        });
        rl.question(question, (answer) => {
          answered = true;
          rl.close();
          resolve(answer);
        });
      }),
    fetch: (...args) => globalThis.fetch(...args),
    now: () => new Date(),
    sleep: (ms) => new Promise((r) => setTimeout(r, ms)),
  };
}
