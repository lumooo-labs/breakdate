# Breakdate FAQ

Short answers to common questions. Something missing? Ask in [GitHub Discussions](https://github.com/lumooo-labs/breakdate/discussions).

## The basics

### What does Breakdate do?

It finds the lines in your code that stop working when an AI model or a developer service shuts down, tells you the date, and fixes the safe cases. The next big date is 14 Jan 2027, when OpenAI shuts down gpt-4o, gpt-4o-mini, gpt-4.1 and gpt-4.1-mini, with their snapshots and fine-tunes ([OpenAI deprecations page](https://developers.openai.com/api/docs/deprecations)).

### How do I run it?

```sh
npx breakdate check          # list what breaks, by date
npx breakdate fix            # show the safe fixes as a diff
npx breakdate fix --write    # apply them
```

You need Node.js 20 or later. No account and no API key.

### What does it cost?

The CLI, the GitHub Action, the agent skill, the web checker for public repos, the badge, the calendar and email alerts are free. The hosted dashboard is free for up to 3 public repos. Paid plans are for people who look after many apps: Care is $29/month (10 projects, private repos, client reports), Agency is $79/month (50 projects, white-label reports), and Fix-now is $19 once (one private repo for 30 days). See [breakdate.dev/pricing](https://breakdate.dev/pricing).

## What it scans

### Which files does it read?

Code in any language, `.env` files, JSON, YAML, TOML and INI config, and Jupyter notebooks. Inside a git repo, the CLI reads the files git knows about and skips ignored ones.

It skips:

- vendored and build folders: `node_modules`, `dist`, `build`, `.next`, `vendor`, `venv`, `.venv`, `__pycache__`, `coverage` and similar,
- lockfiles, binary files, minified files and files over 1 MB,
- Markdown and text files, unless you add `--include-docs`,
- comments. A model name in a comment is never reported.

Add your own skips with `--ignore <glob>`, for example `--ignore fixtures` or `--ignore "src/legacy/**"`.

### What does it look for?

- Model IDs that shut down, matched exactly: `gpt-4o` never matches inside `gpt-4o-mini`.
- Fine-tuned model IDs, like `ft:gpt-4o-mini-2024-07-18:acme::abc123`.
- Calls to APIs and services with a shutdown date, where the code shows a clear sign. For example OpenAI's Assistants API, which shut down on 26 Aug 2026 ([OpenAI deprecations page](https://developers.openai.com/api/docs/deprecations)), or the `ubuntu-22.04` runner in a GitHub workflow.
- Settings next to an affected OpenAI call that the replacement model rejects: `temperature`, `top_p`, `top_logprobs`, `logprobs`, Chat Completions `tools`, and `prompt_cache_retention`.
- Which provider a file talks to (OpenAI, Azure OpenAI, Google, Vertex AI, Anthropic, AWS Bedrock), so it uses that provider's date.

### Which providers and services does it know?

Model shutdowns from OpenAI, Azure OpenAI, Google (Gemini API and Vertex AI), Anthropic, Mistral and AWS Bedrock, read on their own pages. A few more come from a community list and are marked "reported, check vendor". It also lists dated shutdowns, endpoint retirements and price changes for developer services such as Heroku, Cloudflare, Firebase and GitHub. The [README](../README.md#the-dataset) has the counts per provider, and the [calendar](https://breakdate.dev/calendar) has every date.

### What do "official" and "reported, check vendor" mean?

**Official**: we read the date on the vendor's own page, and the source link goes there. **Reported, check vendor**: the date comes from a community tracker, not the vendor. It is probably right, but check with the vendor before you plan around it.

### How fresh are the dates?

Each release of the CLI and the action carries the dataset as of its release. `npx breakdate --version` prints the date of the data. Use `npx breakdate@latest` to get the newest, and `@v0` for the action.

### I got "model_not_found". Has my model been shut down?

Maybe not. OpenAI says a `model_not_found` error alone does not confirm retirement. Check the model ID for typos first, then check the project your key belongs to has access to that model, then check the [deprecations page](https://developers.openai.com/api/docs/deprecations).

## Fixes

### What does `fix` change?

Only cases it is sure about, following the vendor's own migration notes:

- In Python, JavaScript and TypeScript OpenAI SDK calls it can see, it changes the model to the vendor's replacement (gpt-6-luna for the 14 Jan 2027 models) and sets reasoning effort to `"none"`, unless the call already sets a reasoning option.
- It replaces `prompt_cache_retention` with `prompt_cache_options` and `ttl` `"30m"`.

`fix` without `--write` only prints the diff. `--write` writes only the files that change, keeps their line endings and refuses to write a file that changed after it was read. Running it twice changes nothing the second time.

### Why set reasoning effort to "none"?

gpt-6-luna defaults to reasoning effort `"medium"`. At any effort other than `"none"`, it rejects `temperature`, `top_p` and `top_logprobs`, and in Chat Completions also `logprobs`. Chat Completions function calling on gpt-6-luna needs effort `"none"` too. Setting `"none"` keeps your existing settings working and stays closest to how the old model behaved. This comes from OpenAI's [migration quickstart](https://developers.openai.com/api/docs/guides/latest-model/gpt-6-astra#migration-quickstart). You can raise the effort later, once you remove those settings.

### What does it never change?

- **Fine-tune IDs.** gpt-6-luna cannot be fine-tuned. `npx breakdate rescue` replays your prompts against the fine-tune and saves the answers, usage and timings, so you have a baseline to test a replacement against.
- **Azure deployment names.** In Azure code the model value is your deployment name, not a model ID, so you get a manual step.
- **Env files and config, by default.** Breakdate cannot see the call there to set reasoning effort. `--swap-model-only` changes them anyway, each with a manual step.
- **Comments and docs.** Comments are never reported. Docs are scanned only with `--include-docs`, and never edited. Anything else it is not sure about becomes a manual step with a link to the vendor's docs.

### Does it push to my repo?

The CLI only writes files on your machine, and only with `--write`. The GitHub Action never changes code. The hosted dashboard never pushes to your default branch: it opens a pull request on a new branch, from Breakdate's own app identity, only after you click.

### Should I still test after a fix?

Yes. Run your tests and try the app. The new model answers differently from the old one, and no tool can promise the same output.

## False positives

### It flagged a line that is fine. What now?

Open a [false positive issue](https://github.com/lumooo-labs/breakdate/issues/new?template=false-positive.yml) with the line and a few lines around it. Until it is fixed, skip the path with `--ignore`. Common causes: a model name used as plain text that is not a model setting, a model your code calls at a provider that is not shutting it down, or test data.

### Why does it show a different date for Azure?

Azure OpenAI retires models on its own schedule, which often differs from OpenAI's. In files that talk to Azure, Breakdate uses Azure's date. Where a file talks to both and it cannot tell which one a line uses, it says so.

## Privacy

### Does my code leave my machine?

Not with the CLI, the GitHub Action or the agent skill. `check`, `fix`, `calendar` and `badge` make no network requests: the dataset ships inside the package. `rescue` is the only command that uses the network: it calls OpenAI with your key. `--list` reads the list of your models, and `--model` asks before it sends any prompt (unless you pass `--yes`).

### What does the web checker see?

Only public GitHub repos. It downloads the repo's archive from GitHub, scans it in memory, and stores the findings and a short fix preview (a few lines around each safe edit), so the result page loads quickly and can be shared. It does not keep a copy of the repo.

### What does the dashboard see?

The repos you choose when you install the Breakdate GitHub App, and nothing else. It needs read access to scan them and write access to open fix pull requests on a new branch. Your GitHub sign-in token is stored encrypted. You can remove the app from any repo in your GitHub settings at any time.

### Is there telemetry or tracking?

No telemetry in the CLI, the action or the skill. breakdate.dev uses no tracking cookies and no third-party analytics. It counts events per day, like checks run and badges served, with no personal data.

## Billing

### How do I cancel?

On the dashboard's billing page, open the billing portal and cancel. Your plan runs to the end of the period you paid for. No email or call needed.

### Can I get the $5 licence-keys reservation back?

Yes. It is refundable on request, in full.

### Where do I ask a billing question?

Write to the support address shown on [breakdate.dev/faq](https://breakdate.dev/faq). Support happens in writing, through email and GitHub. There are no calls and no chat widget.

## Self-hosting

### Can I run my own copy?

Yes. The CLI, action, skill and dataset are MIT: use them anywhere. The web app (`apps/web`) is AGPL-3.0-only: you can self-host it for free, and if you run a changed copy as a service, you must share your changes.

### What does self-hosting need?

Node.js 22, a Postgres database, and a GitHub App of your own for sign-in and repo access. Stripe and Resend are optional: without them, billing and email stay off. [self-hosting.md](self-hosting.md) has the steps, and [`apps/web/.env.example`](../apps/web/.env.example) lists every setting. breakdate.dev itself is built from `apps/web/Dockerfile`. The `docker-compose.yml` next to it has not been tested yet.

### Can I use the dataset in my own tool?

Yes, under MIT. The events are in [`packages/data/src/events`](../packages/data/src/events), and `npm run build -w @breakdate/data` writes them all to `packages/data/dist/events.json`. The [Switch List](../lists/switchlist/) offers a calendar feed and a JSON feed under CC BY 4.0.

## Contributing

### A date is wrong or missing. How do I tell you?

Open a [new event issue](https://github.com/lumooo-labs/breakdate/issues/new?template=new-event.yml) with the date and a link to the page that states it. Every date needs a source. [CONTRIBUTING.md](../CONTRIBUTING.md) explains how to send a pull request instead.
