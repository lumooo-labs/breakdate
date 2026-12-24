# Breakdate

Breakdate finds the lines in your code that break when AI models and dev services shut down, and fixes the safe cases.

**Know your break date. Fix it first.**

OpenAI shuts down gpt-4o, gpt-4o-mini, gpt-4.1 and gpt-4.1-mini, and their snapshots and fine-tunes, on 14 Jan 2027 ([OpenAI deprecations page](https://developers.openai.com/api/docs/deprecations)). The replacement is gpt-6-luna, and it is not a name swap: with its default reasoning effort it rejects `temperature`, `top_p` and `logprobs`. Breakdate tells you which lines are affected, and on what date, before your users find out.

```sh
npx breakdate check
```

Needs Node.js 20 or later. Nothing to set up. Your code never leaves your machine.

## Sample output

A small demo project (`packages/cli/test/fixtures/basic` in the repo), checked on 22 Dec 2026:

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

The report opens with the total. Code that already fails comes next, then the next 3 break dates and the changes due in the next 90 days. `npx breakdate check --all` lists every line, with its source.

A line counts as a break only when Breakdate can see the model is used: a call, a request, a setting or a default that code reads. When it finds a name but no use, it lists the line under "Check these yourself". Those lines are not in the break count, and `--fail-within` ignores them. In JSON they carry `"check": true`.

Every date comes from the Breakdate dataset, and every date has a source. "official" means we read it on the vendor's own page. "reported, check vendor" means it came from a community tracker.

## Commands

| Command | What it does |
| --- | --- |
| `breakdate check [path]` | Show the next break dates and the lines that break. `--all` lists every line |
| `breakdate fix [path]` | Show the safe fixes as a diff. Add `--write` to apply them |
| `breakdate rescue` | Save a fine-tuned model's answers before it shuts down |
| `breakdate calendar` | Show upcoming shutdowns from the dataset |
| `breakdate badge` | Print a README badge for your repo |

Run `breakdate <command> --help` for the details of each one.

### check

```sh
npx breakdate check                       # this folder
npx breakdate check --all                 # every line, grouped by date
npx breakdate check src --within 90d      # only breaks in the next 90 days
npx breakdate check --fail-within 30d     # exit 1 if anything breaks within 30 days
```

Inside a git repo, Breakdate reads the files git knows about (tracked and untracked) and skips ignored files. Outside a repo it walks the folder. Either way it skips vendored folders (`node_modules`, `dist`, `.venv` and more), lockfiles, binary files and files over 1 MB, and it never follows symlinks.

| Flag | Meaning |
| --- | --- |
| `--within <days>` | Only show breaks due within this window, like `90d` or `90`. Past breaks always show |
| `--fail-within <days>` | Exit with code 1 if anything breaks within this window or already broke |
| `--json` | Machine output with a `schemaVersion` field |
| `--sarif` | SARIF 2.1.0 for GitHub code scanning and other SARIF viewers |
| `--markdown` | Markdown for pull request comments and job summaries |
| `--all` | List every line, notes and past dates included. JSON, SARIF and Markdown always do |
| `--include-docs` | Also scan Markdown and text files |
| `--ignore <glob>` | Skip matching paths. Repeat for more than one. `fixtures` skips any folder of that name, `src/legacy/**` skips from the root |
| `--quiet` | Print only the one-line total |
| `--no-color` | Plain text. `NO_COLOR` works too |

Exit codes: `0` ok, `1` `--fail-within` matched, `2` usage or runtime error.

In SARIF, a line that breaks inside the `--fail-within` window, or already broke, is an `error`. Later breaks and behaviour changes are `warning`. Notes are `note`.

### fix

```sh
npx breakdate fix            # dry run: prints a unified diff and the manual steps
npx breakdate fix --write    # applies the edits
```

Breakdate follows OpenAI's own migration notes. For a gpt-4o or gpt-4.1 call it can see, it swaps the model to gpt-6-luna and sets reasoning effort to `"none"`, so `temperature`, `top_p`, `logprobs` and Chat Completions tools keep working. Anything it is not sure about becomes a manual step with a link to the vendor's docs. Fine-tune IDs are never edited.

`--write` only writes files that change. It keeps line endings, the byte order mark and the file mode, and it refuses to write if a file changed on disk after Breakdate read it. Running it twice changes nothing the second time.

| Flag | Meaning |
| --- | --- |
| `--write` | Apply the edits |
| `--swap-model-only` | Also change model IDs where Breakdate cannot set reasoning effort at the call (env files, config). Each comes with a manual step |
| `--replacement <model>` | Use another replacement, like `gpt-6-sol` |
| `--all` | List every manual step on its own line |
| `--json` | Machine output with the diff, edits and manual steps |

### rescue

Fine-tuned models shut down with their base model, and gpt-6-luna cannot be fine-tuned. OpenAI advises keeping saved outputs, timings and usage as your baseline. `rescue` saves them for you.

```sh
export OPENAI_API_KEY=...      # read from the environment, never printed

npx breakdate rescue --list
npx breakdate rescue --model ft:gpt-4o-mini-2024-07-18:acme::abc123 --prompts prompts.jsonl --out saved.jsonl
npx breakdate rescue --export-training saved.jsonl --to train.jsonl
```

- `--list` shows the fine-tuned models your key can see, with base model and shutdown date.
- `--model` replays each prompt and saves the answer, usage, latency, parameters and finish reason, one JSON line per prompt. Run the same command again to resume: prompts already saved are skipped. It sends 2 requests at a time (`--concurrency`), retries rate limits and server errors with backoff (`--retries`), and asks before sending unless you pass `--yes`. Before it asks, it shows how many prompts it will send and a rough token count. For the four fine-tunable bases on OpenAI's pricing page it also shows a cost estimate, with the page and the date we read it.
- `--export-training` turns saved answers into chat-format training data (the prompt messages plus the saved answer), ready for fine-tuning an open model. Answers cut off at the token limit are left out.

`prompts.jsonl` has one request per line:

```json
{"messages": [{"role": "system", "content": "Label the review."}, {"role": "user", "content": "Arrived broken."}], "params": {"temperature": 0}}
```

`OPENAI_ORG_ID`, `OPENAI_PROJECT_ID` and `OPENAI_BASE_URL` are used when set. A `model_not_found` error alone does not prove a model was retired: check the model ID and the key's project first, then the [deprecations page](https://developers.openai.com/api/docs/deprecations).

### calendar

```sh
npx breakdate calendar                                 # next 90 days
npx breakdate calendar --within 365d --provider openai --kind model-retirement
```

Each line has the date, days left, provider, what happens, the confidence label and the source. `--json` for machines.

### badge

```sh
npx breakdate badge
```

Prints a Markdown badge for the GitHub repo in the git remote (or `--repo owner/name`):

```md
[![Breakdate](https://breakdate.dev/badge/OWNER/REPO.svg)](https://breakdate.dev/check/OWNER/REPO)
```

## CI

With the GitHub Action:

```yaml
- uses: actions/checkout@v4
- uses: lumooo-labs/breakdate-action@v0
  with:
    fail-within: 30d
```

The Action adds annotations and a job summary. See its README for every input.

Or run the CLI in any CI:

```sh
npx breakdate check --fail-within 30d
npx breakdate check --markdown >> "$GITHUB_STEP_SUMMARY"
npx breakdate check --sarif > breakdate.sarif    # upload with github/codeql-action/upload-sarif
```

## Environment variables

| Variable | Used for |
| --- | --- |
| `NO_COLOR`, `FORCE_COLOR` | Turn colour off or on. Colour is on only in a terminal by default |
| `BREAKDATE_NO_TIPS=1` | Hide the one tip line after `check` |
| `BREAKDATE_SITE_URL` | Site used for badge and tip links (default `https://breakdate.dev`) |
| `OPENAI_API_KEY` | `rescue` only |
| `OPENAI_ORG_ID`, `OPENAI_PROJECT_ID`, `OPENAI_BASE_URL` | `rescue` only, when set |

## No telemetry

Breakdate does not collect anything. `check`, `fix`, `calendar` and `badge` make no network requests at all: the dataset ships inside the package. `rescue` talks to OpenAI, and only with your key, only after you confirm.

## Links

- Source and issues: https://github.com/lumooo-labs/breakdate
- Web checker, calendar and dashboard: https://breakdate.dev
- OpenAI deprecations: https://developers.openai.com/api/docs/deprecations

MIT licence. Made by Lumooo Labs.
