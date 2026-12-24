import type { BreakEvent } from "../types.js";
import {
  appEngineRuntime,
  asChange,
  composerDep,
  goMod,
  host,
  near,
  notNear,
  npmDep,
  pypiDep,
  re,
  subdomainHost,
  vscodeRecommendation,
  workflowLabel,
} from "../detect.js";

// Dated 2027 switch-offs, price changes and endpoint retirements for developer services.
// Feeds the switch list and the calendar. No event here sets `models`. Where code shows the
// dependency, `endpoints` (hosts or paths) and `detect` (file globs and patterns) let the scanner
// find it too. New code signals are `detect` rules, not `endpoints`: the switch list and the web
// pages print `endpoints` as "who is affected", and a detect rule changes only what the scanner finds.
// Each signal comes from the event's own source page or the vendor's own docs and package registry
// pages (read 2026-12-22): package names, config file names and keys, hosts and SDK calls. A signal
// must name the service itself; events with no such signal have no rule (see test/detect.test.ts).
// Every date below was read on the vendor's own page on 2026-12-22. See CLAUDE.md rule 4.
// Kept in date order.

const CHECKED = "2026-12-22";

// Shared detect pieces. Model ID patterns: a Gemini API ID, alone, after "models/" (the API's resource name) or
// after "gemini/" (LiteLLM's Gemini API prefix), never after another "/" (OpenRouter, Vertex AI paths, file
// names) or "#" (doc anchors). Price events on the Gemini API do not apply to Vertex AI, so a file that shows
// Vertex AI within 4,000 characters is left out (the same hints core uses to pick Vertex AI).
/** A Gemini API model ID. The prefix check sits in a look-behind after the ID so the pattern starts with "gemini-". */
const geminiModel = (ids: string) =>
  re`gemini-(?:${ids})(?![\w.-])(?<=(?:^|[^\w./#-]|models/|gemini/)gemini-(?:${ids}))`;
const VERTEX_HINTS = re`[Vv]ertex[Aa][Ii]|aiplatform|ChatVertexAI|google-vertex|createVertex|vertex_ai/|GOOGLE_GENAI_USE_VERTEXAI`;
const CLOUDFLARE_HINTS = re`api\.cloudflare\.com|client/v4|[Cc]loudflare|CLOUDFLARE`;
const HEROKU_22 = [
  { files: "app.json", pattern: '"stack"\\s*:\\s*"heroku-22"', label: "the heroku-22 stack" },
  { files: "heroku.yml", pattern: "heroku-22", label: "the heroku-22 stack" },
];
const HEROKU_PG_15 = [
  {
    files: "app.json",
    pattern: re`"version"\s*:\s*"15(?:\.\d+)?"(?<="plan"\s*:\s*"heroku-postgresql(?::[\w-]+)?"[^}]{0,300})`,
    label: "Heroku Postgres 15",
  },
  { pattern: re`\bheroku-postgresql(?::[\w-]+)?\b[^\n]*?--version(?:=|[ \t]+)["']?15\b`, label: "Heroku Postgres 15" },
];
const UBUNTU_22_04_ELSEWHERE = workflowLabel(re`ubuntu-22\.04(?:-arm)?`, "the ubuntu-22.04 runner", true);

/**
 * Lambda runtimes in Serverless Framework and SAM files, Terraform and the AWS CDK. Terraform rules hold only
 * runtime strings that no other cloud uses (nodejs18.x, python3.9, go1.x, provided): Google Cloud Functions also
 * names runtimes java17 or dotnet8, so those are matched only in Serverless and SAM files. CDK names come from
 * aws-cdk-lib's Runtime class (JAVA_8_CORRETTO is java8.al2, PROVIDED_AL2 is provided.al2).
 */
function lambdaRules(runtimes: string, terraform: string, cdk: string, label: string) {
  const yaml = (key: string) => `${key}:(?<=^[ \\t]*${key}:)\\s*['"]?(?:${runtimes})(?![\\w.])`;
  return [
    { files: "serverless.yml", pattern: yaml("runtime"), label },
    { files: "template.yaml", pattern: yaml("Runtime"), label },
    { files: "serverless.yaml", pattern: yaml("runtime"), label },
    { files: "template.yml", pattern: yaml("Runtime"), label },
    { files: "*.tf", pattern: `runtime(?<=^[ \\t]*runtime)\\s*=\\s*"(?:${terraform})"`, label },
    { pattern: `\\bRuntime\\.(?:${cdk})(?!\\w)`, label },
  ];
}

export const servicesEvents: BreakEvent[] = [
  {
    id: "google-2027-01-01-custom-search-json-api",
    kind: "service-shutdown",
    provider: "google",
    title: "Google shuts down the Custom Search JSON API",
    date: "2027-01-01",
    confidence: "official",
    sources: [
      {
        url: "https://developers.google.com/custom-search/v1/overview",
        title: "Custom Search JSON API | Google for Developers",
        checkedOn: CHECKED,
      },
    ],
    summary:
      "Google discontinues the Custom Search JSON API on 1 Jan 2027, and it is already closed to new customers. Apps that call it for search results need a new search provider before then.",
    endpoints: ["www.googleapis.com/customsearch/v1"],
    alternatives: [
      {
        name: "Vertex AI Search",
        url: "https://cloud.google.com/use-cases/site-search",
        note: "Google's suggested option for searching up to 50 domains.",
      },
      {
        name: "Brave Search API",
        url: "https://brave.com/search/api/",
        note: "Web search API with its own index.",
      },
    ],
    detect: [
      { pattern: re`\bbuild\(\s*["']customsearch["']`, label: "the Custom Search JSON API client" },
      { pattern: re`\bgoogle\s*\.\s*customsearch\s*\(`, label: "the Custom Search JSON API client" },
      {
        pattern: re`\bgoogle\.golang\.org/api/customsearch/v1\b|\bcom\.google\.api\.services\.customsearch\b|\bgoogle-api-services-customsearch\b`,
        label: "the Custom Search JSON API client",
      },
    ],
  },
  {
    id: "google-2027-01-01-gemini-paid-price-double",
    kind: "price-change",
    provider: "google",
    title: "Gemini API paid prices double for six models",
    date: "2027-01-01",
    confidence: "official",
    sources: [
      {
        url: "https://aistudio.google.com/docs/pricing",
        title: "Gemini Developer API pricing",
        checkedOn: CHECKED,
      },
      {
        url: "https://aistudio.google.com/docs/changelog",
        title: "Gemini API release notes",
        checkedOn: CHECKED,
      },
      {
        url: "https://aistudio.google.com/docs/deprecations",
        title: "Gemini deprecations (Gemini API docs)",
        checkedOn: CHECKED,
      },
    ],
    summary:
      "On 1 Jan 2027 paid tier prices double for gemini-3.8-flash, gemini-3.6-flash, gemini-3.8-flash-tts, gemini-3.8-flash-lite-tts, gemini-robotics-er-2-preview and gemini-robotics-er-2-streaming-preview. Standard gemini-3.8-flash goes from $0.75 to $1.50 per 1M input tokens and from $3.75 to $7.50 per 1M output tokens, and gemini-2.5-pro calls are billed at gemini-3.8-flash rates, so they rise too. Calls to the old gemini-3.7-flash and gemini-3.5-flash IDs now route to gemini-3.8-flash and gemini-3.6-flash, but Google does not say which rate those calls are billed at.",
    detect: [
      {
        pattern:
          geminiModel(re`3\.8-flash(?:-lite-tts|-tts)?|3\.6-flash|robotics-er-2-(?:streaming-)?preview`) + notNear(VERTEX_HINTS),
      },
    ],
  },
  {
    id: "railway-2027-01-01-config-as-code",
    kind: "endpoint-retirement",
    provider: "railway",
    title: "Railway stops reading railway.json and railway.toml",
    date: "2027-01-01",
    confidence: "official",
    sources: [
      {
        url: "https://docs.railway.com/config-as-code",
        title: "Using Config as Code | Railway Docs",
        checkedOn: CHECKED,
      },
    ],
    summary:
      "Railway's Config as Code is deprecated, and existing railway.json and railway.toml files stop working on 1 Jan 2027. Move service settings to Railway's Infrastructure as Code file, .railway/railway.ts.",
    detect: [{ files: "railway.json", contains: '"(?:\\$schema|build|deploy|environments)"\\s*:' }, { files: "railway.toml" }],
  },
  {
    id: "aws-2027-01-01-support-plans",
    kind: "service-shutdown",
    provider: "aws",
    title: "AWS ends its Developer and Business Support plans",
    date: "2027-01-01",
    confidence: "official",
    sources: [
      {
        url: "https://docs.aws.amazon.com/awssupport/latest/user/support-plans-eos.html",
        title: "Developer, Business, and Enterprise On-Ramp end of support - AWS Support",
        checkedOn: CHECKED,
      },
    ],
    summary:
      "AWS discontinues its Developer Support, Business Support and Enterprise On-Ramp plans on 1 Jan 2027. Developer and Business Support customers can upgrade to Business Support+, which costs at least $29 a month per account, and Enterprise On-Ramp customers move to Enterprise Support.",
  },
  {
    id: "circleci-2027-01-01-graphql-unstable",
    kind: "endpoint-retirement",
    provider: "circleci",
    title: "CircleCI retires its GraphQL Unstable API",
    date: "2027-01-01",
    confidence: "official",
    sources: [
      {
        url: "https://circleci.com/changelog/deprecation-of-graphql-unstable-api-january-1st-2027/",
        title: "Deprecation of GraphQL Unstable API - January 1st, 2027 - CircleCI Changelog",
        checkedOn: CHECKED,
      },
    ],
    summary:
      "CircleCI's GraphQL Unstable API at circleci.com/graphql-unstable reaches end of life on 1 Jan 2027 and stops being accessible. Move scripts and tools to the CircleCI V3 REST API, and upgrade the CircleCI CLI to v1 if you still use v0. CircleCI Server customers are not affected.",
    endpoints: ["circleci.com/graphql-unstable"],
  },
  {
    id: "heroku-2027-01-06-python-3-10",
    kind: "endpoint-retirement",
    provider: "heroku",
    title: "Heroku stops building Python 3.10 apps",
    date: "2027-01-06",
    confidence: "official",
    sources: [
      {
        url: "https://devcenter.heroku.com/changelog-items/3856",
        title: "Python 3.10 has reached its upstream end-of-life | Heroku Dev Center",
        checkedOn: CHECKED,
      },
    ],
    summary:
      "Heroku removes Python 3.10 from its Python buildpacks on 6 Jan 2027. Existing apps keep running, but you must upgrade Python before you can deploy new code.",
    detect: [{ files: "runtime.txt", pattern: "python-3\\.10\\b", label: "Python 3.10 in runtime.txt" }],
  },
  {
    id: "val-town-2027-01-10-shutdown",
    kind: "service-shutdown",
    provider: "val-town",
    title: "Val Town shuts down",
    date: "2027-01-10",
    noticeDate: "2026-11-10",
    confidence: "official",
    sources: [
      {
        url: "https://blog.val.town/winding-down",
        title: "Val Town is winding down | Val Town Blog",
        checkedOn: CHECKED,
      },
    ],
    summary:
      "Val Town ends all remaining services on 10 Jan 2027. It has been read only since 10 Dec 2026, apart from SQLite and blob storage, so move your vals now; Val Town has guides for Cloudflare, Vercel, Netlify and Render.",
    endpoints: ["api.val.town"],
    alternatives: [
      { name: "Cloudflare Workers", url: "https://workers.cloudflare.com/" },
      { name: "Vercel", url: "https://vercel.com/" },
      { name: "Netlify", url: "https://www.netlify.com/" },
    ],
  },
  {
    id: "stripe-2027-01-11-mcp-secret-keys",
    kind: "endpoint-retirement",
    provider: "stripe",
    title: "Stripe MCP stops accepting secret keys",
    date: "2027-01-11",
    confidence: "official",
    sources: [
      {
        url: "https://docs.stripe.com/mcp",
        title: "Model Context Protocol (MCP) | Stripe Documentation",
        checkedOn: CHECKED,
      },
    ],
    summary:
      "From 11 Jan 2027 the Stripe MCP server rejects full-access secret keys and restricted keys that are not agent API keys, with a 401 error. Give your agent an agent API key or connect it with OAuth.",
    detect: [
      {
        pattern:
          re`\bBearer\s+(?:sk_(?:live|test)_|\$\{?(?:env:)?STRIPE_SECRET_KEY\b|\$\{\{\s*secrets\.STRIPE_SECRET_KEY\s*\}\})` +
          near(re`mcp\.stripe\.com`, 1500),
        label: "a Stripe secret key sent to Stripe MCP",
      },
    ],
  },
  {
    id: "google-2027-01-12-gemini-4-cache-writes",
    kind: "price-change",
    provider: "google",
    title: "Gemini 4 cache writes start costing 1.25x input",
    date: "2027-01-12",
    noticeDate: "2026-12-11",
    confidence: "official",
    sources: [
      {
        url: "https://aistudio.google.com/docs/caching#gemini-4-caching-pricing-changes",
        title: "Context caching: Upcoming Gemini 4 caching and pricing changes",
        checkedOn: CHECKED,
      },
      {
        url: "https://aistudio.google.com/docs/changelog",
        title: "Gemini API release notes",
        checkedOn: CHECKED,
      },
    ],
    summary:
      "From 12 Jan 2027, tokens written to the prompt cache on all Gemini 4 models cost 1.25 times your tier's base input rate, and caching stays on by default. Workloads that rarely reuse context pay more unless they turn off cache writes with cache_control.",
    // "All Gemini 4 models": the gemini-4-* IDs plus three whose IDs leave out the 4. Google's model list
    // (https://aistudio.google.com/docs/models, "All Gemini 4 models") and the caching page's own table name
    // gemini-helium, gemini-live-1 and gemini-live-duplex-1 among them (read 22 Dec 2026).
    detect: [
      { pattern: geminiModel(re`4(?:[.-][a-z0-9]+)*|helium|live-1|live-duplex-1`) + notNear(VERTEX_HINTS) },
    ],
  },
  {
    id: "reddit-2027-01-12-data-api-unregistered",
    kind: "endpoint-retirement",
    provider: "reddit",
    title: "Reddit starts cutting Data API access for unregistered apps",
    date: "2027-01-12",
    confidence: "official",
    sources: [
      {
        url: "https://developers.reddit.com/app-registration",
        title: "App Registration | Reddit for Developers",
        checkedOn: CHECKED,
      },
      {
        url: "https://techcrunch.com/2026/09/30/reddit-is-killing-rss-feeds-ending-public-api-access-because-of-ai-bots/",
        title: "Reddit is killing RSS feeds and ending public API access because of AI bots | TechCrunch",
        checkedOn: CHECKED,
      },
    ],
    summary:
      "From 12 Jan 2027 Reddit begins removing Data API access for apps and users that have not registered or engaged with its Developer Platform team. Remaining public API access ends in March 2027, and Reddit has not named the day.",
    // A wrapper import or dependency does not show whether the app is registered, so those rules are a change to
    // check, not a break. Calls to the Data API host stay a break.
    detect: [
      host(re`oauth\.reddit\.com`, "the Reddit Data API"),
      ...asChange([
        ...pypiDep("praw|asyncpraw", "PRAW, the Python Reddit API wrapper"),
        {
          pattern: re`^[ \t]*(?:import[ \t]+(?:async)?praw|from[ \t]+(?:async)?praw(?:\.\w+)*[ \t]+import)\b`,
          label: "PRAW, the Python Reddit API wrapper",
        },
        npmDep("snoowrap", "snoowrap, the JavaScript Reddit API wrapper"),
      ]),
    ],
  },
  {
    id: "leancloud-2027-01-12-shutdown",
    kind: "service-shutdown",
    provider: "leancloud",
    title: "LeanCloud shuts down",
    date: "2027-01-12",
    noticeDate: "2026-01-12",
    confidence: "official",
    sources: [
      {
        url: "https://docs.leancloud.app/en/sdk/announcements/sunset-announcement/",
        title: "Notice on the Discontinuation of LeanCloud Services",
        checkedOn: CHECKED,
      },
    ],
    summary:
      "LeanCloud shuts down app access, data reads and writes, API calls and the console on 12 Jan 2027. It then destroys or anonymizes all stored data, so export what you need first.",
    detect: [
      npmDep("leancloud-storage|leancloud-realtime|leanengine", "the LeanCloud JavaScript SDK"),
      ...pypiDep("leancloud", "the LeanCloud Python SDK"),
      goMod(re`github\.com/leancloud/go-sdk`, "the LeanCloud Go SDK"),
      {
        pattern: re`\bcn\.leancloud(?<!//[^\n]*)(?<!<!--[^\n]*)(?::[\w-]+:|</groupId>)|^[ \t]*import[ \t]+cn\.leancloud\.`,
        label: "the LeanCloud Java SDK",
      },
      subdomainHost(re`(?:api|engine|play|push|rtm|stats)\.lncldglobal\.com`, "a LeanCloud API host"),
    ],
  },
  {
    id: "heroku-2027-01-28-postgres-15-forced-upgrades",
    kind: "endpoint-retirement",
    provider: "heroku",
    title: "Heroku starts forced upgrades of Postgres 15 databases",
    date: "2027-01-28",
    noticeDate: "2026-08-04",
    confidence: "official",
    sources: [
      {
        url: "https://devcenter.heroku.com/changelog-items/3750",
        title: "Heroku Postgres 15 deprecation | Heroku Dev Center",
        checkedOn: CHECKED,
      },
    ],
    summary:
      "Heroku begins forced upgrades of databases still on Postgres 15 on 28 Jan 2027. Upgrade on your own schedule before then and test your app against the newer version.",
    detect: HEROKU_PG_15,
  },
  {
    id: "google-cloud-2027-01-31-app-engine-first-gen",
    kind: "endpoint-retirement",
    provider: "google-cloud",
    title: "App Engine decommissions its first-generation runtimes",
    date: "2027-01-31",
    confidence: "official",
    sources: [
      {
        url: "https://cloud.google.com/appengine/docs/standard/lifecycle/support-schedule",
        title: "Runtime support schedule | App Engine standard environment | Google Cloud Documentation",
        checkedOn: CHECKED,
      },
      {
        url: "https://cloud.google.com/appengine/docs/standard/lifecycle/runtime-lifecycle",
        title: "Runtime lifecycle | App Engine standard environment",
        checkedOn: CHECKED,
      },
    ],
    summary:
      "Google decommissions the App Engine standard runtimes python27, java8, php55 and go111 on 31 Jan 2027. Apps still on them may be disabled without further notice, so move to a supported runtime.",
    detect: [
      appEngineRuntime("python27|java8|php55|go111", "a first-generation App Engine runtime"),
      {
        files: "appengine-web.xml",
        pattern: re`<runtime>\s*java8\s*</runtime>(?<!<!--[^\n]*)`,
        label: "a first-generation App Engine runtime",
      },
    ],
  },
  {
    id: "sourcegraph-2027-01-31-cody",
    kind: "service-shutdown",
    provider: "sourcegraph",
    title: "Sourcegraph Cody reaches end of life",
    date: "2027-01-31",
    noticeDate: "2026-11-09",
    confidence: "official",
    sources: [
      {
        url: "https://sourcegraph.com/blog/sunsetting-cody-future-of-code-intelligence",
        title: "Sunsetting Sourcegraph Cody and building the future of code intelligence | Sourcegraph",
        checkedOn: CHECKED,
      },
    ],
    summary:
      "Sourcegraph ends Cody, its AI coding assistant, on 31 Jan 2027. Teams that use Cody in their editor need another assistant before then.",
    detect: [
      vscodeRecommendation(re`sourcegraph\.cody-ai`, "the Sourcegraph Cody extension"),
      { files: ".vscode/settings.json", pattern: re`"cody\.[A-Za-z][\w.]*"\s*:`, label: "Sourcegraph Cody settings" },
    ],
  },
  {
    id: "cloudflare-2027-02-01-lb-monitor-legacy-tls",
    kind: "endpoint-retirement",
    provider: "cloudflare",
    title: "Cloudflare health checks drop legacy TLS cipher suites",
    date: "2027-02-01",
    noticeDate: "2026-11-05",
    confidence: "official",
    sources: [
      {
        url: "https://developers.cloudflare.com/fundamentals/api/reference/deprecations/",
        title: "API deprecations · Cloudflare Fundamentals docs",
        checkedOn: CHECKED,
      },
    ],
    summary:
      "HTTPS Load Balancing monitors and Health Checks stop supporting cipher suites that use 3DES or RSA key exchange, with an end of life date of 1 Feb 2027. After that, origins that only support those suites fail the TLS handshake and are reported unhealthy, which can move traffic away or trigger pool failover. Make sure each checked origin supports TLS 1.3 or at least one ECDHE cipher suite; proxied traffic is not affected.",
  },
  {
    id: "heroku-2027-02-01-heroku-22-build-errors",
    kind: "endpoint-retirement",
    provider: "heroku",
    title: "Heroku-22 builds start failing once a week",
    date: "2027-02-01",
    confidence: "official",
    sources: [
      {
        url: "https://help.heroku.com/NQNCQTEJ/heroku-22-end-of-life-faq",
        title: "Heroku-22 End-of-Life FAQ - Heroku Help",
        checkedOn: CHECKED,
      },
    ],
    summary:
      "From 1 Feb 2027, the first build of each Heroku-22 app in any 7-day period fails on purpose with a deprecation error; other builds in that period go through. From 1 Apr 2027 the first build in any 24-hour period fails, and from 1 May 2027 no Heroku-22 builds are allowed, so move to a newer stack now.",
    detect: HEROKU_22,
  },
  {
    id: "netlify-2027-02-08-visual-editor",
    kind: "endpoint-retirement",
    provider: "netlify",
    title: "Netlify Visual Editor reaches end of life",
    date: "2027-02-08",
    noticeDate: "2026-11-10",
    confidence: "official",
    sources: [
      {
        url: "https://www.netlify.com/changelog/2026-11-10-visual-editor-deprecation/",
        title: "Netlify Visual Editor deprecation and end of life timeline",
        checkedOn: CHECKED,
      },
    ],
    summary:
      "Netlify Visual Editor, previously called Netlify Create, is no longer available after 8 Feb 2027. Sites and content stay live; only the way you edit them changes.",
    detect: [
      { files: "stackbit.config.ts" },
      { files: "stackbit.config.js" },
      npmDep(re`@stackbit/[\w.-]+`, "the Netlify Visual Editor packages"),
    ],
  },
  {
    id: "heroku-2027-02-28-postgres-15-end-of-life",
    kind: "endpoint-retirement",
    provider: "heroku",
    title: "Heroku starts deleting Postgres 15 databases",
    date: "2027-02-28",
    noticeDate: "2026-08-04",
    confidence: "official",
    sources: [
      {
        url: "https://devcenter.heroku.com/changelog-items/3750",
        title: "Heroku Postgres 15 deprecation | Heroku Dev Center",
        checkedOn: CHECKED,
      },
    ],
    summary:
      "Postgres 15 on Heroku reaches end of life on 28 Feb 2027, and Heroku then starts restricting access to and deleting databases still on it. Upgrade before then to keep your data.",
    detect: HEROKU_PG_15,
  },
  {
    id: "google-cloud-2027-03-02-app-engine-go124-go125",
    kind: "endpoint-retirement",
    provider: "google-cloud",
    title: "App Engine stops deploys on Go 1.24 and Go 1.25",
    date: "2027-03-02",
    confidence: "official",
    sources: [
      {
        url: "https://cloud.google.com/appengine/docs/standard/lifecycle/support-schedule",
        title: "Runtime support schedule | App Engine standard environment | Google Cloud Documentation",
        checkedOn: CHECKED,
      },
      {
        url: "https://cloud.google.com/appengine/docs/standard/lifecycle/runtime-lifecycle",
        title: "Runtime lifecycle | App Engine standard environment",
        checkedOn: CHECKED,
      },
    ],
    summary:
      "The App Engine standard runtimes go124 and go125 reach end of support on 2 Mar 2027. Apps keep running and serving traffic, but you can no longer create or update apps on them, and they get no security patches. Google lists go126 as ending in Feb or Mar 2027 too, with no exact day, so check the schedule before you pick a version.",
    detect: [
      appEngineRuntime("go124|go125", "the go124 or go125 App Engine runtime"),
    ],
  },
  {
    id: "firebase-2027-03-22-studio",
    kind: "service-shutdown",
    provider: "firebase",
    title: "Firebase Studio shuts down and deletes all data",
    date: "2027-03-22",
    noticeDate: "2026-03-19",
    confidence: "official",
    sources: [
      {
        url: "https://firebase.google.com/docs/studio/migrating-project",
        title: "Firebase Studio sunset and project migration",
        checkedOn: CHECKED,
      },
    ],
    summary:
      "Firebase Studio shuts down on 22 Mar 2027 and all remaining workspace data is permanently deleted. Export or move your projects first; core Firebase services such as Cloud Firestore and Authentication keep working.",
    alternatives: [
      {
        name: "Google AI Studio",
        url: "https://aistudio.google.com/",
        note: "Google's suggested home for prompt-based prototyping.",
      },
      {
        name: "Google Antigravity",
        url: "https://antigravity.google/",
        note: "Google's suggested home for code-first work.",
      },
    ],
    detect: [
      { files: ".idx/dev.nix", label: "a Firebase Studio workspace file (.idx/dev.nix)" },
    ],
  },
  {
    id: "github-2027-03-23-ubuntu-22-04-brownout",
    kind: "endpoint-retirement",
    provider: "github",
    title: "GitHub Actions starts ubuntu-22.04 brownouts",
    date: "2027-03-23",
    noticeDate: "2026-06-16",
    confidence: "official",
    sources: [
      {
        url: "https://github.com/actions/runner-images/issues/14254",
        title: "[Ubuntu] The Ubuntu 22 based runner images will begin deprecation on September 17th and will be fully unsupported by April 17th for GitHub Actions and Azure DevOps",
        checkedOn: CHECKED,
      },
    ],
    summary:
      "Jobs on the ubuntu-22.04 and ubuntu-22.04-arm runner labels fail during scheduled brownouts on 23 Mar, 30 Mar, 6 Apr and 13 Apr 2027. Move workflows to ubuntu-24.04, ubuntu-26.04 or ubuntu-latest.",
    detect: [
      { files: ".github/workflows/*.yml", pattern: "runs-on:\\s*\\[?\\s*['\"]?ubuntu-22\\.04", label: "the ubuntu-22.04 runner" },
      { files: ".github/workflows/*.yaml", pattern: "runs-on:\\s*\\[?\\s*['\"]?ubuntu-22\\.04", label: "the ubuntu-22.04 runner" },
      ...UBUNTU_22_04_ELSEWHERE,
    ],
  },
  {
    id: "lemon-squeezy-2027-03-31-shutdown",
    kind: "service-shutdown",
    provider: "lemon-squeezy",
    title: "Lemon Squeezy stops processing payments",
    date: "2027-03-31",
    confidence: "official",
    sources: [
      {
        url: "https://docs.lemonsqueezy.com/migration",
        title: "Migration: Lemon Squeezy is winding down",
        checkedOn: CHECKED,
      },
      {
        url: "https://docs.lemonsqueezy.com/migration/digital-fulfillment",
        title: "Migration: Digital fulfillment when moving from Lemon Squeezy to Managed Payments",
        checkedOn: CHECKED,
      },
    ],
    summary:
      "Lemon Squeezy stops processing transactions, including subscription renewals, on 31 Mar 2027, and licence keys, files and links hosted on it become inaccessible after that date. Move your store and export your data before then.",
    alternatives: [
      {
        name: "Stripe Managed Payments",
        url: "https://docs.stripe.com/payments/managed-payments",
        note: "Lemon Squeezy's recommended move. It does not deliver licence keys or files.",
      },
      {
        name: "Paddle",
        url: "https://www.paddle.com/",
        note: "Merchant of record for software sales.",
      },
    ],
    detect: [
      npmDep(re`@lemonsqueezy/lemonsqueezy\.js`, "the Lemon Squeezy JavaScript SDK"),
      composerDep(re`lemonsqueezy/laravel`, "the Lemon Squeezy Laravel package"),
      host(re`(?:api|app)\.lemonsqueezy\.com`, "Lemon Squeezy"),
      subdomainHost(re`lemonsqueezy\.com/(?:checkout/)?buy/`, "a Lemon Squeezy checkout link", ""),
    ],
  },
  {
    id: "gadget-2027-03-31-shutdown",
    kind: "service-shutdown",
    provider: "gadget",
    title: "Gadget shuts down",
    date: "2027-03-31",
    noticeDate: "2026-11-09",
    confidence: "official",
    sources: [
      {
        url: "https://gadget.dev/blog/gadget-wind-down",
        title: "Gadget is winding down: Here's what it means for your apps",
        checkedOn: CHECKED,
      },
    ],
    summary:
      "Gadget, the hosted app platform, shuts down on 31 Mar 2027, and existing apps keep running until then. No new apps can be started, so plan your move now.",
    detect: [
      npmDep(re`@gadgetinc/[\w.-]+|@gadget-client/[\w.-]+`, "a Gadget client package"),
      subdomainHost(re`gadget\.app`, "a Gadget app URL"),
    ],
  },
  {
    id: "firebase-2027-03-31-extensions",
    kind: "endpoint-retirement",
    provider: "firebase",
    title: "Firebase Extensions service shuts down",
    date: "2027-03-31",
    confidence: "official",
    sources: [
      {
        url: "https://firebase.google.com/docs/extensions/faq-and-troubleshooting",
        title: "Firebase Extensions Deprecation FAQ",
        checkedOn: CHECKED,
      },
    ],
    summary:
      "The Firebase Extensions service shuts down on 31 Mar 2027. Installed extensions keep running, but you can no longer update, reconfigure or uninstall them, or download their configuration, so export it first.",
    detect: [
      { files: "firebase.json", pattern: re`"extensions"\s*:\s*\{\s*"`, label: "Firebase Extensions in firebase.json" },
    ],
  },
  {
    id: "cloudflare-2027-03-31-zone-settings-batch",
    kind: "endpoint-retirement",
    provider: "cloudflare",
    title: "Cloudflare retires the Zone Settings Batch API",
    date: "2027-03-31",
    confidence: "official",
    sources: [
      {
        url: "https://developers.cloudflare.com/fundamentals/api/reference/deprecations/",
        title: "API deprecations · Cloudflare Fundamentals docs",
        checkedOn: CHECKED,
      },
    ],
    summary:
      "Cloudflare removes GET and PATCH /zones/{zone_id}/settings, which read and edit many zone settings at once, on 31 Mar 2027. Use the per-setting endpoints at /zones/{zone_id}/settings/{setting_id} instead.",
    detect: [
      {
        pattern:
          re`/zones/(?:\$\{[^}\s]+\}|\{[^}\s]*\}|%s|:[A-Za-z_]\w*|[0-9a-f]{32}|["'\x60]\s*\+\s*[\w.]+\s*\+\s*["'\x60])/settings(?![\w-]|/[\w{$%:])` +
          near(CLOUDFLARE_HINTS),
        label: "the Zone Settings Batch API",
      },
      { pattern: re`\.(?:Update)?ZoneSettings\(` + near(CLOUDFLARE_HINTS), label: "the Zone Settings Batch API" },
    ],
  },
  {
    id: "google-cloud-2027-03-31-app-engine-ruby33",
    kind: "endpoint-retirement",
    provider: "google-cloud",
    title: "App Engine stops deploys on Ruby 3.3",
    date: "2027-03-31",
    confidence: "official",
    sources: [
      {
        url: "https://cloud.google.com/appengine/docs/standard/lifecycle/support-schedule",
        title: "Runtime support schedule | App Engine standard environment | Google Cloud Documentation",
        checkedOn: CHECKED,
      },
      {
        url: "https://cloud.google.com/appengine/docs/standard/lifecycle/runtime-lifecycle",
        title: "Runtime lifecycle | App Engine standard environment",
        checkedOn: CHECKED,
      },
    ],
    summary:
      "The App Engine standard runtime ruby33 reaches end of support on 31 Mar 2027. Apps keep running and serving traffic, but you can no longer create or update apps on it, and it gets no security patches. Move to ruby34 or ruby40 before then.",
    detect: [
      appEngineRuntime("ruby33", "the ruby33 App Engine runtime"),
    ],
  },
  {
    id: "cloudflare-2027-04-02-radar-top-browsers",
    kind: "endpoint-retirement",
    provider: "cloudflare",
    title: "Cloudflare retires Radar top browsers and NetFlows summary endpoints",
    date: "2027-04-02",
    noticeDate: "2026-10-02",
    confidence: "official",
    sources: [
      {
        url: "https://developers.cloudflare.com/fundamentals/api/reference/deprecations/",
        title: "API deprecations · Cloudflare Fundamentals docs",
        checkedOn: CHECKED,
      },
    ],
    summary:
      "Cloudflare Radar's GET /radar/http/top/browser, GET /radar/http/top/browser_family and GET /radar/netflows/summary endpoints reach end of life on 2 Apr 2027. Use GET /radar/http/summary/{dimension} with BROWSER or BROWSER_FAMILY, and GET /radar/netflows/summary/{dimension} with PRODUCT.",
    detect: [
      { pattern: re`/radar/(?:http/top/browser(?:_family)?|netflows/summary)(?![\w-]|/[\w{$%:])` },
    ],
  },
  {
    id: "github-2027-04-17-ubuntu-22-04-retired",
    kind: "endpoint-retirement",
    provider: "github",
    title: "GitHub Actions retires ubuntu-22.04 runners",
    date: "2027-04-17",
    noticeDate: "2026-06-16",
    confidence: "official",
    sources: [
      {
        url: "https://github.com/actions/runner-images/issues/14254",
        title: "[Ubuntu] The Ubuntu 22 based runner images will begin deprecation on September 17th and will be fully unsupported by April 17th for GitHub Actions and Azure DevOps",
        checkedOn: CHECKED,
      },
    ],
    summary:
      "From 17 Apr 2027, workflow jobs using the ubuntu-22.04 or ubuntu-22.04-arm labels are terminated with an error. Switch to ubuntu-24.04, ubuntu-26.04 or ubuntu-latest, or ubuntu-24.04-arm or ubuntu-26.04-arm for Arm.",
    detect: [
      { files: ".github/workflows/*.yml", pattern: "runs-on:\\s*\\[?\\s*['\"]?ubuntu-22\\.04", label: "the ubuntu-22.04 runner" },
      { files: ".github/workflows/*.yaml", pattern: "runs-on:\\s*\\[?\\s*['\"]?ubuntu-22\\.04", label: "the ubuntu-22.04 runner" },
      ...UBUNTU_22_04_ELSEWHERE,
    ],
  },
  {
    id: "pipedream-2027-04-30-workflows-data",
    kind: "service-shutdown",
    provider: "pipedream",
    title: "Pipedream deletes all Workflows data",
    date: "2027-04-30",
    confidence: "official",
    sources: [
      {
        url: "https://pipedream.com/docs/workflows",
        title: "Pipedream Workflows are deprecated",
        checkedOn: CHECKED,
      },
      {
        url: "https://pipedream.com/docs/workflows/export-workflows",
        title: "Export Workflows",
        checkedOn: CHECKED,
      },
    ],
    summary:
      "Pipedream Workflows went offline on 4 Dec 2026, and on 30 Apr 2027 Pipedream permanently deletes all Workflows data, including credentials and OAuth tokens. Export your workflows as JSON before then; Pipedream Connect is not affected.",
    alternatives: [
      { name: "n8n", url: "https://n8n.io/" },
      { name: "Zapier", url: "https://zapier.com/" },
      { name: "Make", url: "https://www.make.com/" },
    ],
  },
  {
    id: "auth0-2027-04-30-hooks",
    kind: "endpoint-retirement",
    provider: "auth0",
    title: "Auth0 Hooks stop running",
    date: "2027-04-30",
    confidence: "official",
    sources: [
      {
        url: "https://auth0.com/docs/customize/hooks",
        title: "Auth0 Hooks - Auth0 Docs",
        checkedOn: CHECKED,
      },
    ],
    summary:
      "Auth0 Hooks reach end of life on 30 Apr 2027, when they stop running and are removed. Move any logic still in Hooks to Auth0 Actions.",
    detect: [
      { files: "*.tf", pattern: re`\bresource\s+"auth0_hook"`, label: "an Auth0 Hook" },
      { files: "tenant.yaml", pattern: re`^hooks:[ \t]*\r?\n[ \t]*-[ \t]`, label: "Auth0 Hooks" },
      { files: "tenant.yml", pattern: re`^hooks:[ \t]*\r?\n[ \t]*-[ \t]`, label: "Auth0 Hooks" },
      { pattern: re`\.auth0\.com/api/v2/hooks(?![\w-])`, label: "the Auth0 Hooks API" },
    ],
  },
  {
    id: "aws-2027-04-30-q-developer-ide",
    kind: "service-shutdown",
    provider: "aws",
    title: "AWS ends support for Amazon Q Developer IDE plugins",
    date: "2027-04-30",
    confidence: "official",
    sources: [
      {
        url: "https://docs.aws.amazon.com/amazonq/latest/qdeveloper-ug/q-developer-ide-end-of-support.html",
        title: "Amazon Q Developer IDE plugins end of support",
        checkedOn: CHECKED,
      },
    ],
    summary:
      "AWS discontinues support for the Amazon Q Developer IDE plugins on 30 Apr 2027. AWS points users to Kiro for inline suggestions, chat and code generation.",
    alternatives: [
      {
        name: "Kiro",
        url: "https://kiro.dev/",
        note: "The replacement AWS names.",
      },
    ],
    detect: [
      vscodeRecommendation(re`[Aa]mazon[Ww]eb[Ss]ervices\.amazon-q-vscode`, "the Amazon Q Developer extension"),
    ],
  },
  {
    id: "google-cloud-2027-04-30-app-engine-nodejs22",
    kind: "endpoint-retirement",
    provider: "google-cloud",
    title: "App Engine stops deploys on Node.js 22",
    date: "2027-04-30",
    confidence: "official",
    sources: [
      {
        url: "https://cloud.google.com/appengine/docs/standard/lifecycle/support-schedule",
        title: "Runtime support schedule | App Engine standard environment | Google Cloud Documentation",
        checkedOn: CHECKED,
      },
      {
        url: "https://cloud.google.com/appengine/docs/standard/lifecycle/runtime-lifecycle",
        title: "Runtime lifecycle | App Engine standard environment",
        checkedOn: CHECKED,
      },
    ],
    summary:
      "The App Engine standard runtime nodejs22 reaches end of support on 30 Apr 2027. Apps keep running and serving traffic, but you can no longer create or update apps on it, and it gets no security patches. Move to nodejs24 or nodejs26 before then.",
    detect: [
      appEngineRuntime("nodejs22", "the nodejs22 App Engine runtime"),
    ],
  },
  {
    id: "heroku-2027-05-01-heroku-22-builds",
    kind: "endpoint-retirement",
    provider: "heroku",
    title: "Heroku blocks deploys on the Heroku-22 stack",
    date: "2027-05-01",
    confidence: "official",
    sources: [
      {
        url: "https://help.heroku.com/NQNCQTEJ/heroku-22-end-of-life-faq",
        title: "Heroku-22 End-of-Life FAQ - Heroku Help",
        checkedOn: CHECKED,
      },
      {
        url: "https://devcenter.heroku.com/articles/heroku-22-stack",
        title: "Heroku-22 Stack | Heroku Dev Center",
        checkedOn: CHECKED,
      },
    ],
    summary:
      "Heroku-22 reaches end of life on 30 Apr 2027, and from 1 May 2027 apps on it can no longer build or deploy new code. Apps keep running but get no security updates, so upgrade to a newer stack. Some builds already fail on purpose, and they fail more often from 1 Feb and 1 Apr 2027.",
    detect: HEROKU_22,
  },
  {
    id: "auth0-2027-05-10-node-18-runtime",
    kind: "endpoint-retirement",
    provider: "auth0",
    title: "Auth0 ends the Node 18 extensibility runtime",
    date: "2027-05-10",
    confidence: "official",
    sources: [
      {
        url: "https://auth0.com/docs/customize/extensibility-runtime/runtimes",
        title: "Extensibility Runtimes",
        checkedOn: CHECKED,
      },
    ],
    summary:
      "Auth0's Node 18 runtime reaches end of life on 10 May 2027, and any code still targeting it is forced onto a newer runtime. Move Actions and other extensibility code to Node 22 and test it before then.",
    detect: [
      {
        files: "*.tf",
        pattern: re`\bruntime\s*=\s*"node18(?:-actions)?"(?<=\bresource\s+"auth0_action"\s+"[^"]*"\s*\{[^}]{0,3000})`,
        label: "the Auth0 Node 18 runtime",
      },
      { files: "tenant.yaml", pattern: re`runtime:(?<=^[ \t]+runtime:)[ \t]*["']?node18(?:-actions)?["']?(?=[ \t]*(?:#|$))`, label: "the Auth0 Node 18 runtime" },
      { files: "tenant.yml", pattern: re`runtime:(?<=^[ \t]+runtime:)[ \t]*["']?node18(?:-actions)?["']?(?=[ \t]*(?:#|$))`, label: "the Auth0 Node 18 runtime" },
      { files: "**/actions/*.json", pattern: re`"runtime"\s*:\s*"node18(?:-actions)?"`, label: "the Auth0 Node 18 runtime" },
    ],
  },
  {
    id: "cloudflare-2027-06-30-r2-custom-domain-routes",
    kind: "endpoint-retirement",
    provider: "cloudflare",
    title: "Cloudflare retires legacy R2 custom domain API routes",
    date: "2027-06-30",
    confidence: "official",
    sources: [
      {
        url: "https://developers.cloudflare.com/fundamentals/api/reference/deprecations/",
        title: "API deprecations · Cloudflare Fundamentals docs",
        checkedOn: CHECKED,
      },
    ],
    summary:
      "After 30 Jun 2027, Cloudflare no longer supports the legacy R2 API routes under /r2/buckets/{bucket_name}/custom_domains. Update integrations to the /r2/buckets/{bucket_name}/domains/custom routes.",
    detect: [
      { pattern: re`/r2/buckets/[^/\s"'\x60]+/custom_domains(?![\w-])`, label: "a legacy R2 custom domain API route" },
    ],
  },
  {
    id: "aws-2027-07-29-lambda-block-create",
    kind: "endpoint-retirement",
    provider: "aws",
    title: "AWS Lambda blocks new functions on old runtimes",
    date: "2027-07-29",
    confidence: "official",
    sources: [
      {
        url: "https://docs.aws.amazon.com/lambda/latest/dg/runtime-support-policy.html",
        title: "Runtime deprecation - AWS Lambda",
        checkedOn: CHECKED,
      },
      {
        url: "https://docs.aws.amazon.com/lambda/latest/dg/lambda-runtimes.html",
        title: "Lambda Event Function runtimes - AWS Lambda",
        checkedOn: CHECKED,
      },
    ],
    summary:
      "From 29 Jul 2027 Lambda blocks creating functions on nodejs16.x to nodejs22.x, python3.8 to python3.11, ruby3.2, ruby3.3, dotnet6, dotnet8, provided.al2, java8.al2, java11 and java17. Existing functions can still be invoked, and their code and configuration can still be updated until 31 Aug 2027, but new functions need a supported runtime.",
    detect: lambdaRules(
      re`nodejs(?:16|18|20|22)\.x|python3\.(?:8|9|10|11)|ruby3\.[23]|dotnet[68]|provided\.al2|java8\.al2|java1[17]`,
      re`nodejs(?:16|18|20|22)\.x|python3\.(?:8|9|10|11)|ruby3\.[23]|provided\.al2|java8\.al2`,
      re`NODEJS_(?:16|18|20|22)_X|PYTHON_3_(?:8|9|10|11)|RUBY_3_[23]|DOTNET_[68]|PROVIDED_AL2|JAVA_8_CORRETTO|JAVA_1[17]`,
      "a Lambda runtime that cannot create new functions",
    ),
  },
  {
    id: "aws-2027-08-31-lambda-block-update",
    kind: "endpoint-retirement",
    provider: "aws",
    title: "AWS Lambda blocks updates to functions on old runtimes",
    date: "2027-08-31",
    confidence: "official",
    sources: [
      {
        url: "https://docs.aws.amazon.com/lambda/latest/dg/runtime-support-policy.html",
        title: "Runtime deprecation - AWS Lambda",
        checkedOn: CHECKED,
      },
      {
        url: "https://docs.aws.amazon.com/lambda/latest/dg/lambda-runtimes.html",
        title: "Lambda Event Function runtimes - AWS Lambda",
        checkedOn: CHECKED,
      },
    ],
    summary:
      "From 31 Aug 2027 Lambda blocks code and configuration updates to functions on nodejs14.x to nodejs22.x, python3.7 to python3.11, ruby2.7, ruby3.2, ruby3.3, dotnet6, dotnet8, java8, java8.al2, java11, java17, go1.x, provided and provided.al2. Six of these (java8, go1.x, provided, ruby2.7, nodejs14.x and python3.7) have blocked new functions since early 2024. You can still switch a function to a supported runtime, such as provided.al2023 for Go, so upgrade before then or you cannot ship fixes to it.",
    detect: lambdaRules(
      re`nodejs(?:14|16|18|20|22)\.x|python3\.(?:7|8|9|10|11)|ruby2\.7|ruby3\.[23]|dotnet[68]|java8(?:\.al2)?|java1[17]|go1\.x|provided(?:\.al2)?`,
      re`nodejs(?:14|16|18|20|22)\.x|python3\.(?:7|8|9|10|11)|ruby2\.7|ruby3\.[23]|java8\.al2|go1\.x|provided(?:\.al2)?`,
      re`NODEJS_(?:14|16|18|20|22)_X|PYTHON_3_(?:7|8|9|10|11)|RUBY_(?:2_7|3_2|3_3)|DOTNET_[68]|JAVA_8(?:_CORRETTO)?|JAVA_1[17]|GO_1_X|PROVIDED(?:_AL2)?`,
      "a Lambda runtime that cannot be updated",
    ),
  },
  {
    id: "instant-2027-08-31-cloud-shutdown",
    kind: "service-shutdown",
    provider: "instant",
    title: "Instant Cloud shuts down",
    date: "2027-08-31",
    noticeDate: "2026-08-19",
    confidence: "official",
    sources: [
      {
        url: "https://www.instantdb.com/essays/instant_team_joins_openai",
        title: "The Instant team joins OpenAI",
        checkedOn: CHECKED,
      },
    ],
    summary:
      "All Instant (InstantDB) cloud apps shut down on 31 Aug 2027, and backups stay available until 31 Aug 2028. Instant is open source, so you can self-host it or move to another backend.",
    alternatives: [
      {
        name: "Self-hosted Instant",
        url: "https://www.instantdb.com/docs/self-hosting",
        note: "Instant's own self-hosting guide.",
      },
      { name: "Supabase", url: "https://supabase.com/" },
      { name: "Convex", url: "https://www.convex.dev/" },
    ],
    detect: [
      npmDep(re`@instantdb/[\w.-]+`, "the InstantDB client"),
      host(re`api\.instantdb\.com`, "Instant Cloud"),
    ],
  },
  {
    id: "firebase-2027-09-30-test-lab",
    kind: "service-shutdown",
    provider: "firebase",
    title: "Firebase Test Lab shuts down",
    date: "2027-09-30",
    confidence: "official",
    sources: [
      {
        url: "https://firebase.google.com/docs/test-lab",
        title: "Firebase Test Lab",
        checkedOn: CHECKED,
      },
    ],
    summary:
      "Firebase Test Lab is fully shut down on 30 Sep 2027. Google points users to the Developer Device Platform on Google Cloud to keep testing on devices.",
    alternatives: [
      {
        name: "Developer Device Platform",
        url: "https://docs.cloud.google.com/developer-device-platform/device-run/migrate",
        note: "The replacement Google names, with a migration guide.",
      },
    ],
    detect: [
      { pattern: re`\bgcloud\s+(?:(?:beta|alpha)\s+)?firebase\s+test\s+(?:android|ios)\s+run\b`, label: "Firebase Test Lab" },
    ],
  },
  {
    id: "google-cloud-2027-10-24-app-engine-python311",
    kind: "endpoint-retirement",
    provider: "google-cloud",
    title: "App Engine stops deploys on Python 3.11",
    date: "2027-10-24",
    confidence: "official",
    sources: [
      {
        url: "https://cloud.google.com/appengine/docs/standard/lifecycle/support-schedule",
        title: "Runtime support schedule | App Engine standard environment | Google Cloud Documentation",
        checkedOn: CHECKED,
      },
      {
        url: "https://cloud.google.com/appengine/docs/standard/lifecycle/runtime-lifecycle",
        title: "Runtime lifecycle | App Engine standard environment",
        checkedOn: CHECKED,
      },
    ],
    summary:
      "The App Engine standard runtime python311 reaches end of support on 24 Oct 2027. Apps keep running and serving traffic, but you can no longer create or update apps on it, and it gets no security patches. Move to python312 or later before then.",
    detect: [
      appEngineRuntime("python311", "the python311 App Engine runtime"),
    ],
  },
  {
    id: "twilio-2027-10-31-notify",
    kind: "service-shutdown",
    provider: "twilio",
    title: "Twilio Notify stops working",
    date: "2027-10-31",
    noticeDate: "2026-11-18",
    confidence: "official",
    sources: [
      {
        url: "https://www.twilio.com/en-us/changelog/twilio-notify-end-of-life-timing-update",
        title: "Twilio Notify end of life moves to October 31, 2027 | Twilio",
        checkedOn: CHECKED,
      },
    ],
    summary:
      "After 31 Oct 2027, requests to the Twilio Notify API stop working, so push and SMS sent through Notify no longer arrive. Twilio suggests its Bulk Messaging API for SMS and its new Push Notifications API, in private beta, for push.",
    detect: [
      host(re`notify\.twilio\.com`, "the Twilio Notify API"),
      { pattern: re`\bnotify\s*(?:\.|->)\s*(?:v1\s*(?:\.|->)\s*)?services\s*\(`, label: "the Twilio Notify API" },
      { pattern: re`\b(?:com\.twilio\.rest\.notify|Twilio\.Rest\.Notify)\b|\bNotifyV1\s*\.\s*[A-Z]\w*\s*\(`, label: "the Twilio Notify API" },
    ],
  },
  {
    id: "github-2027-11-29-macos-15",
    kind: "endpoint-retirement",
    provider: "github",
    title: "GitHub Actions plans to retire macOS 15 runners",
    date: "2027-11-29",
    noticeDate: "2026-12-03",
    confidence: "official",
    sources: [
      {
        url: "https://github.com/actions/runner-images/issues/15456",
        title: "[macOS] The macOS 15 Sequoia based runner images will begin deprecation on August 2 and will be fully unsupported by November 29, 2027",
        checkedOn: CHECKED,
      },
    ],
    summary:
      "GitHub plans to retire its macOS 15 runners on 29 Nov 2027, when jobs using macos-15, macos-15-xlarge, macos-15-intel or macos-15-large fail, and has proposed brownouts on set days from 1 to 24 Nov 2027. GitHub says to move macos-15 to macos-26 or macos-latest, and macos-15-xlarge to macos-26-xlarge.",
    detect: workflowLabel(re`macos-15(?:-xlarge|-large|-intel)?`, "the macOS 15 runner"),
  },
  {
    id: "atlassian-2027-12-15-opsgenie",
    kind: "service-shutdown",
    provider: "atlassian",
    title: "Opsgenie shuts down",
    date: "2027-12-15",
    confidence: "official",
    sources: [
      {
        url: "https://www.atlassian.com/software/opsgenie/migration",
        title: "Migrate Opsgenie with no downtime",
        checkedOn: CHECKED,
      },
      {
        url: "https://www.atlassian.com/blog/company-news/evolution-of-it-operations",
        title: "The Evolution of IT Operations and Opsgenie - Inside Atlassian",
        checkedOn: CHECKED,
      },
    ],
    summary:
      "Atlassian shuts Opsgenie down on 15 Dec 2027 and deletes any data not moved by then. Its 2025 notice said 5 Apr 2027, but Atlassian's migration page now gives 15 Dec. Move alerts and on-call schedules to Jira Service Management or another tool.",
    alternatives: [
      {
        name: "Jira Service Management",
        url: "https://www.atlassian.com/software/jira/service-management",
        note: "Atlassian's own replacement.",
      },
      { name: "PagerDuty", url: "https://www.pagerduty.com/" },
      { name: "incident.io", url: "https://incident.io/" },
    ],
    detect: [
      host(re`api(?:\.eu)?\.opsgenie\.com`, "the Opsgenie API"),
      npmDep("opsgenie-sdk", "the Opsgenie SDK"),
      ...pypiDep(re`opsgenie[-_.]sdk`, "the Opsgenie SDK"),
      goMod(re`github\.com/opsgenie/opsgenie-go-sdk(?:-v2)?`, "the Opsgenie SDK"),
      {
        files: "*.tf",
        pattern: re`\bprovider\s+"opsgenie"|\bsource\s*=\s*"opsgenie/opsgenie"|\bresource\s+"opsgenie_\w+"`,
        label: "the Opsgenie Terraform provider",
      },
    ],
  },
  {
    id: "google-cloud-2027-12-31-app-engine-php83",
    kind: "endpoint-retirement",
    provider: "google-cloud",
    title: "App Engine stops deploys on PHP 8.3",
    date: "2027-12-31",
    confidence: "official",
    sources: [
      {
        url: "https://cloud.google.com/appengine/docs/standard/lifecycle/support-schedule",
        title: "Runtime support schedule | App Engine standard environment | Google Cloud Documentation",
        checkedOn: CHECKED,
      },
      {
        url: "https://cloud.google.com/appengine/docs/standard/lifecycle/runtime-lifecycle",
        title: "Runtime lifecycle | App Engine standard environment",
        checkedOn: CHECKED,
      },
    ],
    summary:
      "The App Engine standard runtime php83 reaches end of support on 31 Dec 2027. Apps keep running and serving traffic, but you can no longer create or update apps on it, and it gets no security patches. Move to php84 or php85 before then.",
    detect: [
      appEngineRuntime("php83", "the php83 App Engine runtime"),
    ],
  },
];
