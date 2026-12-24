// Settings that are not flags. The public site address is read from the environment so it can change
// before launch without a new release.

/** Default public site. The domain is not bought yet, so this can be overridden. */
export const DEFAULT_SITE_URL = "https://breakdate.dev";
export const REPO_URL = "https://github.com/lumooo-labs/breakdate";
export const ACTION_REF = "lumooo-labs/breakdate-action";
/** OpenAI deprecations page: the official source for OpenAI shutdown dates. */
export const OPENAI_DEPRECATIONS_URL = "https://developers.openai.com/api/docs/deprecations";

export class UsageError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "UsageError";
  }
}

/** Normalise a site base URL: http(s) only, no trailing slash. Throws a UsageError on anything else. */
export function normalizeSiteUrl(raw: string, from: string): string {
  let u: URL;
  try {
    u = new URL(raw.trim());
  } catch {
    throw new UsageError(`${from} must be a full URL like https://breakdate.dev. Got "${raw}".`);
  }
  if (u.protocol !== "https:" && u.protocol !== "http:") {
    throw new UsageError(`${from} must start with https:// or http://. Got "${raw}".`);
  }
  if (u.username || u.password) throw new UsageError(`${from} must not contain a user name or password.`);
  u.search = "";
  u.hash = "";
  return u.toString().replace(/\/+$/, "");
}

/** Site base URL: BREAKDATE_SITE_URL if set, else the default. */
export function siteUrl(env: Record<string, string | undefined>): string {
  const v = env.BREAKDATE_SITE_URL;
  return v && v.trim() ? normalizeSiteUrl(v, "BREAKDATE_SITE_URL") : DEFAULT_SITE_URL;
}

/**
 * The one tip after a text report. It points at the page that explains the paid use. A bad
 * BREAKDATE_SITE_URL falls back to the default site with a warning, so it never fails a check.
 */
export function tipLine(env: Record<string, string | undefined>): { text: string; warning?: string } {
  let site = DEFAULT_SITE_URL;
  let warning: string | undefined;
  try {
    site = siteUrl(env);
  } catch (e) {
    warning = `${(e as Error).message} Using ${DEFAULT_SITE_URL} for the tip.`;
  }
  const text = `Look after client apps? One dashboard and a monthly client report: ${site}/for-freelancers`;
  return warning ? { text, warning } : { text };
}

/** True unless BREAKDATE_NO_TIPS is set to something other than "", "0" or "false". */
export function tipsEnabled(env: Record<string, string | undefined>): boolean {
  const v = env.BREAKDATE_NO_TIPS;
  return v === undefined || v === "" || v === "0" || v.toLowerCase() === "false";
}
