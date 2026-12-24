// Fixed messages for the sign-up form, shared by the API (JSON) and the /alerts page (form posts
// without JavaScript come back as /alerts?error=<code>). Owner: web-alerts.
// Success is worded the same whether or not the address was already signed up.

// The email goes out after the answer (so timing says nothing about the address). A failed send
// therefore cannot be reported here; the message says what to do if nothing arrives. The 10 minutes
// match CONFIRM_RESEND_MINUTES in subscribe.ts (messages.test.ts checks).
export const SUBSCRIBE_OK =
  "Check your inbox for a link to confirm. It works for 7 days. Nothing after 10 minutes? Check your spam folder, then send the form again. Already signed up for this? Then there is nothing more to do.";

export const SUBSCRIBE_ERRORS = {
  "invalid-email": "Enter an email address like name@example.com.",
  "invalid-repo": "Enter a public GitHub repo as owner/name, or leave it empty.",
  "not-configured": "Email alerts are not switched on for this site yet. The CLI and GitHub Action work without them.",
  "rate-limited": "Too many sign-ups from your network. Try again in an hour.",
  busy: "Sign-ups are paused because a lot of confirm emails went out recently. Try again in an hour.",
  forbidden: "Please use the form on the Breakdate site.",
  "bad-request": "Something was wrong with the form. Reload the page and try again.",
  error: "Something went wrong on our side. Try again in a few minutes.",
} as const;

export type SubscribeErrorCode = keyof typeof SUBSCRIBE_ERRORS;

export function subscribeErrorMessage(code: unknown): string | undefined {
  return typeof code === "string" && Object.hasOwn(SUBSCRIBE_ERRORS, code) ? SUBSCRIBE_ERRORS[code as SubscribeErrorCode] : undefined;
}
