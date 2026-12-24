// Run the CPU-heavy part of a check with limits, and cap how many checks run at once. Owner: web-checker.
//
// runScanIsolated(job):
//   - Runs scan-job.mjs in a worker thread with a heap limit (CHECK_LIMITS.scanMemoryMb) and a hard
//     timeout (CHECK_LIMITS.scanTimeoutMs). On timeout the worker is terminated. The request's own
//     thread stays free for other requests while a scan runs.
//   - If a worker cannot start at all (for example the bundler did not emit the worker file), it
//     logs once and runs the job inline instead, still with a hard timeout: node:vm's `timeout`
//     interrupts synchronous code on this thread. Inline mode has no separate heap limit; the text
//     cap in lib/checker/github.ts bounds the input.
// acquireCheckSlot(waitMs): a small per-process semaphore (CHECK_LIMITS.maxConcurrentChecks).
import "server-only";
import vm from "node:vm";
import { Worker } from "node:worker_threads";
import { CHECK_LIMITS } from "./config";
import { JOB_MARKER, runScanJob, type ScanJob, type ScanJobOutput } from "./scan-job.mjs";

export type IsolatedResult =
  | { ok: true; output: ScanJobOutput; mode: "worker" | "inline" }
  | { ok: false; kind: "timeout" | "memory" | "error"; message?: string; mode: "worker" | "inline" };

type WorkerMode = "unknown" | "works" | "broken";
let workerMode: WorkerMode = "unknown";

/** Tests only: force inline mode ("broken"), or start over ("unknown"). */
export function setWorkerModeForTests(mode: WorkerMode): void {
  workerMode = mode;
}

const errorMessage = (err: unknown) => (err instanceof Error ? err.message : "unknown error");

/** "unavailable" means the worker never started (could not load), not that the job failed. */
function inWorker(job: ScanJob, timeoutMs: number, memoryMb: number): Promise<IsolatedResult | "unavailable"> {
  return new Promise((resolve) => {
    let worker: Worker;
    try {
      worker = new Worker(new URL("./scan-job.mjs", import.meta.url), {
        workerData: { marker: JOB_MARKER, job },
        resourceLimits: { maxOldGenerationSizeMb: memoryMb, maxYoungGenerationSizeMb: 32, stackSizeMb: 8 },
      });
    } catch {
      resolve("unavailable");
      return;
    }
    let started = false;
    let settled = false;
    const finish = (value: IsolatedResult | "unavailable") => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      worker.removeAllListeners("message");
      worker.terminate().catch(() => {});
      resolve(value);
    };
    const timer = setTimeout(() => finish({ ok: false, kind: "timeout", mode: "worker" }), timeoutMs);
    worker.on("message", (msg: { type?: string; output?: ScanJobOutput; message?: string } | null) => {
      if (msg?.type === "started") {
        started = true;
        workerMode = "works";
      } else if (msg?.type === "done" && msg.output) {
        finish({ ok: true, output: msg.output, mode: "worker" });
      } else if (msg?.type === "failed") {
        finish({ ok: false, kind: "error", message: msg.message ?? "unknown error", mode: "worker" });
      }
    });
    worker.on("error", (err: Error & { code?: string }) => {
      if (!started) return finish("unavailable");
      finish({ ok: false, kind: err.code === "ERR_WORKER_OUT_OF_MEMORY" ? "memory" : "error", message: errorMessage(err), mode: "worker" });
    });
    worker.on("exit", () => {
      finish(started ? { ok: false, kind: "error", message: "The scan worker stopped early.", mode: "worker" } : "unavailable");
    });
  });
}

function inline(job: ScanJob, timeoutMs: number): IsolatedResult {
  // The job is a function from this realm; vm only supplies the watchdog that stops it on time.
  const context = vm.createContext({ run: () => runScanJob(job) });
  try {
    const output = vm.runInContext("run()", context, { timeout: timeoutMs }) as ScanJobOutput;
    return { ok: true, output, mode: "inline" };
  } catch (err) {
    if ((err as { code?: string } | null)?.code === "ERR_SCRIPT_EXECUTION_TIMEOUT") return { ok: false, kind: "timeout", mode: "inline" };
    return { ok: false, kind: "error", message: errorMessage(err), mode: "inline" };
  }
}

/** Run one scan job with a time limit, in a worker thread when possible. Never throws. */
export async function runScanIsolated(
  job: ScanJob,
  opts: { timeoutMs?: number; memoryMb?: number } = {},
): Promise<IsolatedResult> {
  const timeoutMs = opts.timeoutMs ?? CHECK_LIMITS.scanTimeoutMs;
  const memoryMb = opts.memoryMb ?? CHECK_LIMITS.scanMemoryMb;
  if (workerMode !== "broken") {
    const r = await inWorker(job, timeoutMs, memoryMb);
    if (r !== "unavailable") return r;
    if (workerMode === "works") {
      // Workers started before, so this is a one-off failure, not a missing file.
      return { ok: false, kind: "error", message: "The scan worker did not start.", mode: "worker" };
    }
    workerMode = "broken";
    console.warn("[breakdate] checker: could not start the scan worker thread. Scans run inline, with a time limit but no separate heap limit.");
  }
  return inline(job, timeoutMs);
}

// A small semaphore: at most CHECK_LIMITS.maxConcurrentChecks checks per process.
let running = 0;
const waiting: Array<() => void> = [];

function releaser(): () => void {
  let done = false;
  return () => {
    if (done) return;
    done = true;
    const next = waiting.shift();
    if (next) next();
    else running--;
  };
}

/**
 * Wait up to `waitMs` for a check slot. Returns a release function, or null if the checker stayed
 * busy. Call release exactly once (extra calls are ignored).
 */
export function acquireCheckSlot(waitMs: number = CHECK_LIMITS.checkQueueWaitMs): Promise<(() => void) | null> {
  if (running < CHECK_LIMITS.maxConcurrentChecks) {
    running++;
    return Promise.resolve(releaser());
  }
  return new Promise((resolve) => {
    const grant = () => {
      clearTimeout(timer);
      resolve(releaser());
    };
    const timer = setTimeout(() => {
      const i = waiting.indexOf(grant);
      if (i !== -1) waiting.splice(i, 1);
      resolve(null);
    }, waitMs);
    waiting.push(grant);
  });
}

/** Checks running now in this process (tests and logs). */
export function checksRunning(): number {
  return running;
}
