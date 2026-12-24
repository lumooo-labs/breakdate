# Contributing to Breakdate

Thanks for helping. The most useful thing you can send is a date we are missing or have wrong, with the vendor page that proves it.

## Ways to help

| You found | Do this |
| --- | --- |
| A shutdown, retirement or price change we do not list | [New event issue](https://github.com/lumooo-labs/breakdate/issues/new?template=new-event.yml), or a pull request (see below) |
| A date we have wrong | The same form. Put the correct date and the source in it |
| A line Breakdate flags that is fine | [False positive issue](https://github.com/lumooo-labs/breakdate/issues/new?template=false-positive.yml) |
| A crash or a wrong fix | [Bug issue](https://github.com/lumooo-labs/breakdate/issues/new?template=bug.yml) |
| A security problem | Do not open an issue. See [SECURITY.md](SECURITY.md) |
| A question | [GitHub Discussions](https://github.com/lumooo-labs/breakdate/discussions) |

## Ground rules

- **Every date has a source.** No source link, no event. We never guess a date.
- **Official or reported.** A date read on the vendor's own page is `official`. A date from anywhere else (a tracker, a blog, a forum post, an email) is `tracker`, and every Breakdate tool shows it as "reported, check vendor".
- **Plain English.** Short sentences, concrete numbers. No em dashes or en dashes: use a comma, a period, a colon or "to". No hype words.
- **No personal data.** No names, emails or customer details in code, data, tests or commit messages.
- **Fixes follow the vendor's own migration notes.** If a change is not safe in every case, it is a manual step, not an edit.

## Set up

You need Node.js 22 and npm.

```sh
git clone https://github.com/lumooo-labs/breakdate.git
cd breakdate
npm ci

# Build in this order: each package uses the one before it.
npm run build -w @breakdate/data
npm run build -w @breakdate/core
npm run build -w breakdate           # the CLI
npm run build -w @breakdate/action
npm run build -w @breakdate/web      # optional for data and scanner work

npm run typecheck
npm test
```

Run one package's tests with `npm test -w @breakdate/data` (or `@breakdate/core`, `breakdate`, `@breakdate/action`, `@breakdate/web`). The web app's tests make their own in-memory Postgres, so you do not need a database.

Try your change on a real project:

```sh
node packages/cli/dist/cli.js check path/to/project
node packages/cli/dist/cli.js fix path/to/project
```

## Add or fix an event

Events live in `packages/data/src/events/`, one file per provider:

| File | What goes in it |
| --- | --- |
| `openai.ts`, `anthropic.ts`, `google.ts`, `mistral.ts`, `aws-bedrock.ts`, `azure-openai.ts` | Model shutdowns read on that vendor's own page |
| `services.ts` | Developer services: shutdowns, endpoint retirements, price changes, free-tier cuts |
| `tracker.ts` | Dates from community trackers (`confidence: "tracker"`), only where no official event covers the model |

The shape is `BreakEvent` in [`packages/data/src/types.ts`](packages/data/src/types.ts). An event looks like this:

```ts
{
  id: "acme-2027-03-01-acme-chat-2",   // provider, date, short slug. Lowercase. Never reuse an id
  kind: "model-retirement",            // or endpoint-retirement, service-shutdown, price-change, free-tier-cut
  provider: "acme",                    // lowercase slug
  title: "Acme shuts down acme-chat-2",
  date: "2027-03-01",                  // the first day it no longer works
  models: ["acme-chat-2", "acme-chat-2-2025-06-01"], // exact IDs, with dated snapshots
  replacements: ["acme-chat-3"],       // the vendor's own recommendation. The first one is used for fixes
  confidence: "official",
  sources: [
    { url: "https://docs.acme.example/deprecations", title: "Deprecations (Acme docs)", checkedOn: "2026-12-22" },
  ],
  summary: "Apps that call acme-chat-2 stop working on 1 Mar 2027. Move to acme-chat-3.",
}
```

Rules the tests check, and a few they cannot:

1. **Source.** At least one `https://` source with a title and the date you read it (`checkedOn`).
2. **Official means the vendor's page.** If the date is only in a tracker, a changelog mirror or a news story, use `confidence: "tracker"`, put the event in `tracker.ts`, and start the title with "Reported:".
3. **Exact model IDs.** Copy them from the vendor's page, including dated snapshots. One official event per provider and model ID.
4. **Never fix to a dying model.** If the vendor's replacement itself shuts down on or before 31 Dec 2027 on the same provider, leave it out of `replacements` and name it in the summary instead.
5. **Vendor wording for "after".** If a vendor says "after 1 March", use 1 March. That errs early.
6. **Summary.** One or two plain sentences: who is affected and what to do. No em or en dashes.
7. **Data date.** If you change events, set `DATA_AS_OF` in `packages/data/src/index.ts` to the day you checked the sources.

Then check it:

```sh
npm run build -w @breakdate/data && npm test -w @breakdate/data
npm run build -w @breakdate/core && npm test -w @breakdate/core
node .github/scripts/readme-dataset.mjs --write          # updates the table in README.md
node lists/switchlist/scripts/generate.mjs --today YYYY-MM-DD   # updates the Switch List (use today's date)
```

Say in the pull request where you read the date, and paste the sentence from the vendor page that states it.

## Change the scanner or the fixer

The scanner and fixer are in `packages/core`. They are pure TypeScript: no file system, no network, and no clock (callers pass `today`).

- Add a test case for every change to `packages/core/test/fixtures/corpus.ts`, with the expected findings. Add a tricky negative too: a line that looks similar and must not be flagged.
- The corpus test keeps precision and recall at 95% or more. Do not lower the bar to make a test pass.
- A new automatic fix needs a vendor source that says the change is safe. Otherwise make it a manual step with a docs link.
- Fixes must be idempotent: running `fix --write` twice changes nothing the second time.

## Pull requests

- Keep each pull request to one change.
- Run `npm run typecheck` and `npm test` before you push. CI runs the same steps on Node 22.
- Write the commit message in plain English: what changed and why.
- By sending a pull request you agree that your change is released under the licence of the folder it touches: MIT for `packages/*` and `skill/`, AGPL-3.0-only for `apps/web`, CC BY 4.0 for `lists/switchlist`. There is no separate agreement to sign.

Everyone taking part follows the [Code of Conduct](CODE_OF_CONDUCT.md).
