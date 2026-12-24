// Questions and answers for /faq, the landing teaser and the pricing page. Owner: web-public.
// Facts here must match the code. Dates and prices are read from the data and
// lib/site.ts, never typed in.
// Two answers depend on the server: the founding sentence shows only while the founding offer is set
// up, and the support answer names the support email only when SUPPORT_EMAIL is set. Pages pass what
// they know to faqItems() or faqByIds().
import { events } from "@breakdate/data";
import { formatDate } from "@breakdate/core";
import { FOUNDING, formatPlanPrice, PLANS, RESERVATION, SITE } from "@/lib/site";
import { andList, headlineShutdown } from "./events";
import { LUNA } from "./luna";

export interface FaqItem {
  id: string;
  question: string;
  answer: string[];
  link?: { href: string; label: string };
  topic: "product" | "fixes" | "data" | "billing" | "privacy";
}

const headline = headlineShutdown(events);
const headlineText = headline
  ? `OpenAI shuts down ${andList(headline.models)} on ${formatDate(headline.date)}, with their dated snapshots and the fine-tunes built on them.`
  : "OpenAI shuts down several models on dates listed on its deprecations page.";

/** Added to "What do the paid plans add?" only while the founding offer is set up. */
export const FOUNDING_FAQ_LINE = `While founding seats last, the first ${FOUNDING.seats} ${PLANS.care.name} customers pay $${FOUNDING.priceUsd}/month for life. The pricing page shows how many seats are left.`;

const SUPPORT_WITH_EMAIL =
  "Open an issue or a discussion on the GitHub repo. For billing and refunds, use the support email at the end of this page or on the pricing page. There are no calls and no chat widget, and every billing email gets a written reply.";
const SUPPORT_WITHOUT_EMAIL = "Open an issue or a discussion on the GitHub repo. There are no calls and no chat widget.";

const BASE: readonly FaqItem[] = [
  {
    id: "what-breaks",
    topic: "product",
    question: "What breaks, and when?",
    answer: [
      headlineText,
      "From that day, calls to those model IDs fail. The calendar lists every shutdown we track, from OpenAI, Azure OpenAI, Anthropic, Google, Mistral, Amazon Bedrock and developer services, each with its source.",
    ],
    link: { href: "/calendar", label: "See the calendar" },
  },
  {
    id: "upload",
    topic: "privacy",
    question: "Does the CLI upload my code?",
    answer: [
      "No. npx breakdate check and npx breakdate fix read your files on your machine and make no network calls. There is no telemetry. The GitHub Action works the same way on the runner.",
      "The one command that goes online is breakdate rescue, which calls OpenAI with your own key to save a fine-tune's answers.",
    ],
  },
  {
    id: "web-checker",
    topic: "privacy",
    question: "What does the web checker read and keep?",
    answer: [
      "It only reads public GitHub repos. It downloads the repo archive from GitHub, scans it in memory and keeps the result: file names, line numbers, the model IDs it found, the dates and a short fix preview (the lines it would change, with a few lines around each). It does not keep a copy of the repo.",
    ],
  },
  {
    id: "what-it-changes",
    topic: "fixes",
    question: "What does Breakdate change in my code?",
    answer: [
      `Only the safe cases. For OpenAI calls in Python, JavaScript and TypeScript that use gpt-4o, gpt-4o-mini, gpt-4.1 or gpt-4.1-mini, it changes the model to ${LUNA.model} and sets reasoning effort to "none" at the call. It also swaps prompt_cache_retention for prompt_cache_options when it finds it.`,
      "Everything else, such as fine-tunes, Azure deployments, env files and other providers, becomes a written step with a link to the vendor's guide. npx breakdate fix shows a diff first and changes nothing until you add --write.",
    ],
  },
  {
    id: "why-none",
    topic: "fixes",
    question: `Why set reasoning effort to "none"?`,
    answer: [
      `${LUNA.model} defaults to reasoning effort "medium". At any effort other than "none" it rejects temperature, top_p and top_logprobs, and Chat Completions also rejects logprobs and function calling. Setting "none" keeps those settings valid and keeps the old behaviour closest. That rule comes from OpenAI's own migration quickstart.`,
    ],
    link: { href: LUNA.docsUrl, label: "OpenAI's migration quickstart" },
  },
  {
    id: "pull-requests",
    topic: "fixes",
    question: "Will it push to my repo?",
    answer: [
      "Never to your default branch. In the dashboard, Breakdate opens a pull request only after you click the button, from the Breakdate GitHub App. You review and merge it yourself.",
    ],
  },
  {
    id: "fine-tunes",
    topic: "fixes",
    question: "What about my fine-tuned models?",
    answer: [
      "A fine-tune stops working on the same day as its base model, and it cannot be moved to the new model. Save its answers first with npx breakdate rescue, so you have a baseline to compare the replacement against.",
    ],
    link: { href: "/errors/openai-fine-tuning-410", label: "Fine-tuning API returns 410" },
  },
  {
    id: "model-not-found",
    topic: "data",
    question: "I got model_not_found. Has my model been shut down?",
    answer: [
      "Not necessarily. OpenAI says a model_not_found error alone does not confirm retirement. Check the model ID and your project first.",
    ],
    link: { href: "/errors/model-not-found", label: "What model_not_found means" },
  },
  {
    id: "sources",
    topic: "data",
    question: "Where do the dates come from?",
    answer: [
      "From each vendor's own deprecation or retirement page, linked on every date. A few dates come from a community list instead. Those are marked \"Reported, check vendor\". We never guess a date.",
    ],
  },
  {
    id: "alerts",
    topic: "product",
    question: "How do the email alerts work?",
    answer: [
      "Enter a public GitHub repo and your email. You get one email to confirm. After that, one email 30 days, 7 days and 1 day before the first date that breaks the repo, and one when a weekly check finds new lines that break. Leave the repo empty to get only the weekly Switch List. Every email has a one-click unsubscribe. Alerts are free.",
      "Alerts on the alerts page cover public repos. Projects in the dashboard get the same 30, 7 and 1 day emails, sent to the email on your GitHub account. That includes private repos while Care, Agency or a Fix-now pass covers them, and you can turn emails off per project.",
    ],
    link: { href: "/alerts", label: "Sign up for alerts" },
  },
  {
    id: "account",
    topic: "product",
    question: "Do I need an account?",
    answer: [
      `No, not for the CLI, the GitHub Action, the agent skill, the web checker or alerts. The dashboard needs a GitHub sign-in. The free plan watches up to ${PLANS.free.projects} public repos.`,
    ],
  },
  {
    id: "open-source",
    topic: "product",
    question: "Is it open source?",
    answer: [
      `Yes. The dataset, scanner, CLI, GitHub Action and agent skill are ${SITE.licences.packages}. This site and the dashboard are ${SITE.licences.web}, so you can run your own copy.`,
    ],
    link: { href: SITE.repoUrl, label: "Code on GitHub" },
  },
  {
    id: "plans",
    topic: "billing",
    question: "What do the paid plans add?",
    answer: [
      `${PLANS.care.name} is ${formatPlanPrice(PLANS.care)}: ${PLANS.care.projects} projects, private repos included, and client reports with Breakdate branding. ${PLANS.agency.name} is ${formatPlanPrice(PLANS.agency)}: ${PLANS.agency.projects} projects and white-label reports. ${PLANS.fixnow.name} is ${formatPlanPrice(PLANS.fixnow)} for one private repo: a full scan and a fix pull request, for ${PLANS.fixnow.days} days.`,
      "A project is one repo. Connect only the repos that call an AI model, not every repo a client has.",
    ],
    link: { href: "/pricing", label: "See pricing" },
  },
  {
    id: "team",
    topic: "billing",
    question: "Can my team share one plan?",
    answer: [
      `No. Each plan belongs to the one GitHub account that bought it. Your team can still review and merge the fix pull requests on GitHub, and on ${PLANS.care.name} and ${PLANS.agency.name} you can send a client report with a private link.`,
    ],
  },
  {
    id: "cancel",
    topic: "billing",
    question: "How do I cancel?",
    answer: [
      "From the billing page in the dashboard, at any time. No call, no email, no questions. You keep the plan until the end of the period you paid for and are not charged again.",
    ],
  },
  {
    id: "refunds",
    topic: "billing",
    question: "Can I get a refund?",
    answer: [
      `If you were charged by mistake, or ${PLANS.fixnow.name} could not scan or fix your repo, ask within ${PLANS.fixnow.days} days and we refund it. The $${RESERVATION.priceUsd} licence-keys reservation is refunded whenever you ask.`,
    ],
  },
  {
    id: "support",
    topic: "billing",
    question: "How do I get help?",
    answer: [SUPPORT_WITH_EMAIL],
    link: { href: SITE.issuesUrl, label: "Issues on GitHub" },
  },
];

export interface FaqOptions {
  /** The founding offer is set up: on /pricing, seats are known and above 0; on /faq, the coupon is set. */
  founding?: boolean;
  /** SUPPORT_EMAIL is set, so the support answer can point to it. */
  supportEmail?: boolean;
}

/** Every answer, with the founding sentence and the support email only where they are real. */
export function faqItems(opts: FaqOptions = {}): FaqItem[] {
  return BASE.map((f) => {
    if (f.id === "plans" && opts.founding) return { ...f, answer: [f.answer[0]!, FOUNDING_FAQ_LINE, ...f.answer.slice(1)] };
    if (f.id === "support" && !opts.supportEmail) return { ...f, answer: [SUPPORT_WITHOUT_EMAIL] };
    return f;
  });
}

/** Every answer as written for a server with the support email set and no founding offer. */
export const FAQ: readonly FaqItem[] = faqItems({ supportEmail: true });

export function faqByIds(ids: readonly string[], opts: FaqOptions = { supportEmail: true }): FaqItem[] {
  const all = faqItems(opts);
  return ids.map((id) => all.find((f) => f.id === id)).filter((f): f is FaqItem => Boolean(f));
}

/** schema.org FAQPage for search engines. */
export function faqJsonLd(items: readonly FaqItem[]): Record<string, unknown> {
  return {
    "@context": "https://schema.org",
    "@type": "FAQPage",
    mainEntity: items.map((f) => ({
      "@type": "Question",
      name: f.question,
      acceptedAnswer: { "@type": "Answer", text: f.answer.join(" ") },
    })),
  };
}
