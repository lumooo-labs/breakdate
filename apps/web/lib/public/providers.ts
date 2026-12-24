// Display names for providers and event kinds. Owner: web-public.
// Pure: safe in server and client code, no data imports.
import type { EventKind } from "@breakdate/data";

const PROVIDER_LABELS: Readonly<Record<string, string>> = {
  openai: "OpenAI",
  "azure-openai": "Azure OpenAI",
  anthropic: "Anthropic",
  google: "Google",
  "google-vertex": "Google Vertex AI",
  "google-cloud": "Google Cloud",
  "aws-bedrock": "Amazon Bedrock",
  aws: "AWS",
  mistral: "Mistral",
  cohere: "Cohere",
  dashscope: "Alibaba Cloud (DashScope)",
  abliteration: "Abliteration",
  heroku: "Heroku",
  cloudflare: "Cloudflare",
  firebase: "Firebase",
  github: "GitHub",
  auth0: "Auth0",
  circleci: "CircleCI",
  railway: "Railway",
  "val-town": "Val Town",
  stripe: "Stripe",
  leancloud: "LeanCloud",
  reddit: "Reddit",
  sourcegraph: "Sourcegraph",
  netlify: "Netlify",
  gadget: "Gadget",
  "lemon-squeezy": "Lemon Squeezy",
  pipedream: "Pipedream",
  instant: "Instant",
  twilio: "Twilio",
  atlassian: "Atlassian",
};

/** Where model calls go, for "Code that calls X through ...". Model providers only. */
const PROVIDER_SURFACES: Readonly<Record<string, string>> = {
  openai: "the OpenAI API",
  "azure-openai": "Azure OpenAI (Microsoft Foundry)",
  anthropic: "the Claude API",
  google: "the Gemini API",
  "google-vertex": "Vertex AI",
  "aws-bedrock": "Amazon Bedrock",
  mistral: "the Mistral API",
  cohere: "the Cohere API",
  dashscope: "Alibaba Cloud Model Studio (DashScope)",
};

/** Cloud platforms that resell other makers' models. Their dates can differ from the maker's. */
const PLATFORMS = new Set(["azure-openai", "google-vertex", "aws-bedrock"]);

/** "OpenAI", "Azure OpenAI". Unknown slugs become "Some Slug". */
export function providerLabel(provider: string): string {
  const known = PROVIDER_LABELS[provider];
  if (known) return known;
  return provider
    .split(/[-_\s]+/)
    .filter(Boolean)
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
    .join(" ");
}

/** "the OpenAI API". Falls back to the provider's name. */
export function providerSurface(provider: string): string {
  return PROVIDER_SURFACES[provider] ?? providerLabel(provider);
}

export function isPlatform(provider: string): boolean {
  return PLATFORMS.has(provider);
}

export const KIND_LABELS: Readonly<Record<EventKind, string>> = {
  "model-retirement": "Model shutdown",
  "endpoint-retirement": "Endpoint or feature shutdown",
  "service-shutdown": "Service shutdown",
  "price-change": "Price change",
  "free-tier-cut": "Free tier cut",
};

export const KIND_ORDER: readonly EventKind[] = [
  "model-retirement",
  "endpoint-retirement",
  "service-shutdown",
  "price-change",
  "free-tier-cut",
];

export function kindLabel(kind: EventKind): string {
  return KIND_LABELS[kind] ?? kind;
}

export function isKind(value: string): value is EventKind {
  return (KIND_ORDER as readonly string[]).includes(value);
}

/** Kinds that stop code from working, as opposed to price or plan changes. */
export function isBreakingKind(kind: EventKind): boolean {
  return kind === "model-retirement" || kind === "endpoint-retirement" || kind === "service-shutdown";
}

/** The label the rules require: "Official" or "Reported, check vendor". */
export function confidenceLabel(confidence: "official" | "tracker"): string {
  return confidence === "official" ? "Official" : "Reported, check vendor";
}
