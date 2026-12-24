// Runs the scheduled jobs from inside the server, for hosts without a cron service of their own
// (Railway, Docker). Owner: web-scaffold. Started by instrumentation.ts when BREAKDATE_INTERNAL_CRON=1.
//
//   /api/cron/scan    once in every UTC hour
//   /api/cron/alerts  once a UTC day, from 07:00 UTC
//
// It calls the same routes a cron service would, with the same CRON_SECRET, so there is one code path.
// A restart runs the current hour's and day's jobs again. That is safe: both jobs claim or record their
// work in the database, so nothing is scanned or sent twice. It also means a deploy at 07:00 cannot
// make a day's alerts disappear. A failed run is tried again after 10 minutes.

export interface CronJob {
  path: string;
  /** The run this moment belongs to, or null when nothing is due yet. A new value means a new run. */
  slot: (now: Date) => string | null;
}

const iso = (d: Date) => d.toISOString();

export const JOBS: readonly CronJob[] = [
  { path: "/api/cron/scan", slot: (now) => iso(now).slice(0, 13) },
  { path: "/api/cron/alerts", slot: (now) => (now.getUTCHours() >= 7 ? iso(now).slice(0, 10) : null) },
];

export const RETRY_AFTER_MS = 10 * 60_000;
/** The routes stop themselves within 5 minutes. */
const REQUEST_TIMEOUT_MS = 6 * 60_000;

export interface SchedulerOptions {
  secret: string;
  origin: string;
  fetch?: typeof fetch;
  now?: () => Date;
  jobs?: readonly CronJob[];
}

/** One look at the clock: starts every job that is due. Resolves when the jobs it started are done. */
export function createTick(opts: SchedulerOptions): () => Promise<void> {
  const now = opts.now ?? (() => new Date());
  const state = new Map<string, { done?: string; running?: boolean; retryAt?: number }>();

  async function run(job: CronJob): Promise<void> {
    const s = state.get(job.path) ?? {};
    state.set(job.path, s);
    const slot = job.slot(now());
    if (slot === null || s.running || s.done === slot) return;
    if (s.retryAt !== undefined && now().getTime() < s.retryAt) return;
    s.running = true;
    try {
      const res = await (opts.fetch ?? fetch)(opts.origin + job.path, {
        headers: { Authorization: `Bearer ${opts.secret}` },
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      });
      await res.body?.cancel().catch(() => {});
      if (!res.ok) throw new Error(`status ${res.status}`);
      s.done = slot;
      s.retryAt = undefined;
    } catch (err) {
      s.retryAt = now().getTime() + RETRY_AFTER_MS;
      console.error(`[breakdate] cron: ${job.path} failed (${err instanceof Error ? err.message : "error"}). Next try in 10 minutes.`);
    } finally {
      s.running = false;
    }
  }

  return async () => {
    await Promise.all((opts.jobs ?? JOBS).map(run));
  };
}

const store = globalThis as typeof globalThis & { __breakdateCron?: ReturnType<typeof setInterval> };

/** Start the timer if this server should run its own jobs. Returns whether it did. */
export function startInternalCron(env: Record<string, string | undefined> = process.env): boolean {
  if (env.BREAKDATE_INTERNAL_CRON?.trim() !== "1") return false;
  if (store.__breakdateCron) return true;
  const secret = env.CRON_SECRET?.trim();
  if (!secret) {
    console.error("[breakdate] cron: BREAKDATE_INTERNAL_CRON is 1 but CRON_SECRET is empty, so no scheduled job will run.");
    return false;
  }
  const tick = createTick({ secret, origin: `http://127.0.0.1:${env.PORT?.trim() || "3000"}` });
  store.__breakdateCron = setInterval(() => void tick(), 60_000);
  store.__breakdateCron.unref?.();
  console.log("[breakdate] cron: this server runs its own scheduled jobs.");
  return true;
}

/** Tests only. */
export function stopInternalCron(): void {
  clearInterval(store.__breakdateCron);
  store.__breakdateCron = undefined;
}
