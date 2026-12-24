# Security

## Report a problem privately

Please do not open a public issue for a security problem. Use GitHub's private reporting instead. You do not need an email address, only a GitHub account.

1. Open [Report a vulnerability](https://github.com/lumooo-labs/breakdate/security/advisories/new). You can also get there from the **Security** tab of this repository: **Advisories**, then **Report a vulnerability**.
2. Fill in the form: what is wrong, where, how to reproduce it, and what someone could do with it.
3. Click **Submit report**.

Only the maintainers can see your report. We reply in the same thread on GitHub.

For the GitHub Action, use the same form here. The action's source lives in this repository under `packages/action`.

## What we do with a report

- We confirm we got it within 7 days.
- We tell you whether we can reproduce it and what we plan to do.
- We fix it in a private fork when the fix is not trivial, then release it and publish an advisory.
- We credit you in the advisory if you want, under your GitHub name. Tell us if you prefer not to be named.

We do not run a paid bug bounty.

## What is in scope

- `packages/cli` (`npx breakdate`), `packages/core`, `packages/data` and `packages/action`. For example: a crafted file in a scanned repo that makes `breakdate fix --write` write outside the project, a path that escapes the project folder, or a way to make the action leak a secret.
- `apps/web`, the code behind breakdate.dev: sign-in, sessions, the GitHub App, stored tokens, billing webhooks, the web checker's repo download, and white-label report links.
- The hosted service at breakdate.dev, within the limits below.

Out of scope: dates that are wrong in the dataset (please use the [new event form](https://github.com/lumooo-labs/breakdate/issues/new?template=new-event.yml)), findings Breakdate gets wrong (use the [false positive form](https://github.com/lumooo-labs/breakdate/issues/new?template=false-positive.yml)), missing security headers with no real impact, and reports from automated scanners with no proof of a problem.

## Testing the hosted service

- Use your own GitHub account, your own repos and Stripe test cards only.
- Do not read, change or delete anyone else's data. If you reach another person's data by accident, stop, and tell us in your report.
- No denial-of-service tests, no spam, and no load testing.
- Do not use social engineering against anyone.

You can also run your own copy of `apps/web` (see [docs/self-hosting.md](docs/self-hosting.md)) and test that as hard as you like.

## Supported versions

We fix security problems in the latest release of the CLI on npm, the latest `v0` tag of the GitHub Action, and the code running on breakdate.dev. Please update to the latest version before you report.
