// Next.js calls register() once when a server starts. Owner: web-scaffold.
export async function register(): Promise<void> {
  if (process.env.NEXT_RUNTIME !== "nodejs") return;
  const { startInternalCron } = await import("@/lib/cron/scheduler");
  startInternalCron();
}
