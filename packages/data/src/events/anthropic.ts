import type { BreakEvent } from "../types.js";

// Anthropic events. Source: https://platform.claude.com/docs/en/about-claude/model-deprecations, read 22 Dec 2026.
// One event per row of the deprecation history tables, Claude API model IDs only. The page's dates apply to
// Anthropic-operated platforms (Claude API, Claude Platform on AWS, Claude Models on Google Cloud (Anthropic
// managed), Microsoft Foundry). Amazon Bedrock and Google-managed Vertex set their own schedules and use
// different model IDs; those belong in aws-bedrock.ts and google.ts.
// Alias IDs. The page names the 4.5 aliases (claude-opus-4-5, claude-sonnet-4-5). Older aliases are no longer on
// Anthropic's live pages, so they come from Anthropic's own models pages as archived by the Internet Archive:
// the "Model names" table of "All models overview" on 3 Mar 2025 (claude-3-7-sonnet-latest, claude-3-5-haiku-latest,
// claude-3-5-sonnet-latest, claude-3-opus-latest) and the "Model aliases" table of "Models overview" on 2 Sep 2025
// (claude-opus-4-1, claude-opus-4-0, claude-sonnet-4-0). Each alias "points to the most recent snapshot", and no
// later snapshot came out for these minor versions, so an alias stops working with its snapshot. Anthropic's
// TypeScript SDK said so directly: its DEPRECATED_MODELS table (commit a3f3c972, 6 Jun 2026) gives each 3.7,
// 3.5 Haiku, 4.0 and 4.1 alias the same end-of-life date as its snapshot. Those events cite the archived page second.
// Left out: claude-opus-4-1. Google-managed Vertex AI still serves claude-opus-4-1@20250805 (Anthropic's models
// overview says Opus 4.1 is retired "except on Claude Models on Google Cloud (Google managed) and Bedrock"), and the
// scanner matches a plain ID right before "@", so listing the alias here would flag that working Vertex code as
// broken. Add it once the scanner can tell a Vertex "@" ID from a Claude API alias.
// Also left out: claude-4-sonnet-20250514 and claude-4-opus-20250514. The SDK's model list carried them, but no
// docs page names them as aliases, and they left the SDK list three months before their snapshots retired.
// Not included: models with no announced retirement date (claude-mythos-preview is deprecated with the
// date "to be announced"; active models only have "not sooner than" dates).
// Microsoft Foundry: Anthropic says these dates apply to Foundry, and its models overview says "Foundry follows
// the Claude API lifecycle schedule". Microsoft's own page
// (https://learn.microsoft.com/en-us/azure/foundry/openai/concepts/model-retirement-schedule, read 22 Dec 2026)
// lists later fixed dates, for example claude-opus-4-5 on 22 Feb 2027. The earlier date here is the safe one;
// the Opus 4.5 summary names Foundry so Foundry users see it, and azure-openai.ts dates its Foundry row 22 Jan 2027
// too, so code that calls Foundry gets the earlier date.
// Watch: the same Microsoft page lists claude-haiku-4-5 retiring on 22 Feb 2027, but Anthropic still lists
// claude-haiku-4-5-20251001 as active, so it stays the recommended replacement in the events below.
// Re-check the Anthropic page for a Haiku 4.5 retirement notice.

export const anthropicEvents: BreakEvent[] = [
  {
    id: "anthropic-2027-01-22-claude-opus-4-5-20251101",
    kind: "model-retirement",
    provider: "anthropic",
    title: "Anthropic retires claude-opus-4-5",
    date: "2027-01-22",
    noticeDate: "2026-11-23",
    models: ["claude-opus-4-5-20251101", "claude-opus-4-5"],
    replacements: ["claude-opus-5-6", "claude-opus-5-5"],
    confidence: "official",
    sources: [
      { url: "https://platform.claude.com/docs/en/about-claude/model-deprecations", title: "Model deprecations (Claude API docs)", checkedOn: "2026-12-22" },
    ],
    summary: "Requests to claude-opus-4-5-20251101 or claude-opus-4-5 fail from 22 Jan 2027 on the Claude API and on Microsoft Foundry, which Anthropic says follows the same dates. Move to claude-opus-5-6, or to claude-opus-5-5 if your organization cannot meet the Opus 5.6 data retention requirement. Both return a 400 error if you set temperature, top_p or top_k to a non-default value, so remove them when you switch.",
  },
  {
    id: "anthropic-2026-11-30-claude-sonnet-4-5-20250929",
    kind: "model-retirement",
    provider: "anthropic",
    title: "Anthropic retired claude-sonnet-4-5",
    date: "2026-11-30",
    noticeDate: "2026-09-30",
    models: ["claude-sonnet-4-5-20250929", "claude-sonnet-4-5"],
    replacements: ["claude-sonnet-5-6"],
    confidence: "official",
    sources: [
      { url: "https://platform.claude.com/docs/en/about-claude/model-deprecations", title: "Model deprecations (Claude API docs)", checkedOn: "2026-12-22" },
    ],
    summary: "Requests to claude-sonnet-4-5-20250929 or claude-sonnet-4-5 have failed on the Claude API since 30 Nov 2026, with a 404 not_found_error from the Messages API. Anthropic recommends claude-sonnet-5-6.",
  },
  {
    id: "anthropic-2026-08-05-claude-opus-4-1-20250805",
    kind: "model-retirement",
    provider: "anthropic",
    title: "Anthropic retired claude-opus-4-1-20250805",
    date: "2026-08-05",
    noticeDate: "2026-06-05",
    models: ["claude-opus-4-1-20250805"],
    replacements: ["claude-opus-4-8"],
    confidence: "official",
    sources: [
      { url: "https://platform.claude.com/docs/en/about-claude/model-deprecations", title: "Model deprecations (Claude API docs)", checkedOn: "2026-12-22" },
    ],
    summary: "Requests to claude-opus-4-1-20250805 have failed on the Claude API since 5 Aug 2026, with a 404 not_found_error from the Messages API. Anthropic recommends claude-opus-4-8.",
  },
  {
    id: "anthropic-2026-06-15-claude-sonnet-4-20250514",
    kind: "model-retirement",
    provider: "anthropic",
    title: "Anthropic retired claude-sonnet-4-20250514",
    date: "2026-06-15",
    noticeDate: "2026-04-14",
    models: ["claude-sonnet-4-20250514", "claude-sonnet-4-0"],
    replacements: ["claude-sonnet-5-5"],
    confidence: "official",
    sources: [
      { url: "https://platform.claude.com/docs/en/about-claude/model-deprecations", title: "Model deprecations (Claude API docs)", checkedOn: "2026-12-22" },
      { url: "https://web.archive.org/web/20250902222036/https://docs.anthropic.com/en/docs/about-claude/models/overview", title: "Models overview, archived 2 Sep 2025, model aliases table (Anthropic docs via Internet Archive)", checkedOn: "2026-12-22" },
    ],
    summary: "Requests to claude-sonnet-4-20250514 or its alias claude-sonnet-4-0 have failed on the Claude API since 15 Jun 2026, with a 404 not_found_error from the Messages API. Anthropic recommends claude-sonnet-5-5.",
  },
  {
    id: "anthropic-2026-06-15-claude-opus-4-20250514",
    kind: "model-retirement",
    provider: "anthropic",
    title: "Anthropic retired claude-opus-4-20250514",
    date: "2026-06-15",
    noticeDate: "2026-04-14",
    models: ["claude-opus-4-20250514", "claude-opus-4-0"],
    replacements: ["claude-opus-4-8"],
    confidence: "official",
    sources: [
      { url: "https://platform.claude.com/docs/en/about-claude/model-deprecations", title: "Model deprecations (Claude API docs)", checkedOn: "2026-12-22" },
      { url: "https://web.archive.org/web/20250902222036/https://docs.anthropic.com/en/docs/about-claude/models/overview", title: "Models overview, archived 2 Sep 2025, model aliases table (Anthropic docs via Internet Archive)", checkedOn: "2026-12-22" },
    ],
    summary: "Requests to claude-opus-4-20250514 or its alias claude-opus-4-0 have failed on the Claude API since 15 Jun 2026, with a 404 not_found_error from the Messages API. Anthropic recommends claude-opus-4-8.",
  },
  {
    id: "anthropic-2026-04-20-claude-3-haiku-20240307",
    kind: "model-retirement",
    provider: "anthropic",
    title: "Anthropic retired claude-3-haiku-20240307",
    date: "2026-04-20",
    noticeDate: "2026-02-19",
    models: ["claude-3-haiku-20240307"],
    replacements: ["claude-haiku-4-5-20251001"],
    confidence: "official",
    sources: [
      { url: "https://platform.claude.com/docs/en/about-claude/model-deprecations", title: "Model deprecations (Claude API docs)", checkedOn: "2026-12-22" },
    ],
    summary: "Requests to claude-3-haiku-20240307 have failed on the Claude API since 20 Apr 2026, with a 404 not_found_error from the Messages API. Anthropic recommends claude-haiku-4-5-20251001.",
  },
  {
    id: "anthropic-2026-02-19-claude-3-5-haiku-20241022",
    kind: "model-retirement",
    provider: "anthropic",
    title: "Anthropic retired claude-3-5-haiku-20241022",
    date: "2026-02-19",
    noticeDate: "2025-12-19",
    models: ["claude-3-5-haiku-20241022", "claude-3-5-haiku-latest"],
    replacements: ["claude-haiku-4-5-20251001"],
    confidence: "official",
    sources: [
      { url: "https://platform.claude.com/docs/en/about-claude/model-deprecations", title: "Model deprecations (Claude API docs)", checkedOn: "2026-12-22" },
      { url: "https://web.archive.org/web/20250303051919/https://docs.anthropic.com/en/docs/about-claude/models/all-models", title: "All models overview, archived 3 Mar 2025, model names and -latest aliases (Anthropic docs via Internet Archive)", checkedOn: "2026-12-22" },
    ],
    summary: "Requests to claude-3-5-haiku-20241022 or its alias claude-3-5-haiku-latest have failed on the Claude API since 19 Feb 2026, with a 404 not_found_error from the Messages API. Anthropic recommends claude-haiku-4-5-20251001.",
  },
  {
    id: "anthropic-2026-02-19-claude-3-7-sonnet-20250219",
    kind: "model-retirement",
    provider: "anthropic",
    title: "Anthropic retired claude-3-7-sonnet-20250219",
    date: "2026-02-19",
    noticeDate: "2025-10-28",
    models: ["claude-3-7-sonnet-20250219", "claude-3-7-sonnet-latest"],
    replacements: ["claude-sonnet-5-5"],
    confidence: "official",
    sources: [
      { url: "https://platform.claude.com/docs/en/about-claude/model-deprecations", title: "Model deprecations (Claude API docs)", checkedOn: "2026-12-22" },
      { url: "https://web.archive.org/web/20250303051919/https://docs.anthropic.com/en/docs/about-claude/models/all-models", title: "All models overview, archived 3 Mar 2025, model names and -latest aliases (Anthropic docs via Internet Archive)", checkedOn: "2026-12-22" },
    ],
    summary: "Requests to claude-3-7-sonnet-20250219 or its alias claude-3-7-sonnet-latest have failed on the Claude API since 19 Feb 2026, with a 404 not_found_error from the Messages API. Anthropic recommends claude-sonnet-5-5.",
  },
  {
    id: "anthropic-2025-10-28-claude-3-5-sonnet-20240620",
    kind: "model-retirement",
    provider: "anthropic",
    title: "Anthropic retired claude-3-5-sonnet-20240620",
    date: "2025-10-28",
    noticeDate: "2025-08-13",
    models: ["claude-3-5-sonnet-20240620"],
    replacements: ["claude-sonnet-5-5"],
    confidence: "official",
    sources: [
      { url: "https://platform.claude.com/docs/en/about-claude/model-deprecations", title: "Model deprecations (Claude API docs)", checkedOn: "2026-12-22" },
    ],
    summary: "Requests to claude-3-5-sonnet-20240620 have failed on the Claude API since 28 Oct 2025, with a 404 not_found_error from the Messages API. Anthropic recommends claude-sonnet-5-5.",
  },
  {
    id: "anthropic-2025-10-28-claude-3-5-sonnet-20241022",
    kind: "model-retirement",
    provider: "anthropic",
    title: "Anthropic retired claude-3-5-sonnet-20241022",
    date: "2025-10-28",
    noticeDate: "2025-08-13",
    models: ["claude-3-5-sonnet-20241022", "claude-3-5-sonnet-latest"],
    replacements: ["claude-sonnet-5-5"],
    confidence: "official",
    sources: [
      { url: "https://platform.claude.com/docs/en/about-claude/model-deprecations", title: "Model deprecations (Claude API docs)", checkedOn: "2026-12-22" },
      { url: "https://web.archive.org/web/20250303051919/https://docs.anthropic.com/en/docs/about-claude/models/all-models", title: "All models overview, archived 3 Mar 2025, model names and -latest aliases (Anthropic docs via Internet Archive)", checkedOn: "2026-12-22" },
    ],
    summary: "Requests to claude-3-5-sonnet-20241022 or its alias claude-3-5-sonnet-latest have failed on the Claude API since 28 Oct 2025, with a 404 not_found_error from the Messages API. Anthropic recommends claude-sonnet-5-5.",
  },
  {
    id: "anthropic-2026-01-05-claude-3-opus-20240229",
    kind: "model-retirement",
    provider: "anthropic",
    title: "Anthropic retired claude-3-opus-20240229",
    date: "2026-01-05",
    noticeDate: "2025-06-30",
    models: ["claude-3-opus-20240229", "claude-3-opus-latest"],
    replacements: ["claude-opus-4-8"],
    confidence: "official",
    sources: [
      { url: "https://platform.claude.com/docs/en/about-claude/model-deprecations", title: "Model deprecations (Claude API docs)", checkedOn: "2026-12-22" },
      { url: "https://web.archive.org/web/20250303051919/https://docs.anthropic.com/en/docs/about-claude/models/all-models", title: "All models overview, archived 3 Mar 2025, model names and -latest aliases (Anthropic docs via Internet Archive)", checkedOn: "2026-12-22" },
    ],
    summary: "Requests to claude-3-opus-20240229 or its alias claude-3-opus-latest have failed on the Claude API since 5 Jan 2026, with a 404 not_found_error from the Messages API. Anthropic recommends claude-opus-4-8.",
  },
  {
    id: "anthropic-2025-07-21-claude-2.0",
    kind: "model-retirement",
    provider: "anthropic",
    title: "Anthropic retired claude-2.0",
    date: "2025-07-21",
    noticeDate: "2025-01-21",
    models: ["claude-2.0"],
    replacements: ["claude-opus-4-8"],
    confidence: "official",
    sources: [
      { url: "https://platform.claude.com/docs/en/about-claude/model-deprecations", title: "Model deprecations (Claude API docs)", checkedOn: "2026-12-22" },
    ],
    summary: "Requests to claude-2.0 have failed on the Claude API since 21 Jul 2025, with a 404 not_found_error from the Messages API. Anthropic recommends claude-opus-4-8.",
  },
  {
    id: "anthropic-2025-07-21-claude-2.1",
    kind: "model-retirement",
    provider: "anthropic",
    title: "Anthropic retired claude-2.1",
    date: "2025-07-21",
    noticeDate: "2025-01-21",
    models: ["claude-2.1"],
    replacements: ["claude-opus-4-8"],
    confidence: "official",
    sources: [
      { url: "https://platform.claude.com/docs/en/about-claude/model-deprecations", title: "Model deprecations (Claude API docs)", checkedOn: "2026-12-22" },
    ],
    summary: "Requests to claude-2.1 have failed on the Claude API since 21 Jul 2025, with a 404 not_found_error from the Messages API. Anthropic recommends claude-opus-4-8.",
  },
  {
    id: "anthropic-2025-07-21-claude-3-sonnet-20240229",
    kind: "model-retirement",
    provider: "anthropic",
    title: "Anthropic retired claude-3-sonnet-20240229",
    date: "2025-07-21",
    noticeDate: "2025-01-21",
    models: ["claude-3-sonnet-20240229"],
    replacements: ["claude-sonnet-5-5"],
    confidence: "official",
    sources: [
      { url: "https://platform.claude.com/docs/en/about-claude/model-deprecations", title: "Model deprecations (Claude API docs)", checkedOn: "2026-12-22" },
    ],
    summary: "Requests to claude-3-sonnet-20240229 have failed on the Claude API since 21 Jul 2025, with a 404 not_found_error from the Messages API. Anthropic recommends claude-sonnet-5-5.",
  },
  {
    id: "anthropic-2024-11-06-claude-1.0",
    kind: "model-retirement",
    provider: "anthropic",
    title: "Anthropic retired claude-1.0",
    date: "2024-11-06",
    noticeDate: "2024-09-04",
    models: ["claude-1.0"],
    replacements: ["claude-haiku-4-5-20251001"],
    confidence: "official",
    sources: [
      { url: "https://platform.claude.com/docs/en/about-claude/model-deprecations", title: "Model deprecations (Claude API docs)", checkedOn: "2026-12-22" },
    ],
    summary: "Requests to claude-1.0 have failed on the Claude API since 6 Nov 2024, with a 404 not_found_error from the Messages API. Anthropic recommends claude-haiku-4-5-20251001.",
  },
  {
    id: "anthropic-2024-11-06-claude-1.1",
    kind: "model-retirement",
    provider: "anthropic",
    title: "Anthropic retired claude-1.1",
    date: "2024-11-06",
    noticeDate: "2024-09-04",
    models: ["claude-1.1"],
    replacements: ["claude-haiku-4-5-20251001"],
    confidence: "official",
    sources: [
      { url: "https://platform.claude.com/docs/en/about-claude/model-deprecations", title: "Model deprecations (Claude API docs)", checkedOn: "2026-12-22" },
    ],
    summary: "Requests to claude-1.1 have failed on the Claude API since 6 Nov 2024, with a 404 not_found_error from the Messages API. Anthropic recommends claude-haiku-4-5-20251001.",
  },
  {
    id: "anthropic-2024-11-06-claude-1.2",
    kind: "model-retirement",
    provider: "anthropic",
    title: "Anthropic retired claude-1.2",
    date: "2024-11-06",
    noticeDate: "2024-09-04",
    models: ["claude-1.2"],
    replacements: ["claude-haiku-4-5-20251001"],
    confidence: "official",
    sources: [
      { url: "https://platform.claude.com/docs/en/about-claude/model-deprecations", title: "Model deprecations (Claude API docs)", checkedOn: "2026-12-22" },
    ],
    summary: "Requests to claude-1.2 have failed on the Claude API since 6 Nov 2024, with a 404 not_found_error from the Messages API. Anthropic recommends claude-haiku-4-5-20251001.",
  },
  {
    id: "anthropic-2024-11-06-claude-1.3",
    kind: "model-retirement",
    provider: "anthropic",
    title: "Anthropic retired claude-1.3",
    date: "2024-11-06",
    noticeDate: "2024-09-04",
    models: ["claude-1.3"],
    replacements: ["claude-haiku-4-5-20251001"],
    confidence: "official",
    sources: [
      { url: "https://platform.claude.com/docs/en/about-claude/model-deprecations", title: "Model deprecations (Claude API docs)", checkedOn: "2026-12-22" },
    ],
    summary: "Requests to claude-1.3 have failed on the Claude API since 6 Nov 2024, with a 404 not_found_error from the Messages API. Anthropic recommends claude-haiku-4-5-20251001.",
  },
  {
    id: "anthropic-2024-11-06-claude-instant-1.0",
    kind: "model-retirement",
    provider: "anthropic",
    title: "Anthropic retired claude-instant-1.0",
    date: "2024-11-06",
    noticeDate: "2024-09-04",
    models: ["claude-instant-1.0"],
    replacements: ["claude-haiku-4-5-20251001"],
    confidence: "official",
    sources: [
      { url: "https://platform.claude.com/docs/en/about-claude/model-deprecations", title: "Model deprecations (Claude API docs)", checkedOn: "2026-12-22" },
    ],
    summary: "Requests to claude-instant-1.0 have failed on the Claude API since 6 Nov 2024, with a 404 not_found_error from the Messages API. Anthropic recommends claude-haiku-4-5-20251001.",
  },
  {
    id: "anthropic-2024-11-06-claude-instant-1.1",
    kind: "model-retirement",
    provider: "anthropic",
    title: "Anthropic retired claude-instant-1.1",
    date: "2024-11-06",
    noticeDate: "2024-09-04",
    models: ["claude-instant-1.1"],
    replacements: ["claude-haiku-4-5-20251001"],
    confidence: "official",
    sources: [
      { url: "https://platform.claude.com/docs/en/about-claude/model-deprecations", title: "Model deprecations (Claude API docs)", checkedOn: "2026-12-22" },
    ],
    summary: "Requests to claude-instant-1.1 have failed on the Claude API since 6 Nov 2024, with a 404 not_found_error from the Messages API. Anthropic recommends claude-haiku-4-5-20251001.",
  },
  {
    id: "anthropic-2024-11-06-claude-instant-1.2",
    kind: "model-retirement",
    provider: "anthropic",
    title: "Anthropic retired claude-instant-1.2",
    date: "2024-11-06",
    noticeDate: "2024-09-04",
    models: ["claude-instant-1.2"],
    replacements: ["claude-haiku-4-5-20251001"],
    confidence: "official",
    sources: [
      { url: "https://platform.claude.com/docs/en/about-claude/model-deprecations", title: "Model deprecations (Claude API docs)", checkedOn: "2026-12-22" },
    ],
    summary: "Requests to claude-instant-1.2 have failed on the Claude API since 6 Nov 2024, with a 404 not_found_error from the Messages API. Anthropic recommends claude-haiku-4-5-20251001.",
  },
];
