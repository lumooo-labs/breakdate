// Facts the /privacy page states, kept apart from the page so tests can check them against the code.
// Owner: web-public. privacy-facts.test.ts fails if the retention numbers drift from lib/alerts/cron.ts.

/** How long alert data is kept. Same values as lib/alerts/cron.ts (owned by web-alerts). */
export const ALERT_RETENTION = {
  /** UNCONFIRMED_RETENTION_DAYS: addresses that never confirm are deleted after this. */
  unconfirmedDays: 30,
  /** EMAIL_LOG_RETENTION_DAYS: email_log rows are deleted after this (about 13 months). */
  emailLogDays: 400,
} as const;

export interface Processor {
  name: string;
  role: string;
  gets: string;
  /** The company's own privacy policy. */
  policy: string;
}

/** Who else handles data for breakdate.dev. Keep in step with the services breakdate.dev really uses. */
export const PROCESSORS: readonly Processor[] = [
  {
    name: "Railway",
    role: "Hosts the site",
    gets: "Every request to the site, so it sees IP addresses in its request logs.",
    policy: "https://railway.com/legal/privacy",
  },
  {
    name: "Neon",
    role: "Runs the database",
    gets: "The data this page lists as stored by us.",
    policy: "https://neon.com/privacy-policy",
  },
  {
    name: "Resend",
    role: "Sends confirmation and alert emails",
    gets: "Your email address and the text of each email we send you.",
    policy: "https://resend.com/legal/privacy-policy",
  },
  {
    name: "Stripe",
    role: "Takes payments",
    gets: "Your card details and billing email, entered on Stripe's own checkout page.",
    policy: "https://stripe.com/privacy",
  },
  {
    name: "GitHub",
    role: "Sign-in, repo access and public repo archives",
    gets: "Your sign-in, the repos you give the Breakdate GitHub App, and requests for the public repo archives the checker reads.",
    policy: "https://docs.github.com/en/site-policy/privacy-policies/github-general-privacy-statement",
  },
];
