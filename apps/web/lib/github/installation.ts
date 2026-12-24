// Installation access tokens for the Breakdate GitHub App. Owner: web-dashboard.
// The token acts as the app ("breakdate[bot]"), limited to the repos the installation covers.
// @octokit/auth-app caches tokens until shortly before they expire, so repeated calls are cheap.
import "server-only";
import { getInstallationOctokit } from "@/lib/github/app";

interface InstallationAuth {
  token: string;
}

/** A token for one installation. Throws EnvError when the app is not configured. */
export async function getInstallationToken(installationId: number): Promise<string> {
  const octokit = await getInstallationOctokit(installationId);
  const auth = (await (octokit.auth as (opts: { type: "installation" }) => Promise<unknown>)({ type: "installation" })) as InstallationAuth;
  if (!auth || typeof auth.token !== "string" || auth.token.length === 0) {
    throw new Error("GitHub did not return an installation token.");
  }
  return auth.token;
}
