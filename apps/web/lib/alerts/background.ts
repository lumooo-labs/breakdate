// Work that runs after the response is sent. Owner: web-alerts.
//
// The sign-up route answers first and then does the address-specific work (database lookups and
// the confirm email), so every sign-up takes the same time to answer, signed up before or not.
// Next.js after() is best-effort: if the server stops mid-task the work is lost. For a confirm
// email that is acceptable, because the person can send the form again. Errors are logged by code
// only, never with an address.
import "server-only";
import { after } from "next/server";
import { errorCode } from "./http";

export function afterResponse(label: string, task: () => Promise<void>): void {
  after(async () => {
    try {
      await task();
    } catch (err) {
      console.error(`[breakdate] alerts: ${label} failed:`, errorCode(err));
    }
  });
}
