// Sign-in error codes passed to /signin?error=..., with the text shown for each. Owner: web-scaffold.
// The page shows only these fixed messages; it never echoes text from the URL.

export const SIGN_IN_ERRORS = {
  state: "Sign-in took too long or started in another tab. Please try again.",
  denied: "GitHub sign-in was cancelled. Nothing was changed.",
  github: "GitHub did not complete the sign-in. Please try again in a minute.",
  "not-configured": "Sign-in is not set up on this server yet. The owner needs to add the GitHub App settings.",
  server: "Something went wrong on our side. Please try again.",
} as const;

export type SignInError = keyof typeof SIGN_IN_ERRORS;

export function signInErrorMessage(code: string | null | undefined): string | null {
  if (!code || !Object.hasOwn(SIGN_IN_ERRORS, code)) return null;
  return SIGN_IN_ERRORS[code as SignInError];
}
