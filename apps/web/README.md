# Breakdate web app

The site, the web checker and the hosted dashboard for Breakdate. Next.js 16 (App Router), React 19,
Drizzle with Postgres, PGlite for local work and tests. Licence: AGPL-3.0-only (see `LICENSING.md`
at the repository root). Made by Lumooo Labs.

## Run it locally

Node 22 is required.

```sh
# from the repository root
npm run build -w @breakdate/data -w @breakdate/core   # the app imports their dist/ builds
cd apps/web
npm run db:migrate     # creates the tables in .data/pglite from drizzle/ (local Postgres in WASM, no server)
npm run dev            # http://localhost:3000
```

No `.env.local` is needed for the public pages. To try sign-in, create a GitHub App (see
`docs/self-hosting.md`), then copy `.env.example` to `.env.local` and fill in at least:

- `GITHUB_APP_CLIENT_ID`, `GITHUB_APP_CLIENT_SECRET` (callback URL `http://localhost:3000/api/auth/callback`)
- `SESSION_SECRET` and `ENCRYPTION_KEY` (`openssl rand -base64 32`). Without them a random value is
  used until the dev server stops, so you are signed out on every restart.

Stop `npm run dev` before running `db:push`, `db:migrate` or `db:generate` against PGlite: only
one process may open `.data/pglite` at a time. Delete `.data/` to start over.

| Command | What it does |
| --- | --- |
| `npm run dev` | Dev server on port 3000 |
| `npm run build` / `npm start` | Production build and server (needs `DATABASE_URL`, or `BREAKDATE_ALLOW_PGLITE=1` to try it on PGlite) |
| `npm test` | Vitest, all tests (each DB test gets its own in-memory Postgres) |
| `npm run typecheck` | `tsc --noEmit` |
| `npm run db:migrate` | Apply the committed `drizzle/` migrations (a fresh PGlite folder, or production Postgres) |
| `npm run db:generate` | After a schema change: write the next SQL migration to `drizzle/`, then commit it |
| `npm run db:push` | Apply `lib/db/schema` straight to the database, no migration file (local experiments only) |
| `npm run report:example` | Rebuild the example client report after `packages/cli/test/fixtures` changes |

To try the production server on PGlite: `npm run db:migrate`, then
`npm run build && BREAKDATE_ALLOW_PGLITE=1 npm start`. `lib/db/migrations.test.ts` fails when
`drizzle/` is behind `lib/db/schema`.

Telemetry is off: the scripts set `NEXT_TELEMETRY_DISABLED=1`.

## Environment variables

All are optional in development. `.env.example` lists every one with a comment. The app reads them
only through `lib/env.ts` (typed, checked on first use, never printed).

| Variable | Used by | Effect when empty |
| --- | --- | --- |
| `NEXT_PUBLIC_SITE_URL` | links, OAuth callback, metadata, HTTPS-only headers | `http://localhost:3000` in dev, `https://breakdate.dev` otherwise. Read at build time |
| `DATABASE_URL` | `lib/db` | PGlite in `apps/web/.data/pglite` in development. **A production server refuses to run** (the database calls fail with a clear error) |
| `BREAKDATE_ALLOW_PGLITE` | `lib/db` | `1` lets a production server use the PGlite folder anyway (a quick trial only: data is lost with the container) |
| `SESSION_SECRET` | session and sign-in cookies, rate-limit salt | random per process in dev. In production sign-in is off, and rate limits use a random key per server process, so each instance counts on its own. The checker and alert sign-up still work |
| `ENCRYPTION_KEY` | stored GitHub tokens (AES-256-GCM) | random per process in dev; **error in production** |
| `GITHUB_APP_ID`, `GITHUB_APP_PRIVATE_KEY` | `lib/github/app.ts` (installation tokens) | dashboard GitHub features off |
| `GITHUB_APP_SLUG` | install link `https://github.com/apps/<slug>/installations/new` | no install link |
| `GITHUB_APP_CLIENT_ID`, `GITHUB_APP_CLIENT_SECRET` | sign in with GitHub | `/signin` says sign-in is not set up |
| `GITHUB_APP_WEBHOOK_SECRET` | `/api/github/webhook` | webhooks refused |
| `GITHUB_PUBLIC_TOKEN` | web checker repo lookups | the app's own token when the GitHub App is installed on its owner's account (`lib/github/public-token.ts`), else unauthenticated calls: 60 an hour from the server's IP |
| `STRIPE_*` | billing | checkout off |
| `RESEND_API_KEY`, `EMAIL_FROM` | `lib/email/send.ts` | no email is sent |
| `SUPPORT_EMAIL` | billing help text | not shown |
| `CRON_SECRET` | `/api/cron/*` | cron routes answer 401 |
| `BREAKDATE_INTERNAL_CRON` | `lib/cron/scheduler.ts` | the server does not run its own jobs; something else must call the cron routes |
| `ADMIN_GITHUB_IDS` | `isAdmin()` | nobody is admin. Numeric GitHub user ids, never logins (a login can be renamed and re-registered by someone else). Your id: `https://api.github.com/users/<login>` |
| `TRUSTED_PROXY_HOPS` | `clientIp()` in `lib/rate-limit.ts`, self-hosting only | 1: one reverse proxy appends the client address to `X-Forwarded-For`. Ignored on Railway and Vercel, which set the client address themselves |

Production also needs HTTPS: session cookies are `Secure` and use the `__Host-` prefix there.
HSTS and `upgrade-insecure-requests` are sent only when `NEXT_PUBLIC_SITE_URL` (at build time)
starts with `https://`, or it is unset on Vercel. A plain http build serves without them.

## Deploy

- **Railway** (what breakdate.dev uses): the service variable
  `RAILWAY_DOCKERFILE_PATH=apps/web/Dockerfile` picks the build, and Railway checks `/api/health`. Set `BREAKDATE_INTERNAL_CRON=1` and `CRON_SECRET`: the
  server then runs `/api/cron/scan` every hour and `/api/cron/alerts` once a day from 07:00 UTC itself
  (`lib/cron/scheduler.ts`).
- **Vercel**: project root `apps/web`. `vercel.json` sets the build command (data and core build
  first, because their `dist/` folders are not committed) and two crons: `/api/cron/alerts` daily
  at 07:00 UTC and `/api/cron/scan` every hour, every day (each run takes 25 projects and skips
  those scanned in the last 6 days, then sends that day's 30, 7 and 1 day project emails). Set `CRON_SECRET`; Vercel sends it as a bearer token.
  Vercel's terms allow its free plan only for non-commercial use.
- **Database**: run `npm run db:migrate -w @breakdate/web` with the direct (not pooled)
  `DATABASE_URL` before the first deploy and after each deploy that changes the schema. It applies
  `apps/web/drizzle/`. Vercel builds do not migrate on their own: preview builds often share the
  production database, and poolers can break migrations. On a database with no tables, database
  calls fail and the server logs say "the database tables are missing". `getDb()` uses
  `prepare: false`, so transaction poolers work for the app itself.
- **Docker**: `Dockerfile` and `docker-compose.yml` (Postgres 17 + app). Railway builds
  breakdate.dev from the Dockerfile. The compose file is untested: no Docker was available. The container applies the migrations, then starts.
  Pass `NEXT_PUBLIC_SITE_URL`, `LEGAL_ENTITY_NAME` and `LEGAL_COUNTRY` as build arguments (compose
  reads them from your shell). The legal pages are static, so they read the last two at build time.

### Self-hosting notes

- Run a reverse proxy (Caddy, nginx, a load balancer) in front. It gives you HTTPS, which
  sign-in needs, and the client address for per-IP rate limits. `next start` on its own keeps
  whatever `X-Forwarded-For` a client sends, so a directly exposed server cannot tell clients
  apart reliably. Compose binds the app to `127.0.0.1:3000` for that reason.
- Behind more than one proxy that appends to `X-Forwarded-For` (for example Cloudflare, then
  nginx), set `TRUSTED_PROXY_HOPS` to that number.
- Per-IP limits key IPv6 clients by their /64 network.
- Plain http on a private network works if `NEXT_PUBLIC_SITE_URL` is empty or `http://...` at
  build time. Sign-in does not work over plain http in production (the cookies are `Secure`).

## For engineers working in this app

Read the root `CONTRIBUTING.md` and `CLAUDE.md` first. Next.js 16 differs from older versions: read
`node_modules/next/dist/docs/` before writing Next code (async `params`, `proxy.ts`, caching).

**Ownership.** web-scaffold owns the shared files: config (`package.json`, `next.config.ts`,
`tsconfig.json`, `vitest.config.ts`, `drizzle.config.ts`, `vercel.json`, `proxy.ts`), `app/layout.tsx`,
`app/(site)/layout.tsx`, `app/not-found.tsx`, `app/error.tsx`, `app/(site)/error.tsx`,
`app/global-error.tsx`, `app/(site)/signin`, `app/(site)/design-system`, `components/ui`, `components/site`,
`lib/db/index.ts`, `lib/db/schema/{index,core}.ts`, `lib/auth`, `app/api/auth`, `lib/env.ts`,
`lib/site.ts`, `lib/metrics.ts`, `lib/repo-files.ts`, `lib/github/app.ts`, `lib/rate-limit.ts`,
`test/helpers`, `.env.example`, `Dockerfile`, `docker-compose.yml` and this README.
Each area owns its routes, `lib/<area>`, `components/<area>` and `lib/db/schema/<area>.ts`:

| Area | Owns |
| --- | --- |
| web-public | `app/(site)` pages (home, calendar, models, errors, pricing, licence keys, for freelancers, FAQ, privacy, terms), `app/robots.ts`, `app/sitemap.ts`, `app/opengraph-image.tsx`, feeds, `lib/public`, `components/public` |
| web-checker | `app/(site)/check`, `app/api/check`, `app/badge`, `lib/checker`, `components/checker`, `lib/db/schema/checker.ts` |
| web-alerts | `app/(site)/alerts`, `app/api/alerts`, `app/api/cron/alerts`, `lib/alerts`, `lib/email`, `components/alerts`, `lib/db/schema/alerts.ts` |
| web-dashboard | `app/app` (except billing and reports), `app/api/projects`, `app/api/github`, `app/api/cron/scan`, `lib/dashboard`, `lib/github` (except `app.ts`), `components/dashboard`, `lib/db/schema/dashboard.ts` |
| web-billing-reports | `app/app/billing`, `app/app/reports`, `app/r` (white-label reports, outside the site chrome on purpose), `app/api/billing`, `app/api/stripe`, `lib/billing`, `lib/reports`, `components/billing`, `components/reports`, `scripts/`, `lib/db/schema/billing.ts` |

Files marked `PLACEHOLDER` or `STUB` belong to the area named at the top: replace them.
Brand icons go in `app/(site)/` (the tab icon is set in `app/(site)/layout.tsx`), never directly
in `app/`: an app-level `favicon.ico`, `icon.*` or `apple-icon.*` would also show on white-label
reports under `/r`. `app/opengraph-image.tsx` sits at the root, and `/r` turns it off with
`openGraph: null`.

**Dashboard routes.** `/api/github/setup` is the GitHub App Setup URL. `/api/github/webhook` is the
GitHub App webhook. `/api/projects` lists projects (GET) and adds one (POST).
`/api/projects/[id]/scan`, `/pull-request` (also takes `swap=1`), `/remove`, `/client` and `/alerts`
(`email=on|off`) are POST only. `GET /api/projects/[id]/patch?base=<sha>[&swap=1]` downloads the fix as a
`.patch`. `POST /api/projects/preview` (`preview=<installationId>:<repoId>`) checks a private repo before
buying, counts only. `GET /app` accepts `?setup_action=` (forwards to `/api/github/setup`) and
`?add=owner/name`. Every POST is same-origin only. Tables in `lib/db/schema/dashboard.ts`: `fix_prs`
(fix pull requests opened), `github_webhook_deliveries` (delivery ids, so a redelivered webhook is
handled once), `project_access`, `dashboard_locks`, `project_alerts` and `repo_previews`.

**Owner scripts** (web-billing-reports): `npm run stripe:setup -w @breakdate/web` (add `-- --apply`
to create the Stripe products) and `npm run stripe:refund-reservations -w @breakdate/web`. Both read
`apps/web/.env.local` and default to a dry run. `npm run report:example -w @breakdate/web` rebuilds
the example report at `/r/example` from `packages/cli/test/fixtures`; run it again whenever those
fixtures change (`scripts/scripts.test.ts` fails until you do).

**Building blocks.**

```ts
import { users, projects, scans } from "@/lib/db/schema";
import { requireUser, getCurrentUser, getSessionUser, sessionCookieName, getUserToken, isSameOriginRequest,
  isCronRequest, jsonError, readBodyLimited, bodyText } from "@/lib/auth";
import { getDb, isMissingTableError, describeDbError } from "@/lib/db";
import { env, requireEnv, features } from "@/lib/env";
import { SITE, PLANS, FOUNDING, RESERVATION, absoluteUrl, formatPlanPrice } from "@/lib/site";
import { count } from "@/lib/metrics";                // count("check_run"), never throws
import { rateLimit, clientIp, rateLimitResponse } from "@/lib/rate-limit";
import { extractRepoArchive, extractTextFiles, RepoArchiveError } from "@/lib/repo-files";
import { getGitHubApp, getInstallationOctokit, githubAppInstallUrl } from "@/lib/github/app";
import { Button, ButtonLink, SubmitButton, Card, Badge, SeverityBadge, ConfidenceBadge, Table, Th, Td,
  Callout, CodeBlock, Countdown, TextField, Field, Input, Select, Textarea, EmptyState } from "@/components/ui";
```

- **Pages that need a user**: `const user = await requireUser({ returnTo: "/app/..." })`. JSON
  routes: `getCurrentUser()` and `jsonError(401, "unauthorized")`. Route handlers that read the
  cookie from the Request: `getSessionUser(req.cookies.get(sessionCookieName())?.value)`. Never
  `verifySessionToken()` alone: it does not see sign-outs (sign out raises `users.session_version`
  and ends every session of that user).
- **Request bodies**: read them with `readBodyLimited(req, maxBytes)`, which stops a chunked upload
  at the limit. `req.text()`, `req.arrayBuffer()` and `req.formData()` buffer everything first.
- **Client IP for rate limits**: `clientIp(req.headers)`. It returns an IPv4 address, an IPv6 /64
  network or "unknown"; see the comment in `lib/rate-limit.ts` for which header it trusts where.
- **Database not set up**: `isMissingTableError(err)` is true when migrations were not applied;
  show "not set up yet" rather than a generic error. `describeDbError(err)` is safe to log.
- **Form posts and other writes**: check `isSameOriginRequest(req)` first.
- **Dates**: every date shown comes from `@breakdate/data` or carries a source link. Show tracker
  dates with `ConfidenceBadge` ("Reported, check vendor"). `Countdown` counts UTC days.
- **Errors** render inline (`Callout tone="danger" role="alert"`, or `TextField error=...`), never in
  a toast.
- **Copy**: plain English, short sentences, no em or en dashes, no hype words, no invented numbers.
- **Styles**: CSS modules plus the tokens in `app/globals.css`. No raw colours or pixel spacing.
  See every component at `/design-system` (not linked, not indexed).
- **Schema**: add tables only in your `lib/db/schema/<area>.ts`, with relative imports. After any
  schema change, run `npm run db:generate -w @breakdate/web` and commit the new file in
  `apps/web/drizzle/` (the first one, `0000_init.sql`, creates 26 tables). `lib/db/migrations.test.ts`
  fails while a schema change has no migration.

**Tests.** Vitest, files next to the code (`*.test.ts`). For a real database:

```ts
import { useTestDb } from "@/test/helpers/db";
const t = useTestDb();   // fresh in-memory PGlite with the full schema before each test
it("adds a project", async () => {
  await t.db.insert(users).values({ githubId: 1, login: "octocat" });
  // code under test that calls getDb() uses the same database
});
```

The schema reaches the test database without migration files: `drizzle-kit/api` diffs an empty
snapshot against `lib/db/schema` and returns the CREATE statements, which run once per worker on a
template database; each test then loads a copy of it (about 65 ms). `test/helpers/tar.ts` builds
GitHub-style `.tar.gz` files for checker and scanner tests. Calling `getDb()` in a test without
`useTestDb()` throws, so tests never touch a real database.
