// Run work after the response is sent. Owner: web-checker.
// Uses next/server's after() so serverless functions stay alive until the work ends (up to the
// route's maxDuration). Outside a request (scripts), the promise just runs on its own.
import "server-only";
import { after } from "next/server";

export function runAfterResponse(task: Promise<unknown>): void {
  const settled = task.then(
    () => undefined,
    () => undefined,
  );
  try {
    after(() => settled);
  } catch {
    void settled;
  }
}
