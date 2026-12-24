# Breakdate

**Know your break date. Fix it first.**

Breakdate finds the lines in your code that break when AI models and dev services shut down, and fixes the safe cases.

On **14 Jan 2027**, OpenAI shuts down gpt-4o, gpt-4o-mini, gpt-4.1 and gpt-4.1-mini, with their dated snapshots and the fine-tunes built on them ([OpenAI deprecations page](https://developers.openai.com/api/docs/deprecations), official). The replacement is gpt-6-luna, and it is not a name swap: at its default reasoning effort it rejects `temperature`, `top_p` and `logprobs`.

[![CI](https://github.com/lumooo-labs/breakdate/actions/workflows/ci.yml/badge.svg)](https://github.com/lumooo-labs/breakdate/actions/workflows/ci.yml)

## Check your project

```sh
npx breakdate check
```

Needs Node.js 20 or later. No sign-up and no API key. Your code never leaves your machine.

Sample output. This is the demo project in [`packages/cli/test/fixtures/basic`](packages/cli/test/fixtures/basic), checked on 22 Dec 2026:

```text
7 findings in 6 files: 6 lines break, 1 line needs a change. Next break: 6 Jan 2027 (in 15 days). 2 lines fixable with npx breakdate fix. Scanned 8 files, skipped 1.

6 Jan 2027, 15 days left: 1 line breaks
  app/speech.py:4:35         manual   tts-1 stops working on 6 Jan 2027 (15 days). Replace with gpt-realtime-2.1-mini.
  Source: https://developers.openai.com/api/docs/deprecations

14 Jan 2027, 23 days left: 5 lines break
  app/chat.py:8:16           fixable  gpt-4o stops working on 14 Jan 2027 (23 days). Replace with gpt-6-luna.
  app/legacy_ft.py:1:15      manual   This fine-tune of gpt-4o-mini-2024-07-18 stops working on 14 Jan 2027 (23 days). Save its answers before then.
  src/agent.ts:6:53          fixable  gpt-4.1-mini stops working on 14 Jan 2027 (23 days). Replace with gpt-6-luna.
  .env.example:2:14          manual   gpt-4o-mini stops working on 14 Jan 2027 (23 days). Replace with gpt-6-luna.
  config/settings.yaml:2:10  manual   gpt-4.1 stops working on 14 Jan 2027 (23 days). Replace with gpt-6-luna.
  Source: https://developers.openai.com/api/docs/deprecations

Changes in the next 90 days:
  14 Jan 2027, 23 days left: 1 line needs a change (OpenAI shuts down gpt-4o)

Run with --all to see every line.
Breakdate 0.1.0. Data as of 22 Dec 2026. Today is 22 Dec 2026.
```

The report opens with the total. Code that already fails comes next, then the next break dates. `npx breakdate check --all` lists every line, with its date and the vendor page the date came from.

## Fix the safe cases

```sh
npx breakdate fix          # dry run: prints the diff and the manual steps
npx breakdate fix --write  # applies the edits
npx breakdate check        # shows what is left
```

```diff
     r = client.chat.completions.create(
-        model="gpt-4o",
+        model="gpt-6-luna",
+        reasoning_effort="none",
         messages=[{"role": "user", "content": question}],
         temperature=0.2,
     )
```

Then run your tests.

### What it finds

- Model IDs that shut down, matched exactly. `gpt-4o` never matches inside `gpt-4o-mini`, and `gpt-4.1` never matches `gpt-4.10`.
- Fine-tuned model IDs, like `ft:gpt-4o-mini-2024-07-18:acme::abc123`.
- Model names in code in any language, including LangChain and Vercel AI SDK code, and in `.env` files, YAML, JSON, TOML and Jupyter notebooks.
- Calls to APIs and services with a shutdown date, where the code shows a clear sign. For example OpenAI's Assistants API, which shut down on 26 Aug 2026 ([OpenAI deprecations page](https://developers.openai.com/api/docs/deprecations)), or the `ubuntu-22.04` runner in a GitHub workflow.
- Parameters next to an affected OpenAI call that gpt-6-luna rejects unless reasoning effort is `"none"`: `temperature`, `top_p`, `top_logprobs`, `logprobs` and Chat Completions `tools`. Also `prompt_cache_retention`.

It skips vendored folders (`node_modules`, `dist`, `.venv` and more), lockfiles, binary files, files over 1 MB and comments. Markdown is skipped unless you add `--include-docs`.

### What it fixes

- **Model ID and reasoning effort.** In Python, JavaScript and TypeScript OpenAI SDK calls it can see, it swaps the model to the vendor's replacement and sets reasoning effort to `"none"`: `reasoning_effort="none"` in Chat Completions, `reasoning: { effort: "none" }` in Responses. It skips the effort when a reasoning setting is already there. This follows [OpenAI's migration quickstart](https://developers.openai.com/api/docs/guides/latest-model/gpt-6-astra#migration-quickstart) and keeps `temperature`, `top_p`, `logprobs` and tools working.
- **Prompt cache setting.** `prompt_cache_retention` becomes `prompt_cache_options` with `ttl` set to `"30m"`.

Running `fix --write` twice changes nothing the second time.

### What it never touches

- **Fine-tune IDs.** gpt-6-luna cannot be fine-tuned. `npx breakdate rescue` saves a fine-tune's answers before it shuts down.
- **Azure deployment names.** In Azure code the model value is your deployment name, so you get a manual step.
- **Env files and config, by default.** Breakdate cannot see the call there to set reasoning effort, so it writes a manual step. `--swap-model-only` changes them anyway, each with a step to set the effort.
- **Your default branch.** The CLI writes files only with `--write`. The GitHub Action never edits code. The hosted dashboard opens a pull request only after you click.

Anything Breakdate is not sure about becomes a manual step with a link to the vendor's docs.

## Run it in CI

```yaml
name: Breakdate
on: [push, pull_request]

jobs:
  breakdate:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v7
      - uses: lumooo-labs/breakdate-action@v0
        with:
          fail-within: 30d
```

The job fails when a line breaks within 30 days. The most urgent lines get annotations (GitHub shows up to 10 of each kind), and the job summary lists up to 300 lines by date, with a source for each. `npx breakdate check --all` lists them all. No API key, no network calls. Inputs, SARIF upload and a weekly schedule: [action README](packages/action/README.md).

Any other CI: `npx breakdate check --fail-within 30d` exits with code 1 when something breaks within 30 days. `--sarif`, `--json` and `--markdown` give machine output.

## Badge

```sh
npx breakdate badge
```

prints a badge for the repo in your git remote:

```md
[![Breakdate](https://breakdate.dev/badge/OWNER/REPO.svg)](https://breakdate.dev/check/OWNER/REPO)
```

It shows the next break date for a public repo, from the web checker.

## More free tools

| Tool | What it does |
| --- | --- |
| `npx breakdate calendar` | Upcoming shutdowns from the dataset, with sources |
| `npx breakdate rescue` | `--list` shows your fine-tuned models with their shutdown dates. `--model <id> --prompts prompts.jsonl --out saved.jsonl` replays your prompts and saves the answers, usage and timings before the model shuts down, so you have a baseline. Run it again to resume. Reads `OPENAI_API_KEY` and never prints it |
| [Agent skill](skill/) | Teaches Claude Code, Codex, Cursor and other agents to check, fix, handle manual steps and run your tests |
| [Web checker](https://breakdate.dev) | Paste a public GitHub repo, get the same report in your browser |
| [Calendar](https://breakdate.dev/calendar) | Every dated event, grouped by month |
| [Email alerts](https://breakdate.dev/alerts) | An email 30, 7 and 1 day before a repo's break date |
| [The Switch List](lists/switchlist/) | Upcoming switch-offs, price rises and free-tier cuts for AI models and dev services, as a list, a calendar feed and a weekly email |

## Many projects? The hosted dashboard

For freelancers and agencies who look after many AI apps: [breakdate.dev/for-freelancers](https://breakdate.dev/for-freelancers). Sign in with GitHub and connect repos through the Breakdate GitHub App. You see every project's next break date in one list, open fix pull requests from Breakdate's own app identity, and send each client a monthly report.

Free for up to 3 public repos. Care is $29/month for 10 projects with private repos and client reports. Agency is $79/month for 50 projects with white-label reports. Fix-now is $19 once for one private repo for 30 days. [Pricing](https://breakdate.dev/pricing)

## The dataset

<!-- breakdate:dataset:start -->
Data as of 22 Dec 2026: 520 dated events from 31 providers. 500 official, 20 reported.

| Provider | Events | Official | Reported, check vendor |
| --- | ---: | ---: | ---: |
| Azure OpenAI | 160 | 150 | 10 |
| OpenAI | 149 | 149 | 0 |
| Google | 48 | 48 | 0 |
| Mistral | 38 | 36 | 2 |
| Google Vertex AI | 33 | 30 | 3 |
| AWS Bedrock | 26 | 25 | 1 |
| Anthropic | 21 | 21 | 0 |
| Other AI providers: Abliteration, Cohere and DashScope | 4 | 0 | 4 |
| Developer services (21 providers): shutdowns, endpoint retirements, price changes | 41 | 41 | 0 |
| **Total** | **520** | **500** | **20** |

Generated from `packages/data` by `node .github/scripts/readme-dataset.mjs --write`. CI fails if this table is out of date.
<!-- breakdate:dataset:end -->

Every event has at least one source link and the date we read it. **Official** means we read the date on the vendor's own page. **Reported, check vendor** means the date comes from a community tracker ([LiteLLM's model list](https://github.com/BerriAI/litellm)), and every Breakdate tool labels it that way. The events live in [`packages/data/src/events`](packages/data/src/events).

### Add or fix an event

1. Find the vendor's own page that states the date. No source, no event.
2. Open a [new event issue](https://github.com/lumooo-labs/breakdate/issues/new?template=new-event.yml) with the date, the models or service, and the source link. Or send a pull request that adds the event to `packages/data/src/events/`.
3. A date that is not on the vendor's own page can still go in, as a reported date with its source.

[CONTRIBUTING.md](CONTRIBUTING.md) has the steps and the tests to run.

## Privacy and telemetry

- **No telemetry.** The CLI, the GitHub Action and the agent skill collect nothing. `check`, `fix`, `calendar` and `badge` make no network requests: the dataset ships inside the package. `rescue` is the only command that uses the network: it calls OpenAI with your key. `--list` reads the list of your models, and `--model` asks before it sends any prompt (unless you pass `--yes`).
- **Web checker.** It reads public repos only. It stores the findings and a short fix preview, not a copy of your code.
- **breakdate.dev** uses no tracking cookies and no third-party analytics. It counts events per day, like checks run and badges served, with no personal data.

## What is in this repo

| Folder | What it is | Licence |
| --- | --- | --- |
| [`packages/data`](packages/data) | The dataset of dated breakages | MIT |
| [`packages/core`](packages/core) | The scanner and fixer: pure TypeScript, no file system, no network, no clock | MIT |
| [`packages/cli`](packages/cli) | `npx breakdate` | MIT |
| [`packages/action`](packages/action) | The GitHub Action, released as `lumooo-labs/breakdate-action` | MIT |
| [`skill`](skill) | The agent skill | MIT |
| [`apps/web`](apps/web) | breakdate.dev: web checker, calendar, badge and the hosted dashboard | AGPL-3.0-only |
| [`lists/switchlist`](lists/switchlist) | The Switch List | CC BY 4.0 |
| [`docs`](docs) | [FAQ](docs/faq.md) and [how to run your own copy](docs/self-hosting.md) | |

## Licences

- **MIT** for `packages/*` and `skill/`. Use them anywhere.
- **AGPL-3.0-only** for `apps/web`. You can self-host it for free. If you run a changed copy as a service, you must share your changes.
- **CC BY 4.0** for `lists/switchlist`. Reuse it with credit.

Details: [LICENSING.md](LICENSING.md). Copyright 2026 Lumooo Labs.

## Help and contributing

- Questions and ideas: [GitHub Discussions](https://github.com/lumooo-labs/breakdate/discussions). Answers to common questions: [FAQ](docs/faq.md).
- A wrong date, a false positive or a bug: [open an issue](https://github.com/lumooo-labs/breakdate/issues/new/choose).
- Security problems: report them privately, see [SECURITY.md](SECURITY.md).
- [Contributing guide](CONTRIBUTING.md) and [Code of Conduct](CODE_OF_CONDUCT.md).

Made by Lumooo Labs.
