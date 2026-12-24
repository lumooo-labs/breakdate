# Run your own copy

The CLI, the GitHub Action and the agent skill need no server. This page is for the web app in `apps/web`: the web checker, the calendar and the dashboard. It is free to self-host under AGPL-3.0-only. If you run a changed copy as a service, you must share your changes.

You need Node.js 22, a Postgres database, HTTPS, and your own GitHub App for sign-in and private repos. Payments and email are optional.

## Try it on your machine

```sh
git clone https://github.com/lumooo-labs/breakdate.git
cd breakdate
npm ci
npm run build -w @breakdate/data -w @breakdate/core
cd apps/web
npm run db:migrate     # makes a local database in .data/pglite, no server needed
npm run dev            # http://localhost:3000
```

The public pages and the checker work without any settings.

## Settings

[`apps/web/.env.example`](../apps/web/.env.example) lists every setting with a comment, and [`apps/web/README.md`](../apps/web/README.md#environment-variables) says what happens when one is empty. A production server needs at least:

| Setting | What it is |
| --- | --- |
| `NEXT_PUBLIC_SITE_URL` | The https address of your site, no slash at the end. Read when the site is built |
| `DATABASE_URL` | Your Postgres connection string |
| `SESSION_SECRET` | Random text: `openssl rand -base64 32` |
| `ENCRYPTION_KEY` | Random text: `openssl rand -base64 32`. It encrypts the GitHub tokens in the database |
| `GITHUB_APP_ID`, `GITHUB_APP_SLUG`, `GITHUB_APP_PRIVATE_KEY` | From your GitHub App, next section |
| `GITHUB_APP_CLIENT_ID`, `GITHUB_APP_CLIENT_SECRET`, `GITHUB_APP_WEBHOOK_SECRET` | The same |
| `CRON_SECRET` | Random text: `openssl rand -hex 32` |
| `BREAKDATE_INTERNAL_CRON=1` | The server runs its own hourly and daily jobs. Leave it empty on Vercel |

Never commit these values. The app reads them only from the environment and never prints them.

## Your GitHub App

On GitHub: **Settings > Developer settings > GitHub Apps > New GitHub App**, on your account or organization.

| Field | Value |
| --- | --- |
| Callback URL | your address, then `/api/auth/callback` |
| Setup URL | your address, then `/api/github/setup`. Tick **Redirect on update** |
| Webhook URL | your address, then `/api/github/webhook`, with a random secret |
| Request user authorization during installation | off |
| Repository permissions | Contents: read and write. Pull requests: read and write. Metadata: read |
| Account permissions | Email addresses: read-only |
| Events | Pull request |

Then generate a private key and a client secret, and put the values in the settings above. Breakdate writes to a repo only when someone clicks to open a fix pull request, and only to a new branch.

Install the app on the account that owns it too. The public checker then uses that installation to look up public repos at 5,000 GitHub calls an hour instead of 60. It asks for a token that can read repo names and settings, not private code. Without that, set `GITHUB_PUBLIC_TOKEN`.

## Start it

`apps/web/Dockerfile` builds the whole app from the repository root and applies new database migrations each time it starts. breakdate.dev runs from this file.

```sh
docker build -f apps/web/Dockerfile --build-arg NEXT_PUBLIC_SITE_URL=https://your.site -t breakdate-web .
```

Point your host's health check at `/api/health`. Put a reverse proxy with HTTPS in front: sign-in needs it. More on proxies, Vercel and running without Docker: [`apps/web/README.md`](../apps/web/README.md#deploy).

With `BREAKDATE_INTERNAL_CRON=1` the server calls these itself. Otherwise something else must, with the header `Authorization: Bearer <CRON_SECRET>`:

- `/api/cron/scan`, every hour
- `/api/cron/alerts`, once a day

## Email

Alerts and sign-up emails go out through [Resend](https://resend.com). Set `RESEND_API_KEY` and `EMAIL_FROM`. Without them no email is sent.

## Payments

Payments use [Stripe](https://stripe.com), and stay off until you set them up. `npm run stripe:setup -w @breakdate/web` shows the products it would create, and `-- --apply` creates them. Then set `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET` and the price settings it prints. Point a Stripe webhook at `/api/stripe/webhook` with these events:

- `charge.refunded`
- `checkout.session.async_payment_succeeded`
- `checkout.session.completed`
- `customer.subscription.created`
- `customer.subscription.deleted`
- `customer.subscription.updated`
- `invoice.payment_failed`
