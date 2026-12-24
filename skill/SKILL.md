---
name: breakdate
description: Find and fix code that breaks when AI models or dev services shut down. Use when the user mentions a model shutdown, retirement or deprecation (OpenAI, Anthropic, Google, Mistral, Azure and others), a model_not_found error, migrating off gpt-4o, gpt-4o-mini, gpt-4.1 or gpt-4.1-mini, moving to gpt-6-luna, or upgrading the AI models an app uses.
license: MIT
---

# Breakdate: find the lines that break, fix the safe cases

Breakdate is an open source CLI made by Lumooo Labs. It lists every line that names a model or service with a shutdown date, says how many days are left, and fixes the cases it can fix safely. `check` and `fix` make no network calls and upload nothing. Only `rescue` calls an API.

Headline fact: OpenAI shuts down gpt-4o, gpt-4o-mini, gpt-4.1 and gpt-4.1-mini, their dated snapshots, and fine-tunes built on them, on 14 Jan 2027. The replacement is gpt-6-luna. It is not a name swap. Source: [OpenAI deprecations page](https://developers.openai.com/api/docs/deprecations), checked 22 Dec 2026.

Official references:

- Deprecations and dates: https://developers.openai.com/api/docs/deprecations
- Migration guide (GPT-6 migration quickstart): https://developers.openai.com/api/docs/guides/latest-model/gpt-6-astra#migration-quickstart

## Rules

- Use the dates Breakdate prints. Do not guess or recall dates. If a finding has `confidence: "tracker"`, the date comes from a community list: tell the user it is reported and they should check the vendor.
- Breakdate's fixes and the migration rules in this skill cover OpenAI models that move to gpt-6-luna. For every other model (Anthropic, Google, Mistral, xAI, other OpenAI models and the rest), never pick a replacement or change code from memory. Show the user the model, the date and the link Breakdate prints (`docsUrl`), and ask before changing anything.
- Work on a new branch. Never commit to or push the default branch. Do not push at all unless the user asks.
- Ask before anything that calls a paid API or a production service.
- Never print or log API keys.

## Before you start

This skill runs the `breakdate` npm package with `npx --yes breakdate@0`. `--yes` skips npx's install prompt, and `@0` keeps to the 0.x releases this skill was written for. Check once that the package is the one from Lumooo Labs:

```sh
npm view breakdate@0 repository.url
```

Every line it prints should contain `github.com/lumooo-labs/breakdate`. If npm says 404 or prints anything else, stop. Tell the user the Breakdate package is not available from npm and do not run the commands below.

## Steps

### 1. Check

From the project root, print a summary that sorts every finding into groups A to G:

```sh
npx --yes breakdate@0 check --json | node -e '
const r = JSON.parse(require(`fs`).readFileSync(0, `utf8`));
if (r.schemaVersion !== 1) throw new Error(`This skill reads schemaVersion 1. Update the breakdate skill.`);
const provider = Object.fromEntries(r.events.map((e) => [e.id, e.provider]));
const group = (f) => {
  const luna = provider[f.eventId] === `openai` && f.replacement === `gpt-6-luna`;
  if (f.context === `test`) return `F tests and fixtures`;
  if (f.severity === `info` || (f.severity === `changes` && !luna)) return `G notes and price changes`;
  if (f.daysLeft < 0) return `E already past`;
  if (f.fineTune) return `B fine-tunes`;
  if (provider[f.eventId] === `azure-openai`) return `C Azure`;
  return luna ? `A gpt-6-luna` : `D other models`;
};
const breaks = r.findings.filter((f) => f.severity === `breaks`);
const ahead = breaks.filter((f) => f.daysLeft >= 0).sort((a, b) => a.daysLeft - b.daysLeft);
const soon = ahead.filter((f) => f.daysLeft <= 30).length;
const reported = ahead.length > 0 && ahead.filter((f) => f.date === ahead[0].date).every((f) => f.confidence === `tracker`);
console.log(ahead.length ? `Next break: ${ahead[0].date}, ${ahead[0].daysLeft} days left${reported ? ` (reported, check vendor)` : ``}. ${soon} breaking findings within 30 days, ${ahead.length} in all.` : `Nothing breaks from today on.`);
console.log(`Already past: ${breaks.length - ahead.length} findings name models or services that already shut down.`);
if (r.summary?.truncated) console.log(`Partial scan: the file limits stopped the read early, so some files were not checked.`);
const groups = {};
for (const f of r.findings) (groups[group(f)] ??= []).push(f);
const pick = process.argv[1];
for (const name of Object.keys(groups).sort()) {
  const all = groups[name];
  const shown = pick ? (name.startsWith(pick) ? all : []) : all.slice(0, 5);
  console.log(`${name}: ${all.length}`);
  for (const f of shown) console.log(`  ${f.file}:${f.line} ${f.match}, ${f.date}, ${f.daysLeft < 0 ? `${-f.daysLeft} days ago` : `${f.daysLeft} days left`}, ${f.docsUrl ?? `no link`}`);
  if (!pick && all.length > shown.length) console.log(`  and ${all.length - shown.length} more`);
}
'
```

It shows 5 lines per group. To list every line in one group, put its letter after the closing quote, for example `' D`. Node is already there, because npx needs it. `npx --yes breakdate@0 check` (without `--json`) prints a short report: the total, code that already fails, the next 3 break dates with up to 5 lines each and changes due in the next 90 days. `npx --yes breakdate@0 check --all` prints every finding grouped by date, with its message and source.

The JSON (`schemaVersion` 1) has a `findings` list. Each finding has `file`, `line`, `column`, `match`, `date`, `daysLeft` (negative when the date is past), `severity` (`breaks`, `changes` or `info`), `context` (`code`, `config`, `env`, `notebook`, `test` or `docs`), `fixable`, `fineTune`, `replacement`, `confidence`, `message`, `docsUrl` and `eventId`. The `events` list gives the `provider` of each `eventId`.

The same next date is in `summary.next`, and the past count in `summary.pastBreaks`. When `summary.next.confidence` is `tracker`, that date is reported, not official, and `summary.nextOfficial` holds the next date from a vendor's own page.

Tell the user, in two or three sentences: the next break date, the days left and how many lines break by then; and, separately, how many lines name models that already shut down (code that still calls them fails today). Do not lead with the oldest date. If the summary says the scan is partial, say so. If nothing breaks from today on and nothing is past, say so and stop.

### 2. Preview the fix

```sh
npx --yes breakdate@0 fix
```

This is a dry run. It prints a one-line summary, then the diff, then the manual steps. Steps with the same message are grouped, with up to 5 places each; `npx --yes breakdate@0 fix --all` lists every step on its own line. On a big project, print only the diff:

```sh
npx --yes breakdate@0 fix --json | node -e 'process.stdout.write(JSON.parse(require(`fs`).readFileSync(0, `utf8`)).diff)'
```

Read the diff. Breakdate only edits lines in group A. Expected edits:

- the model ID becomes `gpt-6-luna`,
- the call gets reasoning effort `"none"`: `reasoning_effort="none"` in Chat Completions, `reasoning={"effort": "none"}` (Python) or `reasoning: { effort: "none" }` (JS/TS) in Responses,
- `prompt_cache_retention` becomes `prompt_cache_options` with `ttl` `"30m"`.

If an edit touches something unexpected, do not keep it. `fix --write` applies every edit at once, so skip that file in one of two ways:

- leave it out: `npx --yes breakdate@0 fix --write --ignore path/to/file.py` (the path is from the project root; repeat `--ignore` for more files; globs like `examples/**` work), or
- apply everything in step 3, then undo that one file with `git restore path/to/file.py`.

Then make the right change in that file by hand. The check in step 5 lists the file until you do.

### 3. Apply

```sh
npx --yes breakdate@0 fix --write
```

Running it twice changes nothing the second time.

### 4. Handle each manual step

Run the summary from step 1 again and work through the groups in this order. Each manual step that `fix` prints names the file and line, says what to do, and links the docs. Only group A is yours to change without asking.

**A. gpt-6-luna.** OpenAI models whose replacement is gpt-6-luna. Use OpenAI's rules:

- **Reasoning effort "none" keeps old parameters valid.** With effort `"none"`, `temperature`, `top_p`, `logprobs`, `top_logprobs` and Chat Completions `tools` all keep working. gpt-6-luna defaults to effort `"medium"`, so the effort must be set on every call.
- **If the user wants reasoning.** Accepted values are `none`, `low`, `medium`, `high`, `xhigh` and `max`. `"minimal"` is not accepted. Start with `"low"`. With any effort other than `"none"`: remove `temperature`, `top_p` and `top_logprobs`; in Chat Completions also remove `logprobs`; in Responses remove `message.output_text.logprobs` from `include`; and move tool calls to the Responses API, because Chat Completions allows tools only with effort `"none"`.
- **Models that already reason.** If the old model already had a reasoning effort (for example gpt-5.4-nano), Breakdate keeps it. Check that the value is one gpt-6-luna accepts.
- **Prompt caching.** Replace `prompt_cache_retention` with `prompt_cache_options={"ttl": "30m"}` (Python) or `prompt_cache_options: { ttl: "30m" }` (JS/TS).
- **Env and config values change together with the call.** A model name in `.env`, `.env.example`, YAML, JSON or a constant is used by some call. Change the value and set effort `"none"` at every call that reads it, in the same change. Changing only one of them breaks the app. Remind the user to update deployed settings outside the repo too (hosting env vars, CI secrets).
- **Another host.** If the step says the client talks to another host (Azure, a gateway or a proxy), do not edit it. That host has its own model list and dates. Tell the user.
- **SDK versions.** `reasoning_effort` in Python Chat Completions needs openai-python 1.58.0 or later. Effort `"none"` in Node needs openai-node 6.9.0 or later. `prompt_cache_options` needs openai-python 2.45.0 or openai-node 6.46.0 or later. Upgrade the SDK if it is older.

When a step in group A is unclear, follow the migration guide linked above. Do not invent a fix.

**B. Fine-tunes.** Fine-tunes cannot move to gpt-6-luna, because gpt-6-luna does not support fine-tuning. Do not edit `ft:...` IDs. Tell the user to save the fine-tune's answers before it shuts down, as a baseline for testing a replacement:

```sh
npx --yes breakdate@0 rescue --list
npx --yes breakdate@0 rescue --model <ft-id> --prompts prompts.jsonl --out saved.jsonl
```

`rescue` reads `OPENAI_API_KEY` from the environment and calls the OpenAI API, which costs money. Ask before running it.

**C. Azure OpenAI.** The model value there is a deployment name, and Azure has its own retirement dates. Do not edit it. Point the user to the Azure model retirements page that Breakdate links.

**D. Other models with a date ahead.** Anthropic, Google, Mistral, xAI, other OpenAI models and the rest. Breakdate does not fix these, and this skill has no migration rules for them: a new model often needs other parameters, not just a new name. For each one, tell the user the model, the date, the replacement Breakdate names (if any) and the `docsUrl`. If `confidence` is `tracker`, say the date is reported and they should check the vendor. Change nothing unless the user asks. If they ask, follow only the vendor's page, change one model at a time, and run the tests after each.

**E. Already past.** These models already shut down, so code that still calls them fails today. Often the line is a list of model names, a price table, or code that no longer runs. Show the user the list (file, line, model, date) and ask what they want. Do not delete or rename anything on your own.

**F. Tests and fixtures.** Change them after the app code, and only if the user wants. A test that checks the model name should expect the new model and any reasoning effort the app now sends. Leave saved results and recordings as they are unless the user says otherwise.

**G. Notes and price changes.** Read them. They need no change unless the message asks for one.

**model_not_found errors.** That error alone does not mean the model was retired. Check the model ID and the account's access first, then check the deprecations page.

### 5. Check again

Run the summary from step 1 again. You are done when group A is empty, or every line left in it is one you explained to the user (for example a model name that also lives in deployed settings). Groups B to G stay until the user decides. Do not try to clear them yourself.

### 6. Run the project's tests

Use the project's own test command (`npm test`, `pnpm test`, `pytest`, `go test ./...`, or whatever its README or CI uses). If tests call a live API, ask first. Fix any failures the change caused.

### 7. Report

Tell the user: what changed (files and lines), the next break date, what is left in each group and why, and which lines already fail today (group E). Leave the branch for the user to review and merge.

To stop this from coming back, suggest the GitHub Action in CI:

```yaml
- uses: lumooo-labs/breakdate-action@v0
  with:
    fail-within: 30d
```
