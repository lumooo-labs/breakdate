// The Breakdate GitHub App (@octokit/app), created on first use. Owner: web-scaffold.
//
//   const app = getGitHubApp();                      // app JWT auth: app.octokit.request("GET /app")
//   const octokit = await getInstallationOctokit(id); // installation token: octokit.request("GET /installation/repositories")
//
// Throws EnvError if GITHUB_APP_ID or GITHUB_APP_PRIVATE_KEY is missing; check features.githubApp() first
// when the feature is optional. User-to-server calls use getUserToken() from lib/auth instead.
import "server-only";
import { App } from "@octokit/app";
import { env, requireEnv } from "@/lib/env";

const store = globalThis as typeof globalThis & { __breakdateGitHubApp?: App };

export function getGitHubApp(): App {
  if (store.__breakdateGitHubApp) return store.__breakdateGitHubApp;
  const e = env();
  const app = new App({
    appId: requireEnv("GITHUB_APP_ID"),
    privateKey: requireEnv("GITHUB_APP_PRIVATE_KEY"),
    ...(e.GITHUB_APP_CLIENT_ID && e.GITHUB_APP_CLIENT_SECRET
      ? { oauth: { clientId: e.GITHUB_APP_CLIENT_ID, clientSecret: e.GITHUB_APP_CLIENT_SECRET } }
      : {}),
    ...(e.GITHUB_APP_WEBHOOK_SECRET ? { webhooks: { secret: e.GITHUB_APP_WEBHOOK_SECRET } } : {}),
  });
  store.__breakdateGitHubApp = app;
  return app;
}

/** An Octokit authenticated as one installation of the app (tokens are cached and renewed by Octokit). */
export async function getInstallationOctokit(installationId: number) {
  return getGitHubApp().getInstallationOctokit(installationId);
}

/** Where a user installs the app: https://github.com/apps/<slug>/installations/new */
export function githubAppInstallUrl(): string {
  return `https://github.com/apps/${encodeURIComponent(requireEnv("GITHUB_APP_SLUG"))}/installations/new`;
}

/** Tests only: forget the cached app after changing env. */
export function resetGitHubApp(): void {
  store.__breakdateGitHubApp = undefined;
}
