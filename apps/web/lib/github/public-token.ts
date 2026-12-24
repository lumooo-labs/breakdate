// The token for reading public repos (the checker, badges, and dashboard projects without the app).
//
//   1. GITHUB_PUBLIC_TOKEN, if set.
//   2. Else a token from the GitHub App's own installation: the app installed on the account that owns
//      it. It asks for "metadata: read" only, so it reads public repos at 5,000 calls an hour and
//      cannot read the code of any private repo, not even the owner's.
//   3. Else undefined: unauthenticated calls, 60 an hour per IP.
//
// Never throws and never waits long: a check works without a token, only with a lower limit.
import "server-only";
import { env, features } from "@/lib/env";
import { getGitHubApp, getInstallationOctokit } from "@/lib/github/app";

export interface PublicTokenDeps {
  /** The installation of the app on its owner's account, or null when it is not installed there. */
  homeInstallation?: () => Promise<number | null>;
  /** A "metadata: read" token for that installation. */
  metadataToken?: (installationId: number) => Promise<string>;
  now?: () => number;
  timeoutMs?: number;
}

/** Look again this long after "not installed" or an error, so a new install is picked up without a deploy. */
export const RETRY_MS = 10 * 60_000;
const TIMEOUT_MS = 4_000;

interface Cache {
  installationId?: number;
  retryAt?: number;
}
const store = globalThis as typeof globalThis & { __breakdatePublicToken?: Cache };

async function findHomeInstallation(): Promise<number | null> {
  const { octokit } = getGitHubApp();
  const app = await octokit.request("GET /app");
  const owner = app.data?.owner as { login?: string; type?: string } | null | undefined;
  if (!owner?.login) return null;
  try {
    const res =
      owner.type === "Organization"
        ? await octokit.request("GET /orgs/{org}/installation", { org: owner.login })
        : await octokit.request("GET /users/{username}/installation", { username: owner.login });
    return typeof res.data.id === "number" ? res.data.id : null;
  } catch (err) {
    if ((err as { status?: number }).status === 404) return null;
    throw err;
  }
}

/** @octokit/auth-app caches this token until shortly before it expires. */
async function mintMetadataToken(installationId: number): Promise<string> {
  const octokit = await getInstallationOctokit(installationId);
  const auth = (await (octokit.auth as (opts: object) => Promise<unknown>)({
    type: "installation",
    permissions: { metadata: "read" },
  })) as { token?: unknown };
  if (typeof auth?.token !== "string" || !auth.token) throw new Error("GitHub did not return an installation token.");
  return auth.token;
}

async function fromApp(deps: PublicTokenDeps, cache: Cache): Promise<string | undefined> {
  const id = cache.installationId ?? (await (deps.homeInstallation ?? findHomeInstallation)());
  if (id === null) return undefined;
  cache.installationId = id;
  return (deps.metadataToken ?? mintMetadataToken)(id);
}

export async function getPublicReadToken(deps: PublicTokenDeps = {}): Promise<string | undefined> {
  try {
    const own = env().GITHUB_PUBLIC_TOKEN;
    if (own) return own;
    if (!features.githubApp()) return undefined;
  } catch {
    return undefined;
  }

  const now = deps.now ?? Date.now;
  const cache = (store.__breakdatePublicToken ??= {});
  if (cache.retryAt !== undefined && now() < cache.retryAt) return undefined;

  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const timeout = new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error("timed out")), deps.timeoutMs ?? TIMEOUT_MS);
    });
    const token = await Promise.race([fromApp(deps, cache), timeout]);
    cache.retryAt = token ? undefined : now() + RETRY_MS;
    return token;
  } catch (err) {
    // Forget the installation too: it may have been removed and installed again under a new id.
    cache.installationId = undefined;
    cache.retryAt = now() + RETRY_MS;
    const status = (err as { status?: number }).status;
    console.warn(`[breakdate] no app token for public lookups${status ? ` (GitHub answered ${status})` : ""}. Using unauthenticated lookups for 10 minutes.`);
    return undefined;
  } finally {
    clearTimeout(timer);
  }
}

/** Tests only. */
export function resetPublicToken(): void {
  store.__breakdatePublicToken = undefined;
}
