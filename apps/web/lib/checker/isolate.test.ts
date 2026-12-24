// The scan worker, its limits, the inline fallback and the check semaphore. No database, no network.
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Finding } from "@breakdate/core";
import { CHECK_LIMITS } from "./config";
import { acquireCheckSlot, checksRunning, runScanIsolated, setWorkerModeForTests } from "./isolate";
import { capFindings, runScanJob, type ScanJob } from "./scan-job.mjs";

const LIMITS = { maxDiffChars: 256 * 1024, maxManualSteps: 500, maxStoredFindings: 5000, maxStoredFindingsPerEvent: 100 };
const APP = 'from openai import OpenAI\nclient = OpenAI()\nr = client.chat.completions.create(model="gpt-4o", temperature=0.2, messages=[])\n';
const job = (files: Record<string, string>, limits = LIMITS): ScanJob => ({
  files: Object.entries(files).map(([path, content]) => ({ path, content })),
  today: "2026-12-22",
  limits,
});

afterEach(() => {
  setWorkerModeForTests("unknown");
  vi.restoreAllMocks();
});

describe("runScanIsolated", () => {
  it("scans in a worker thread and returns counts, the capped result and the fix", async () => {
    const r = await runScanIsolated(job({ "src/chat.py": APP }));
    expect(r).toMatchObject({ ok: true, mode: "worker" });
    if (!r.ok) return;
    expect(r.output.result.earliest).toMatchObject({ date: "2027-01-14", daysLeft: 23 });
    expect(r.output.breakingCount).toBeGreaterThan(0);
    expect(r.output.totalFindings).toBe(r.output.result.findings.length);
    expect(r.output.fix?.diff).toContain('model="gpt-6-luna"');
    // Same answer as running the job directly.
    expect(r.output).toEqual(runScanJob(job({ "src/chat.py": APP })));
  });

  it("stops a scan that runs past the time limit and terminates the worker", async () => {
    const LINE = 'client.chat.completions.create(model="gpt-4o")\n';
    const big = { "bomb.py": LINE.repeat(Math.floor((256 * 1024) / LINE.length)) };
    const t0 = Date.now();
    // The scan itself takes about 15 ms now, so a 1 ms limit is what keeps the timeout path tested.
    const r = await runScanIsolated(job(big), { timeoutMs: 1 });
    expect(r).toMatchObject({ ok: false, kind: "timeout", mode: "worker" });
    expect(Date.now() - t0).toBeLessThan(5000);
  });

  it("stops a scan that needs more memory than its heap limit", async () => {
    // 6 MB of model IDs gives far more findings than fit in a 32 MB heap. The worker loads fine in
    // 32 MB, so this is the job running out, not a worker that failed to start.
    const LINE = 'm = "gpt-4o"\n';
    const files: Record<string, string> = {};
    for (let i = 0; i < 6; i++) files[`f${i}.py`] = LINE.repeat(Math.floor((1024 * 1024) / LINE.length));
    const r = await runScanIsolated(job(files), { memoryMb: 32, timeoutMs: 20_000 });
    expect(r).toMatchObject({ ok: false, kind: "memory", mode: "worker" });
  });

  it("runs inline with the same time limit when workers cannot start", async () => {
    setWorkerModeForTests("broken");
    const ok = await runScanIsolated(job({ "src/chat.py": APP }));
    expect(ok).toMatchObject({ ok: true, mode: "inline" });
    const LINE = 'client.chat.completions.create(model="gpt-4o")\n';
    const slow = await runScanIsolated(job({ "bomb.py": LINE.repeat(Math.floor((256 * 1024) / LINE.length)) }), { timeoutMs: 1 });
    expect(slow).toMatchObject({ ok: false, kind: "timeout", mode: "inline" });
    // The thread is usable afterwards.
    expect(await runScanIsolated(job({ "a.py": APP }))).toMatchObject({ ok: true });
  });
});

describe("capFindings", () => {
  const f = (eventId: string, line: number, date = "2027-01-14"): Finding =>
    ({ eventId, date, file: "a.py", line, column: 1, severity: "breaks", fixable: true }) as Finding;

  it("keeps every event when one event has thousands of findings", () => {
    const many = [...Array.from({ length: 3000 }, (_, i) => f("big", i + 1)), f("late", 1, "2027-06-01"), f("small", 1)];
    const kept = capFindings(many, 50, 20);
    expect(kept.filter((x) => x.eventId === "big")).toHaveLength(20);
    expect(kept.filter((x) => x.eventId === "late")).toHaveLength(1);
    expect(kept.filter((x) => x.eventId === "small")).toHaveLength(1);
    // Earliest lines first, sorted by date.
    expect(kept.filter((x) => x.eventId === "big").map((x) => x.line)).toEqual(Array.from({ length: 20 }, (_, i) => i + 1));
    expect(kept[kept.length - 1]!.eventId).toBe("late");
  });

  it("shrinks the per-event share to fit the total, and leaves small results alone", () => {
    const events = Array.from({ length: 10 }, (_, e) => Array.from({ length: 30 }, (_, i) => f(`e${e}`, i + 1))).flat();
    const kept = capFindings(events, 100, 50);
    expect(kept).toHaveLength(100);
    for (let e = 0; e < 10; e++) expect(kept.filter((x) => x.eventId === `e${e}`)).toHaveLength(10);
    const small = [f("a", 1), f("b", 2)];
    expect(capFindings(small, 100, 50)).toBe(small);
  });
});

describe("acquireCheckSlot", () => {
  it("lets a fixed number of checks run, queues the next, and gives up after the wait", async () => {
    const max = CHECK_LIMITS.maxConcurrentChecks;
    const held = await Promise.all(Array.from({ length: max }, () => acquireCheckSlot(10)));
    expect(held.every(Boolean)).toBe(true);
    expect(checksRunning()).toBe(max);
    expect(await acquireCheckSlot(20)).toBeNull();
    const queued = acquireCheckSlot(1000);
    held[0]!();
    const next = await queued;
    expect(next).not.toBeNull();
    expect(checksRunning()).toBe(max);
    next!();
    next!(); // a second call is ignored
    for (const release of held.slice(1)) release!();
    expect(checksRunning()).toBe(0);
  });
});
