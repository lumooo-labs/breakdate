// Help text. Plain English, short lines.
import { REPO_URL } from "./config.js";

export const MAIN_HELP = `Breakdate finds the lines in your code that break when AI models and dev services shut down, and fixes the safe cases.

Usage: breakdate <command> [options]

Commands:
  check [path]     Show the next break dates and the lines that break. --all lists every line
  fix [path]       Show the safe fixes as a diff. Add --write to apply them
  rescue           Save a fine-tuned model's answers before it shuts down, to test a replacement
  calendar         Show upcoming shutdowns from the dataset
  badge            Print a README badge for this repo
  help [command]   Show help for a command

Options:
  -h, --help       Show help
  -v, --version    Show the version and the date of the data
  --no-color       Plain text (NO_COLOR works too)

Examples:
  npx breakdate check
  npx breakdate check --fail-within 30d
  npx breakdate fix --write
  npx breakdate calendar --provider openai

No telemetry. Only rescue uses the network, and only to call OpenAI with your key.
Docs: ${REPO_URL}
`;

export const CHECK_HELP = `Usage: breakdate check [path] [options]

Scan a project (default: this folder). The report opens with the total, then code that already fails,
the next 3 break dates (5 lines each, code before tests) and changes due in the next 90 days.
A last line counts what it left out. Add --all to list every line, notes included, grouped by date.
Inside a git repo it reads the files git knows about and skips ignored files.
It skips vendored folders (node_modules, dist, .venv and more), binary files and files over 1 MB of text,
and names any file it could not scan.

Options:
  --within <days>        Only show breaks due within this window, like 90d or 90
  --fail-within <days>   Exit with code 1 if anything breaks within this window or already broke
  --json                 Machine output with a schemaVersion field
  --sarif                SARIF 2.1.0 for code scanning
  --markdown             Markdown for pull request comments and job summaries
  --all                  List every line, notes and past dates included. JSON, SARIF and Markdown always do
  --include-docs         Also scan Markdown and text files
  --ignore <glob>        Skip matching paths. Repeat for more than one
  --today <YYYY-MM-DD>   Treat this date as today (BREAKDATE_TODAY works too)
  -q, --quiet            Print only the one-line total
  --no-color             Plain text

Exit codes: 0 ok, 1 --fail-within matched, 2 usage or runtime error.

Examples:
  npx breakdate check
  npx breakdate check --all
  npx breakdate check src --within 90d
  npx breakdate check --fail-within 30d --sarif > breakdate.sarif
`;

export const FIX_HELP = `Usage: breakdate fix [path] [options]

Plan the safe fixes and print them as a diff. Nothing is written unless you add --write.
Anything Breakdate is not sure about becomes a manual step with a link to the vendor's docs.
The summary line comes first. Manual steps with the same message are grouped, with up to 5 places each.

Options:
  --write                Apply the edits. Only changed files are written, with their line endings,
                         byte order mark and file mode kept. A file that changed since it was read is not written
  --swap-model-only      Also change model IDs where Breakdate cannot set reasoning effort at the call
                         (env files, config). Each comes with a manual step to set the effort
  --replacement <model>  Use this replacement model instead of the default
  --json                 Machine output with a schemaVersion field
  --all                  List every manual step on its own line
  --include-docs         Also scan Markdown and text files
  --ignore <glob>        Skip matching paths. Repeat for more than one
  --today <YYYY-MM-DD>   Treat this date as today
  -q, --quiet            Print only the summary line
  --no-color             Plain text

Exit codes: 0 ok, 2 usage or runtime error (including a refused write).
`;

export const RESCUE_HELP = `Usage:
  breakdate rescue --list
  breakdate rescue --model <ft-id> --prompts prompts.jsonl --out saved.jsonl
  breakdate rescue --export-chat saved.jsonl --to baseline.jsonl

Save a fine-tuned model's answers before it shuts down, as a baseline to test a replacement against.
OpenAI: fine-tuned models shut down with their base model, and the replacement cannot be fine-tuned.

The key is read from OPENAI_API_KEY and never printed. OPENAI_ORG_ID, OPENAI_PROJECT_ID and OPENAI_BASE_URL
are used when set. --list reads the list of your models. --model asks before it sends any prompt, unless
you pass --yes.

  --list                 List the fine-tuned models the key can see, with base model and shutdown date
  --model <id>           The model to replay prompts against
  --prompts <file>       JSON Lines. One request per line: {"messages": [...], "params": {"temperature": 0}}
  --out <file>           Where answers are saved, one JSON line per prompt. Run again to resume:
                         prompts already saved are skipped. A new file is readable by you only
  --concurrency <n>      Requests at the same time (default 2)
  --retries <n>          Retries on rate limits and server errors (default 5)
  --timeout <seconds>    Time limit per request (default 120)
  -y, --yes              Do not ask before sending
  --export-chat <file>   Read saved answers from this file
  --to <file>            Write each prompt with its saved answer here, in chat format
  --force                Replace the --to file if it exists. With --out, add to a file that holds other lines
  --json                 Machine output
  -q, --quiet            Less output

Before you train any model on saved answers, read section 3.3 of OpenAI's Services Agreement:
https://openai.com/policies/services-agreement/

Exit codes: 0 ok, 2 usage error, API error or failed prompts.
`;

export const CALENDAR_HELP = `Usage: breakdate calendar [options]

Show upcoming shutdowns, retirements and price changes from the bundled dataset. No network.
Each line has the date, days left, provider, what happens, how sure we are and the source.
"reported, check vendor" means the date comes from a community tracker, not the vendor's own page.

Options:
  --within <days>        Window to show (default 90d)
  --provider <name>      Only this provider, like openai. Repeat or use commas for more
  --kind <kind>          model-retirement, endpoint-retirement, service-shutdown, price-change or free-tier-cut
  --json                 Machine output with a schemaVersion field
  --today <YYYY-MM-DD>   Treat this date as today
  -q, --quiet            No heading
  --no-color             Plain text
`;

export const BADGE_HELP = `Usage: breakdate badge [path] [options]

Print a Markdown badge for your README. The repo is read from the git remote.

Options:
  --repo <owner/name>    Use this GitHub repo instead of the git remote
  --site <url>           Badge site (default https://breakdate.dev, or BREAKDATE_SITE_URL)
`;

export const COMMAND_HELP: Record<string, string> = {
  check: CHECK_HELP,
  fix: FIX_HELP,
  rescue: RESCUE_HELP,
  calendar: CALENDAR_HELP,
  badge: BADGE_HELP,
};
