# Breakdate

Breakdate tells developers the date their AI app breaks (model and service shutdowns) and fixes it first.
Read `CONTRIBUTING.md` first, and `apps/web/README.md` before you change the web app.

## Rules for anyone working in this repo (people or agents)

1. **Agents do not release.** Do not push, publish to npm, deploy, or open pull requests or issues on your own. Maintainers do releases.
2. **No personal names or personal emails** in code, docs, package.json or commit metadata. Author is "Lumooo Labs".
3. **Every date shown to users has a source.** Official vendor page => `confidence: "official"`. Anything else => `"tracker"`, and the UI must label it "reported, check vendor". Never invent a date, a number or a quote.
4. **User-facing copy:** plain English, short sentences, concrete numbers, no em dashes, no hype words.
5. **Secrets only from environment variables.** Ship `.env.example` with empty values. Never hardcode keys.
6. TypeScript, Node 22+, npm workspaces, vitest. Keep dependencies few and mainstream.
7. Run `npm run build`, `npm test` and `npm run typecheck` from the root before you call a change done.
