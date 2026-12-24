# Breakdate GitHub Action

**Know your break date. Fix it first.**

Breakdate finds the lines in your code that break when AI models and dev services shut down. For example, OpenAI shuts down gpt-4o, gpt-4o-mini, gpt-4.1 and gpt-4.1-mini (and their snapshots and fine-tunes) on 14 Jan 2027 ([OpenAI deprecations page](https://developers.openai.com/api/docs/deprecations)).

This action scans your checkout and:

- adds an annotation on each line that breaks,
- writes a job summary grouped by date, with days left and a source link for every date,
- can write a SARIF file for GitHub code scanning,
- can fail the job a set number of days before a break date.

It reads your code on the runner and makes no network calls. Nothing is uploaded. No API key is needed.

## Basic check

```yaml
name: Breakdate
on: [push, pull_request]

jobs:
  breakdate:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v7
      - uses: lumooo-labs/breakdate-action@v0
```

Lines that break show as warnings. The job passes.

## Fail CI 30 days before a break date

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

The job fails when any line breaks within 30 days, or has already broken. Those lines show as errors. Lines that break later show as warnings.

### Skip test fixtures and examples

Some files keep old model IDs on purpose, like test fixtures or a changelog. Skip them with `ignore`, so `fail-within` only looks at code that runs:

```yaml
      - uses: lumooo-labs/breakdate-action@v0
        with:
          fail-within: 30d
          ignore: |
            tests/fixtures
            examples/**
            *_test.py
```

Patterns are relative to `path`. A name without a slash, like `fixtures`, matches that folder or file anywhere. `*` matches inside one folder name and `**` across folders. These are the same patterns as `npx breakdate check --ignore`.

## Upload to code scanning (SARIF)

```yaml
name: Breakdate
on:
  push:
    branches: [main]
  pull_request:

permissions:
  contents: read
  security-events: write

jobs:
  breakdate:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v7
      - uses: lumooo-labs/breakdate-action@v0
        with:
          sarif: breakdate.sarif
      - uses: github/codeql-action/upload-sarif@v4
        with:
          sarif_file: breakdate.sarif
          category: breakdate
```

Findings then appear in the Security tab. Code scanning is available on public repositories, and on private ones with GitHub Code Security. If you also set `fail-within`, add `if: always()` to the upload step so the report still uploads when the check fails.

The SARIF file matches `npx breakdate check --sarif`: same rule IDs, levels and fingerprints. You can switch between the CLI and the action without alerts closing and opening again. In SARIF, a line that breaks is an error when its date is past or inside `fail-within`, and a warning otherwise. Lines that need a change are warnings, and notes are `note`. Annotations use errors only for lines that make the step fail.

## Weekly check

Break dates get closer even when your code does not change. A weekly run catches that.

```yaml
name: Breakdate weekly
on:
  schedule:
    - cron: "0 7 * * 1" # Mondays, 07:00 UTC
  workflow_dispatch:

jobs:
  breakdate:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v7
      - uses: lumooo-labs/breakdate-action@v0
        with:
          fail-within: 30d
```

In a public repository, GitHub turns off scheduled workflows after 60 days with no repository activity. Turn it back on from the Actions tab.

## Use the outputs

```yaml
      - id: breakdate
        uses: lumooo-labs/breakdate-action@v0
      - if: steps.breakdate.outputs.breaking != '0'
        env:
          DATE: ${{ steps.breakdate.outputs.earliest-date }}
          DAYS: ${{ steps.breakdate.outputs.days-left }}
        run: echo "First break date: $DATE ($DAYS days left)"
```

## Inputs

| Input | Default | What it does |
| --- | --- | --- |
| `path` | `.` | Folder to scan, relative to the repository root. It must be inside the checkout. |
| `fail-within` | empty | Fail the step when a line breaks within this many days, or has already broken, for example `30d` or `4w`. Empty means never fail. |
| `within` | empty | Only report break dates within this many days, for example `90d`. Dates already past, and lines that make `fail-within` fail, are always reported. |
| `ignore` | empty | Paths to skip, relative to `path`. One per line or separated by commas. |
| `include-docs` | `false` | Also scan Markdown and text files. |
| `sarif` | empty | Write a SARIF 2.1.0 file to this path inside the checkout. |
| `summary` | `true` | Write the job summary. |
| `tips` | `true` | End the job summary with one line about free email alerts on breakdate.dev. |

## Outputs

| Output | Example | Meaning |
| --- | --- | --- |
| `earliest-date` | `2027-01-14` | First date a line breaks. Empty when nothing breaks. |
| `days-left` | `23` | Days from today (UTC) to `earliest-date`. Negative once the date has passed. |
| `findings` | `5` | Findings of any kind, including parameter notes. |
| `breaking` | `3` | Lines that stop working on a break date. |

The outputs count what the action reports. With `within` set, lines after the window are not counted, unless they make `fail-within` fail.

## What it looks for

- Model IDs that shut down, with exact matching: `gpt-4o` does not match inside `gpt-4o-mini`.
- Fine-tuned model IDs (`ft:gpt-4o-...`). These cannot move to gpt-6-luna. Save their answers first with `npx breakdate rescue`.
- Model names in `.env` files, config, notebooks and code.
- Parameters near an affected call that gpt-6-luna rejects unless reasoning effort is `"none"`: `temperature`, `top_p`, `top_logprobs`, `logprobs` and Chat Completions `tools`. Also `prompt_cache_retention`, which becomes `prompt_cache_options`.

Vendored and build folders (`node_modules`, `dist`, `build`, `.venv` and similar), lockfiles, binary files and files over about 1 MB of text (1,048,576 characters) are skipped. In a git checkout it scans the files `git ls-files` lists, so ignored files are skipped too. The files read are the same as for `npx breakdate check`, so both report the same lines.

## Annotation limits

GitHub shows at most 10 annotations of each kind (error, warning, notice) per step. The action annotates the most urgent lines first: dates still to come, nearest first, then dates already past, most recent first. It keeps one error slot for the failure message. The job summary lists up to 300 lines, in the same order, and the log lists every line. The log also says how many annotations were left out.

## Where the dates come from

Every date comes from the Breakdate dataset bundled into this action. Each event links to its source. Dates from a vendor page are marked official. Dates from community trackers are marked "reported, check vendor". The summary shows the date the dataset was last checked. Use `@v0` to get dataset updates with each release.

To see what the check will say on a future day, set `BREAKDATE_TODAY` on the step:

```yaml
      - uses: lumooo-labs/breakdate-action@v0
        env:
          BREAKDATE_TODAY: "2027-01-10"
        with:
          fail-within: 30d
```

## Fixing what it finds

The action never changes your code. On your machine:

```sh
npx breakdate fix          # shows the diff for the safe cases
npx breakdate fix --write  # applies it
npx breakdate check        # confirms what is left
```

Then run your tests. Anything Breakdate cannot change safely is printed as a manual step with a link to the vendor's migration guide.

## Email alerts

The last line of the job summary links to free email alerts: one email 30, 7 and 1 day before a public repo's first break date. Set `tips: false` to leave that line out. It is the only link to breakdate.dev the action writes, and the action itself never calls it.

## Development

The source lives in [lumooo-labs/breakdate](https://github.com/lumooo-labs/breakdate) under `packages/action`. Build it with `npm run build -w @breakdate/action`. That writes `dist/index.js`, one file with every dependency bundled in, and `dist/licenses.txt` for the bundled third-party code.

In the release repository (`lumooo-labs/breakdate-action`), `dist/` must be committed, because GitHub runs `dist/index.js` as it is and does not install dependencies. `node packages/action/scripts/stage-release.mjs <folder>` copies `action.yml`, `README.md`, `LICENSE` and `dist/` into a folder for that repository, and nothing else. Releases are tagged `v0.x.y`, with a `v0` tag that moves to the latest one.

## License

MIT. Copyright 2026 Lumooo Labs.
