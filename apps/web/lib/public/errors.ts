// Error pages people land on after pasting an error into a search box. Owner: web-public.
//
// Rule: every error string below is quoted from the vendor's own docs, and each page cites them.
// The docs were read on 22 Dec 2026. Plain-English text around the strings is ours.
// A not-found error alone never proves a model was retired, so each page checks the ID first.

export interface ErrorSource {
  url: string;
  title: string;
  checkedOn: string;
}

export interface ErrorStep {
  title: string;
  /** Paragraphs. */
  body: string[];
  /** Optional command or code to copy. */
  code?: { label: string; text: string };
}

export interface ErrorPage {
  slug: string;
  /** Provider slug in @breakdate/data, for the related dates list. */
  provider: string;
  /** H1 and the base of the page title. */
  title: string;
  /** Meta description. */
  description: string;
  /** Exact strings from the vendor docs: what the person sees. */
  shows: { label: string; text: string }[];
  /** What it means, in plain words. */
  meaning: string[];
  steps: ErrorStep[];
  sources: ErrorSource[];
  /**
   * Offer Fix-now on this page. Only where `npx breakdate fix` can change the code (OpenAI models
   * with the gpt-6-luna rule); fine-tunes, Azure and Anthropic get manual steps, not edits.
   */
  fixNow?: boolean;
}

const CHECKED = "2026-12-22";

const OPENAI_ERRORS: ErrorSource = {
  url: "https://developers.openai.com/api/docs/guides/error-codes",
  title: "Error codes (OpenAI API docs)",
  checkedOn: CHECKED,
};
const OPENAI_AVAILABILITY: ErrorSource = {
  url: "https://developers.openai.com/api/docs/guides/rate-limits#model-availability",
  title: "Model availability (OpenAI API docs)",
  checkedOn: CHECKED,
};
const OPENAI_DEPRECATIONS: ErrorSource = {
  url: "https://developers.openai.com/api/docs/deprecations",
  title: "Deprecations (OpenAI API docs)",
  checkedOn: CHECKED,
};
const ANTHROPIC_ERRORS: ErrorSource = {
  url: "https://platform.claude.com/docs/en/api/errors",
  title: "Claude API errors (Claude API docs)",
  checkedOn: CHECKED,
};
const ANTHROPIC_DEPRECATIONS: ErrorSource = {
  url: "https://platform.claude.com/docs/en/about-claude/model-deprecations",
  title: "Model deprecations (Claude API docs)",
  checkedOn: CHECKED,
};
const AZURE_LIFECYCLE: ErrorSource = {
  url: "https://learn.microsoft.com/en-us/azure/foundry/openai/concepts/model-retirements",
  title: "Foundry Models lifecycle and support policy (Microsoft Foundry docs)",
  checkedOn: CHECKED,
};
const AZURE_SCHEDULE: ErrorSource = {
  url: "https://learn.microsoft.com/en-us/azure/foundry/openai/concepts/model-retirement-schedule",
  title: "Model retirement schedule (Microsoft Foundry docs)",
  checkedOn: CHECKED,
};

const LIST_MODELS = `curl https://api.openai.com/v1/models \\
  -H "Authorization: Bearer $OPENAI_API_KEY"`;

export const ERROR_PAGES: readonly ErrorPage[] = [
  {
    slug: "model-not-found",
    provider: "openai",
    title: "OpenAI model_not_found: what it means and what to check",
    description:
      "OpenAI returned model_not_found or a 404. Check the model ID and your project first, then check whether the model was shut down, then fix it.",
    shows: [
      { label: "Error code", text: "model_not_found" },
      { label: "HTTP status", text: "404 - Not found" },
      { label: "Python SDK exception", text: "NotFoundError" },
    ],
    meaning: [
      "OpenAI could not find the model your request named, for the key and project that sent it. OpenAI's error docs describe a 404 as a resource that was not found for this request.",
      "That has more than one cause. The ID can be misspelled, the model can be off for your project, or the model can be shut down. OpenAI's deprecations page says a model_not_found error alone does not confirm retirement. So check in this order.",
    ],
    steps: [
      {
        title: "Check the model ID and your project",
        body: [
          "Copy the exact ID from OpenAI's model docs and compare it with the one in your code, env file or config. Check that the model works on the endpoint you call.",
          "Then list the models your key can see. Use the same key, and the same OpenAI-Organization and OpenAI-Project headers, as the request that failed. A model you can see in the dashboard can still be missing for another key.",
        ],
        code: { label: "Terminal", text: LIST_MODELS },
      },
      {
        title: "Check whether the model was shut down",
        body: [
          "Look the ID up in the Breakdate calendar or on OpenAI's deprecations page. When you retrieve a model by its exact ID, OpenAI's deprecations page says to read shutdown_date; null means no date has been announced.",
          "If the model has been retired, stop retrying that ID. Retries will not bring it back.",
        ],
      },
      {
        title: "Fix it",
        body: [
          "If the model was shut down, move to the replacement OpenAI lists. For gpt-4o, gpt-4o-mini, gpt-4.1 and gpt-4.1-mini that is gpt-6-luna, and it needs more than a name change: set reasoning effort to \"none\" so your temperature, top_p and tool settings keep working. npx breakdate fix makes that change in Python and JavaScript code.",
          "For other retired models, such as the ones under Recently shut down below, open the model's page for the replacement OpenAI lists. Those moves are not a simple name change, so Breakdate lists them as written steps.",
          "If the model was not shut down, ask someone who manages the project to check its model permissions. OpenAI's model availability guide lists what to send to support if it is still missing.",
        ],
        code: { label: "Terminal", text: "npx breakdate check\nnpx breakdate fix" },
      },
    ],
    sources: [OPENAI_ERRORS, OPENAI_AVAILABILITY, OPENAI_DEPRECATIONS],
    fixNow: true,
  },
  {
    slug: "anthropic-not-found-error",
    provider: "anthropic",
    title: "Claude API not_found_error: what it means and what to check",
    description:
      "The Claude API returned a 404 not_found_error. Check the model ID and endpoint first, then check whether Anthropic retired the model, then move to the replacement.",
    shows: [
      { label: "Error type", text: "not_found_error" },
      { label: "HTTP status", text: "404" },
      { label: "Example message in Anthropic's docs", text: "The requested resource could not be found." },
      { label: "Python and TypeScript SDK exception", text: "NotFoundError" },
    ],
    meaning: [
      "Anthropic's error docs say a 404 not_found_error means the requested resource was not found, and tell you to check the endpoint path and any IDs in the request.",
      "A retired Claude model also answers with this error. So does a model your account cannot use: Anthropic's docs say a 404 can also mean you do not have access to the model. The error alone does not tell you which.",
    ],
    steps: [
      {
        title: "Check the model ID and the endpoint",
        body: [
          "Compare the model ID in your code with Anthropic's model list, character by character, including the date suffix. Check the URL path of the request too.",
        ],
      },
      {
        title: "Check whether the model was retired",
        body: [
          "Find the ID in the Breakdate calendar or on Anthropic's model deprecations page. Both show the retirement date and the model Anthropic recommends instead.",
        ],
      },
      {
        title: "Fix it",
        body: [
          "If the model was retired, change the ID to the recommended model and test the app. Breakdate lists every line that names the old ID, but it does not edit Claude code for you: check the new model's parameters on Anthropic's docs first.",
          "If the model was not retired, check that your account or workspace has access to it.",
        ],
        code: { label: "Terminal", text: "npx breakdate check" },
      },
    ],
    sources: [ANTHROPIC_ERRORS, ANTHROPIC_DEPRECATIONS],
  },
  {
    slug: "azure-openai-410-gone",
    provider: "azure-openai",
    title: "Azure OpenAI 410 Gone: the model version was retired",
    description:
      "Azure OpenAI or Microsoft Foundry returned 410 Gone. Microsoft retires model versions on set dates. Find which version your deployment runs, then move it to a replacement.",
    shows: [{ label: "HTTP status", text: "410 Gone" }],
    meaning: [
      "Microsoft's lifecycle policy says that once a model version is retired, all inference requests to it return 410 Gone. Unlike a 404, this status means the thing you asked for existed and was removed on purpose.",
      "In Azure, the model value in your code is usually a deployment name that you chose, not the model's ID. So the code can look fine while the deployment behind it runs a retired version.",
    ],
    steps: [
      {
        title: "Find the model version behind your deployment",
        body: [
          "Open your Azure OpenAI or Foundry resource, find the deployment named in your code, and note its model and version.",
        ],
      },
      {
        title: "Check the retirement date",
        body: [
          "Look that model and version up in Microsoft's retirement schedule or the Breakdate calendar. Azure dates often differ from the model maker's own dates, and different versions of one model can retire months apart.",
        ],
      },
      {
        title: "Move the deployment",
        body: [
          "Microsoft's policy says it upgrades Global Standard, Data Zone Standard and Standard deployments automatically when a version retires, region by region. Other deployment types, such as Provisioned, need you to deploy a replacement and point your code at it.",
          "Breakdate does not edit Azure code, because the value there is a deployment name. It lists the lines and gives you a step for each.",
        ],
        code: { label: "Terminal", text: "npx breakdate check" },
      },
    ],
    sources: [AZURE_LIFECYCLE, AZURE_SCHEDULE],
  },
  {
    slug: "openai-fine-tuning-410",
    provider: "openai",
    title: "OpenAI fine-tuning API returns 410: what still works",
    description:
      "Since 15 Dec 2026, OpenAI's fine-tuning jobs endpoints return HTTP 410. Your fine-tuned models still answer until their base model shuts down. Save their answers first.",
    shows: [
      { label: "HTTP status", text: "410" },
      { label: "Endpoints", text: "/v1/fine_tuning/jobs" },
    ],
    meaning: [
      "OpenAI shut down the self-serve fine-tuning API and the Fine-tuning tab in the dashboard on 15 Dec 2026. Its deprecations page lists the endpoints under /v1/fine_tuning that now return HTTP 410, starting with /jobs and its subpaths. You can no longer create jobs or look up past ones.",
      "Your existing fine-tuned models are a different matter. OpenAI says you can still list them and use each one until its base model shuts down. A fine-tune of gpt-4o or gpt-4o-mini stops on the same day as the base model.",
    ],
    steps: [
      {
        title: "Stop calling the jobs endpoints",
        body: ["Remove code that creates or polls fine-tuning jobs. Those calls will keep failing with 410."],
      },
      {
        title: "List your fine-tuned models and their dates",
        body: [
          "Fine-tuned model IDs start with ft: and name their base model. breakdate rescue --list shows each one with the date its base model shuts down. It reads OPENAI_API_KEY from your environment and never prints it.",
        ],
        code: { label: "Terminal", text: "npx breakdate rescue --list" },
      },
      {
        title: "Save the answers before the base model shuts down",
        body: [
          "OpenAI advises using saved outputs, timings and usage as your baseline once an old model is gone. breakdate rescue replays your prompts against a fine-tune and saves what comes back, so you can compare the replacement against it later.",
        ],
        code: { label: "Terminal", text: "npx breakdate rescue --model <ft-id> --prompts prompts.jsonl --out saved.jsonl" },
      },
    ],
    sources: [OPENAI_DEPRECATIONS],
  },
];

export function getErrorPage(slug: string): ErrorPage | undefined {
  return ERROR_PAGES.find((p) => p.slug === slug);
}
