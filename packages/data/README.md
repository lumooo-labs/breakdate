# @breakdate/data

The dataset behind Breakdate: dated model shutdowns, endpoint retirements, service shutdowns and price changes. Every event has at least one source link and the date it was read. The CLI and the Action bundle this package, so it is not published on its own.

- Events: `src/events/`, one file per provider. The shape is `BreakEvent` in `src/types.ts`.
- `DATA_AS_OF` in `src/index.ts` is the day the sources were last read.
- `npm run build -w @breakdate/data` builds `dist/` and `dist/events.json`.

## Keeping it fresh

Vendors change their deprecation pages without notice. `scripts/check-sources.mjs` reads every page that an official event cites and compares the dates on it with `sources.lock.json`. The lock file holds only a hash and the dates per page, never page text.

```sh
npm run build -w @breakdate/data
npm run check-sources -w @breakdate/data                    # report to the terminal
npm run check-sources -w @breakdate/data -- --out report.md # report to a file
```

A page counts as changed when a date that an event uses is gone from it, or when a date from today on appears that no event uses. Those are the two ways a retirement gets added or moved. Past dates and reworded lines are listed as minor changes. Pages that do not load are listed but not counted, and the next run tries again.

When a page changed:

1. Read the page and update the events in `src/events/`.
2. Set `DATA_AS_OF` to the day you read it.
3. Run `npm test -w @breakdate/data`.
4. Run `npm run check-sources -w @breakdate/data -- --update` to accept what the pages say now, and commit `sources.lock.json` with the data.
5. Republish the CLI and the Action so users get the new dates.

The test `finds each official event's date on at least one page it cites` fails after an update if a page no longer shows a date the data still uses.

## Licence

MIT. See `LICENSE`.
