// Fixed messages for dashboard redirects (?error=<code>, ?notice=<code>). Owner: web-dashboard.
// Pages look codes up here and show nothing for unknown codes, so the URL can never inject text.

export const ERROR_MESSAGES = {
  forbidden: "That request did not come from this site. Reload the page and try again.",
  "bad-request": "Something in the form was missing or not valid. Try again.",
  "not-found": "That project does not exist, or it belongs to another account.",
  "signin-again": "GitHub needs you to sign in again before Breakdate can read your repos.",
  "app-not-configured": "The Breakdate GitHub App is not set up on this server yet.",
  "no-installation": "Install the Breakdate GitHub App on the account that owns the repo first.",
  "no-repo-access": "Breakdate cannot see that repo. Check that the GitHub App has access to it, then refresh the list.",
  "already-added": "That repo is already in your dashboard.",
  "plan-private": "Private repos need the Care or Agency plan, or a Fix-now pass for one repo.",
  "plan-limit": "You have reached the project limit of your plan. Remove a project or upgrade.",
  "client-name": "A client name can be up to 80 characters.",
  "sync-failed": "Breakdate could not read your GitHub App installations. Try again in a minute.",
  github: "GitHub did not answer as expected. Try again in a minute.",
  "no-app-access": "The Breakdate GitHub App no longer has access to this repo. Add the repo to the installation again.",
  "scan-busy": "A scan of this project is already running. Refresh in a minute.",
  "scan-too-soon": "This project was scanned less than a minute ago.",
  "scan-failed": "The scan did not finish. The reason is shown below.",
  "no-edits": "There is nothing Breakdate can change safely in this repo. Follow the manual steps instead.",
  "branch-moved": "The default branch has new commits since you prepared the fix. Prepare it again, then open the pull request.",
  "pr-limit": "Breakdate opened 5 pull requests for this project in the last 24 hours. Try again tomorrow.",
  "pr-failed": "GitHub refused to create the branch or the pull request. Check that the app can write contents and pull requests on this repo.",
  "unsupported-file": "A file to change is a link or a submodule, so Breakdate left the repo alone. Make that change by hand.",
  "too-large": "This repo is larger than Breakdate can scan (50 MB compressed or 20,000 files).",
  "access-lost":
    "GitHub no longer lists this repo for your account, so Breakdate paused it. If you should still have access, refresh your GitHub access and try again.",
  "repo-replaced": "The repo now at this name is not the one you added. Remove this project and add the repo again.",
  busy: "Another change to your projects is still being saved. Try again in a few seconds.",
  "preview-limit": "You can check 5 private repos a day before buying. Try again tomorrow.",
  "preview-not-needed": "Your plan already covers this repo. Add it as a project instead.",
  "preview-failed": "Breakdate could not check that repo. The reason is shown below.",
} as const;

export type DashboardError = keyof typeof ERROR_MESSAGES;

export const NOTICE_MESSAGES = {
  installed: "The GitHub App is connected. Pick a repo to watch.",
  "install-requested": "Your request to install the app went to an owner of that account. Come back when they approve it.",
  synced: "Your GitHub App installations are up to date.",
  added: "Project added.",
  removed: "Project removed. Its scans and fix pull request records were deleted from Breakdate. Nothing changed on GitHub.",
  scanned: "Scan finished.",
  "pr-opened": "Pull request opened.",
  "client-saved": "Client saved.",
  "alerts-on": "Email alerts for this project are on.",
  "alerts-off": "Email alerts for this project are off.",
  previewed: "Check finished. The counts are below.",
} as const;

export type DashboardNotice = keyof typeof NOTICE_MESSAGES;

const first = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);

export function errorMessage(code: string | string[] | undefined): string | null {
  const c = first(code);
  return c && Object.hasOwn(ERROR_MESSAGES, c) ? ERROR_MESSAGES[c as DashboardError] : null;
}

export function noticeMessage(code: string | string[] | undefined): string | null {
  const c = first(code);
  return c && Object.hasOwn(NOTICE_MESSAGES, c) ? NOTICE_MESSAGES[c as DashboardNotice] : null;
}

export function errorCode(code: string | string[] | undefined): DashboardError | null {
  const c = first(code);
  return c && Object.hasOwn(ERROR_MESSAGES, c) ? (c as DashboardError) : null;
}
