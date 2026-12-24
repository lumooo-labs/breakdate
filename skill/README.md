# Breakdate agent skill

A skill that teaches coding agents to find and fix code that breaks when AI models shut down, with the `breakdate` CLI. The agent runs `npx breakdate@0 check`, sorts what it finds into groups, applies the safe fixes with `npx breakdate@0 fix --write`, handles the gpt-6-luna manual steps with OpenAI's own migration rules, and runs your tests. For other vendors' models, and for models that already shut down, it shows you the date and the vendor's link and asks before it changes anything. It never pushes to your default branch.

The skill is one file: [`SKILL.md`](SKILL.md). Before its first run it checks that the `breakdate` npm package comes from github.com/lumooo-labs/breakdate, and it stops if it does not.

## Any agent, with the skills CLI

```sh
npx skills add lumooo-labs/breakdate
```

This installs the skill in the current project for the agents you pick (Claude Code, Codex, Cursor and others). Add `-g` to install it for every project. The skills CLI needs Node.js 22.20 or later. It is a separate open source tool, not part of Breakdate. It sends anonymous install counts, which is how skills.sh ranks skills. Set `DISABLE_TELEMETRY=1` to turn that off.

## Claude Code

Copy `SKILL.md` into a folder named `breakdate` in your skills folder.

For every project:

```sh
mkdir -p ~/.claude/skills/breakdate
curl -fsSL https://raw.githubusercontent.com/lumooo-labs/breakdate/main/skill/SKILL.md -o ~/.claude/skills/breakdate/SKILL.md
```

For one project (commit it so your team gets it): put the file at `.claude/skills/breakdate/SKILL.md` in the repo.

Then ask Claude something like "check if any of our AI models are shutting down". It loads the skill when the task matches.

## Codex

Save `SKILL.md` in the repo. This guide uses `.agents/skills/breakdate/SKILL.md`:

```sh
mkdir -p .agents/skills/breakdate
curl -fsSL https://raw.githubusercontent.com/lumooo-labs/breakdate/main/skill/SKILL.md -o .agents/skills/breakdate/SKILL.md
```

Then add this to `AGENTS.md` at the repo root:

```md
## AI model shutdowns

When asked about model shutdowns, deprecations, model_not_found errors, or moving off gpt-4o, gpt-4o-mini, gpt-4.1 or gpt-4.1-mini:
read and follow .agents/skills/breakdate/SKILL.md.
Short version: run `npx --yes breakdate@0 check --json`, review `npx --yes breakdate@0 fix`, apply with `--write`,
handle gpt-6-luna manual steps with OpenAI's migration guide, show other vendors' models and already-retired models
to the user with the link Breakdate prints and ask before changing them, run the check again, run the tests.
Never push to the default branch.
```

## Cursor

Save `SKILL.md` at `.agents/skills/breakdate/SKILL.md` as above, then create `.cursor/rules/breakdate.mdc`:

```md
---
description: Find and fix code that breaks when AI models shut down (gpt-4o, gpt-4.1 and others). Use for model deprecations, model_not_found errors and model upgrades.
alwaysApply: false
---

Read and follow .agents/skills/breakdate/SKILL.md.
Short version: run `npx --yes breakdate@0 check --json`, review `npx --yes breakdate@0 fix`, apply with `--write`,
handle gpt-6-luna manual steps with OpenAI's migration guide, show other vendors' models and already-retired models
to the user with the link Breakdate prints and ask before changing them, run the check again, run the tests.
Never push to the default branch.
```

Or paste the body of `SKILL.md` (everything under the front matter) below the front matter.

## Any other agent

`SKILL.md` is plain Markdown. Put it in the repo and tell the agent to read it, or paste it into the agent's instructions file.

## License

MIT. Copyright 2026 Lumooo Labs.
