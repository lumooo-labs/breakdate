import type { BreakEvent } from "../types.js";

// Tracker events: dates reported by LiteLLM's community-maintained model list (MIT licence),
// https://github.com/BerriAI/litellm/blob/main/model_prices_and_context_window.json, extract read 21 Dec 2026.
// Not official. confidence is "tracker" and the UI must label these "reported, check vendor".
// Rules: deprecation_date from 22 Dec 2026 to 31 Dec 2027 only; LiteLLM routing prefixes, Regions and image size
// prefixes are stripped to get the vendor's own model ID; aggregators and hosts that resell other makers' models
// (openrouter, together, fireworks, deepinfra, databricks, wandb, crusoe, friendliai, chatgpt, claude_platform and
// similar) are skipped; fine-tune IDs (ft:) are skipped. A model is left out when any official event for the same
// provider already lists it (matching ignores case, Vertex @versions and Bedrock geo prefixes such as us.).
// It is also left out when an official event for the same provider lists the same model on the same date under
// another spelling: dated snapshot suffixes, Mistral YYMM versions and -latest are ignored, dots count as dashes, and
// LiteLLM's tts-1, tts-1-hd, whisper-1 and chat-latest for Azure count as Azure's tts, tts-hd, whisper and
// gpt-chat-latest (the official gpt-chat-latest event carries the date of its earliest running version, 12 Jan 2027,
// and names the 2 Feb 2027 date of version 2026-10-07 in its summary). Also left out: models the Azure schedule lists
// with no retirement date (mistral-large-4-latest), mistral-medium-3 (not a Mistral API ID; Mistral's page lists
// Mistral Medium 3 as mistral-medium-2505, retired 31 Aug 2026), and four gpt-4o audio and realtime preview snapshots
// that OpenAI's model pages list as shut down.
// One event per provider and date. Regenerate when official files change, and drop entries an official page covers.

export const trackerEvents: BreakEvent[] = [
  {
    id: "abliteration-2026-12-24-abliterated-model-large",
    kind: "model-retirement",
    provider: "abliteration",
    title: "Reported: Abliteration retires abliterated-model-large",
    date: "2026-12-24",
    models: ["abliterated-model-large"],
    confidence: "tracker",
    sources: [
      { url: "https://github.com/BerriAI/litellm/blob/main/model_prices_and_context_window.json", title: "LiteLLM model list (community-maintained)", checkedOn: "2026-12-21" },
    ],
    summary: "A community-maintained list (LiteLLM) reports that Abliteration stops serving this model on 24 Dec 2026. This date is not from an official Abliteration page, so check it with Abliteration before you rely on it.",
  },
  {
    id: "mistral-2026-12-31-mistral-code-fim-latest",
    kind: "model-retirement",
    provider: "mistral",
    title: "Reported: Mistral retires mistral-code-fim-latest and mistral-code-latest",
    date: "2026-12-31",
    models: ["mistral-code-fim-latest", "mistral-code-latest"],
    confidence: "tracker",
    sources: [
      { url: "https://github.com/BerriAI/litellm/blob/main/model_prices_and_context_window.json", title: "LiteLLM model list (community-maintained)", checkedOn: "2026-12-21" },
    ],
    summary: "A community-maintained list (LiteLLM) reports that Mistral stops serving these models on 31 Dec 2026. This date is not from an official Mistral page, so check it with Mistral before you rely on it.",
  },
  {
    id: "dashscope-2027-01-19-qwen3.5-plus",
    kind: "model-retirement",
    provider: "dashscope",
    title: "Reported: Alibaba Cloud (DashScope) retires qwen3.5-plus and 2 more",
    date: "2027-01-19",
    models: ["qwen3.5-plus", "qwen3.5-plus-2026-02-15", "qwen3.5-plus-2026-04-20"],
    confidence: "tracker",
    sources: [
      { url: "https://github.com/BerriAI/litellm/blob/main/model_prices_and_context_window.json", title: "LiteLLM model list (community-maintained)", checkedOn: "2026-12-21" },
    ],
    summary: "A community-maintained list (LiteLLM) reports that Alibaba Cloud (DashScope) stops serving these models on 19 Jan 2027. This date is not from an official Alibaba Cloud (DashScope) page, so check it with Alibaba Cloud (DashScope) before you rely on it.",
  },
  {
    id: "azure-openai-2027-02-09-mai-code-1.1-flash",
    kind: "model-retirement",
    provider: "azure-openai",
    title: "Reported: Azure retires MAI-Code-1.1-Flash",
    date: "2027-02-09",
    models: ["MAI-Code-1.1-Flash"],
    confidence: "tracker",
    sources: [
      { url: "https://github.com/BerriAI/litellm/blob/main/model_prices_and_context_window.json", title: "LiteLLM model list (community-maintained)", checkedOn: "2026-12-21" },
    ],
    summary: "A community-maintained list (LiteLLM) reports that Azure stops serving this model on 9 Feb 2027. This date is not from an official Azure page, so check it with Azure before you rely on it.",
  },
  {
    id: "cohere-2027-02-15-parse-v5.0",
    kind: "model-retirement",
    provider: "cohere",
    title: "Reported: Cohere retires parse-v5.0",
    date: "2027-02-15",
    models: ["parse-v5.0"],
    confidence: "tracker",
    sources: [
      { url: "https://github.com/BerriAI/litellm/blob/main/model_prices_and_context_window.json", title: "LiteLLM model list (community-maintained)", checkedOn: "2026-12-21" },
    ],
    summary: "A community-maintained list (LiteLLM) reports that Cohere stops serving this model on 15 Feb 2027. This date is not from an official Cohere page, so check it with Cohere before you rely on it.",
  },
  {
    id: "azure-openai-2027-02-19-gpt-live-1.1",
    kind: "model-retirement",
    provider: "azure-openai",
    title: "Reported: Azure retires gpt-live-1.1",
    date: "2027-02-19",
    models: ["gpt-live-1.1"],
    confidence: "tracker",
    sources: [
      { url: "https://github.com/BerriAI/litellm/blob/main/model_prices_and_context_window.json", title: "LiteLLM model list (community-maintained)", checkedOn: "2026-12-21" },
    ],
    summary: "A community-maintained list (LiteLLM) reports that Azure stops serving this model on 19 Feb 2027. This date is not from an official Azure page, so check it with Azure before you rely on it.",
  },
  {
    id: "google-vertex-2027-02-28-claude-haiku-4-5",
    kind: "model-retirement",
    provider: "google-vertex",
    title: "Reported: Vertex AI retires claude-haiku-4-5 and claude-haiku-4-5@20251001",
    date: "2027-02-28",
    models: ["claude-haiku-4-5", "claude-haiku-4-5@20251001"],
    confidence: "tracker",
    sources: [
      { url: "https://github.com/BerriAI/litellm/blob/main/model_prices_and_context_window.json", title: "LiteLLM model list (community-maintained)", checkedOn: "2026-12-21" },
    ],
    summary: "A community-maintained list (LiteLLM) reports that Vertex AI stops serving these models on 28 Feb 2027. This date is not from an official Vertex AI page, so check it with Vertex AI before you rely on it.",
  },
  {
    id: "dashscope-2027-03-01-happyhorse-1.0-i2v",
    kind: "model-retirement",
    provider: "dashscope",
    title: "Reported: Alibaba Cloud (DashScope) retires happyhorse-1.0-i2v and 19 more",
    date: "2027-03-01",
    models: ["happyhorse-1.0-i2v", "happyhorse-1.0-r2v", "happyhorse-1.0-t2v", "qwen-flash", "qwen-flash-2025-07-28", "qwen-max", "qwen-plus", "qwen-plus-2025-01-25", "qwen-plus-2025-04-28", "qwen-plus-2025-07-14", "qwen-plus-2025-12-01", "qwen-plus-latest", "qwen3-coder-flash", "qwen3-coder-flash-2025-07-28", "qwen3-tts-flash", "qwen3-vl-plus", "qwen3.5-flash", "qwen3.5-flash-2026-02-23", "wan2.7-r2v", "wan2.7-t2v"],
    confidence: "tracker",
    sources: [
      { url: "https://github.com/BerriAI/litellm/blob/main/model_prices_and_context_window.json", title: "LiteLLM model list (community-maintained)", checkedOn: "2026-12-21" },
    ],
    summary: "A community-maintained list (LiteLLM) reports that Alibaba Cloud (DashScope) stops serving these models on 1 Mar 2027. This date is not from an official Alibaba Cloud (DashScope) page, so check it with Alibaba Cloud (DashScope) before you rely on it.",
  },
  {
    id: "google-vertex-2027-03-15-virtual-try-on-001",
    kind: "model-retirement",
    provider: "google-vertex",
    title: "Reported: Vertex AI retires virtual-try-on-001",
    date: "2027-03-15",
    models: ["virtual-try-on-001"],
    confidence: "tracker",
    sources: [
      { url: "https://github.com/BerriAI/litellm/blob/main/model_prices_and_context_window.json", title: "LiteLLM model list (community-maintained)", checkedOn: "2026-12-21" },
    ],
    summary: "A community-maintained list (LiteLLM) reports that Vertex AI stops serving this model on 15 Mar 2027. This date is not from an official Vertex AI page, so check it with Vertex AI before you rely on it.",
  },
  {
    id: "aws-bedrock-2027-04-25-mistral.ministral-3-14b-instruct",
    kind: "model-retirement",
    provider: "aws-bedrock",
    title: "Reported: Amazon Bedrock retires mistral.ministral-3-14b-instruct and 4 more",
    date: "2027-04-25",
    models: ["mistral.ministral-3-14b-instruct", "mistral.ministral-3-3b-instruct", "mistral.ministral-3-8b-instruct", "moonshotai.kimi-k2.5", "zai.glm-5"],
    confidence: "tracker",
    sources: [
      { url: "https://github.com/BerriAI/litellm/blob/main/model_prices_and_context_window.json", title: "LiteLLM model list (community-maintained)", checkedOn: "2026-12-21" },
    ],
    summary: "A community-maintained list (LiteLLM) reports that Amazon Bedrock stops serving these models on 25 Apr 2027. This date is not from an official Amazon Bedrock page, so check it with Amazon Bedrock before you rely on it.",
  },
  {
    id: "mistral-2027-04-30-mistral-vibe-cli-latest",
    kind: "model-retirement",
    provider: "mistral",
    title: "Reported: Mistral retires mistral-vibe-cli-latest and mistral-vibe-cli-with-tools",
    date: "2027-04-30",
    models: ["mistral-vibe-cli-latest", "mistral-vibe-cli-with-tools"],
    confidence: "tracker",
    sources: [
      { url: "https://github.com/BerriAI/litellm/blob/main/model_prices_and_context_window.json", title: "LiteLLM model list (community-maintained)", checkedOn: "2026-12-21" },
    ],
    summary: "A community-maintained list (LiteLLM) reports that Mistral stops serving these models on 30 Apr 2027. This date is not from an official Mistral page, so check it with Mistral before you rely on it.",
  },
  {
    id: "azure-openai-2027-07-01-fw-deepseek-v3.2",
    kind: "model-retirement",
    provider: "azure-openai",
    title: "Reported: Azure retires FW-DeepSeek-V3.2 and 5 more",
    date: "2027-07-01",
    models: ["FW-DeepSeek-V3.2", "FW-GLM-5", "FW-GLM-5.1", "FW-GPT-OSS-120B", "FW-Kimi-K2.5", "FW-MiniMax-M2.5"],
    confidence: "tracker",
    sources: [
      { url: "https://github.com/BerriAI/litellm/blob/main/model_prices_and_context_window.json", title: "LiteLLM model list (community-maintained)", checkedOn: "2026-12-21" },
    ],
    summary: "A community-maintained list (LiteLLM) reports that Azure stops serving these models on 1 Jul 2027. This date is not from an official Azure page, so check it with Azure before you rely on it.",
  },
  {
    id: "azure-openai-2027-07-31-gpt-realtime-2.1",
    kind: "model-retirement",
    provider: "azure-openai",
    title: "Reported: Azure retires gpt-realtime-2.1 and 3 more",
    date: "2027-07-31",
    models: ["gpt-realtime-2.1", "gpt-realtime-2.1-2026-07-07", "gpt-realtime-2.1-mini", "gpt-realtime-2.1-mini-2026-07-07"],
    confidence: "tracker",
    sources: [
      { url: "https://github.com/BerriAI/litellm/blob/main/model_prices_and_context_window.json", title: "LiteLLM model list (community-maintained)", checkedOn: "2026-12-21" },
    ],
    summary: "A community-maintained list (LiteLLM) reports that Azure stops serving these models on 31 Jul 2027. This date is not from an official Azure page, so check it with Azure before you rely on it.",
  },
  {
    id: "azure-openai-2027-08-24-gpt-realtime-1.5",
    kind: "model-retirement",
    provider: "azure-openai",
    title: "Reported: Azure retires gpt-realtime-1.5 and gpt-realtime-1.5-2026-02-23",
    date: "2027-08-24",
    models: ["gpt-realtime-1.5", "gpt-realtime-1.5-2026-02-23"],
    confidence: "tracker",
    sources: [
      { url: "https://github.com/BerriAI/litellm/blob/main/model_prices_and_context_window.json", title: "LiteLLM model list (community-maintained)", checkedOn: "2026-12-21" },
    ],
    summary: "A community-maintained list (LiteLLM) reports that Azure stops serving these models on 24 Aug 2027. This date is not from an official Azure page, so check it with Azure before you rely on it.",
  },
  {
    id: "azure-openai-2027-09-10-gpt-live-1",
    kind: "model-retirement",
    provider: "azure-openai",
    title: "Reported: Azure retires gpt-live-1",
    date: "2027-09-10",
    models: ["gpt-live-1"],
    confidence: "tracker",
    sources: [
      { url: "https://github.com/BerriAI/litellm/blob/main/model_prices_and_context_window.json", title: "LiteLLM model list (community-maintained)", checkedOn: "2026-12-21" },
    ],
    summary: "A community-maintained list (LiteLLM) reports that Azure stops serving this model on 10 Sep 2027. This date is not from an official Azure page, so check it with Azure before you rely on it.",
  },
  {
    id: "azure-openai-2027-09-18-claude-opus-5-5",
    kind: "model-retirement",
    provider: "azure-openai",
    title: "Reported: Azure retires claude-opus-5-5",
    date: "2027-09-18",
    models: ["claude-opus-5-5"],
    confidence: "tracker",
    sources: [
      { url: "https://github.com/BerriAI/litellm/blob/main/model_prices_and_context_window.json", title: "LiteLLM model list (community-maintained)", checkedOn: "2026-12-21" },
    ],
    summary: "A community-maintained list (LiteLLM) reports that Azure stops serving this model on 18 Sep 2027. This date is not from an official Azure page, so check it with Azure before you rely on it.",
  },
  {
    id: "azure-openai-2027-09-29-claude-haiku-5-5",
    kind: "model-retirement",
    provider: "azure-openai",
    title: "Reported: Azure retires claude-haiku-5-5 and claude-sonnet-5-5",
    date: "2027-09-29",
    models: ["claude-haiku-5-5", "claude-sonnet-5-5"],
    confidence: "tracker",
    sources: [
      { url: "https://github.com/BerriAI/litellm/blob/main/model_prices_and_context_window.json", title: "LiteLLM model list (community-maintained)", checkedOn: "2026-12-21" },
    ],
    summary: "A community-maintained list (LiteLLM) reports that Azure stops serving these models on 29 Sep 2027. This date is not from an official Azure page, so check it with Azure before you rely on it.",
  },
  {
    id: "google-vertex-2027-11-09-claude-mythos-5-2",
    kind: "model-retirement",
    provider: "google-vertex",
    title: "Reported: Vertex AI retires claude-mythos-5-2 and claude-mythos-5-2@default",
    date: "2027-11-09",
    models: ["claude-mythos-5-2", "claude-mythos-5-2@default"],
    confidence: "tracker",
    sources: [
      { url: "https://github.com/BerriAI/litellm/blob/main/model_prices_and_context_window.json", title: "LiteLLM model list (community-maintained)", checkedOn: "2026-12-21" },
    ],
    summary: "A community-maintained list (LiteLLM) reports that Vertex AI stops serving these models on 9 Nov 2027. This date is not from an official Vertex AI page, so check it with Vertex AI before you rely on it.",
  },
  {
    id: "azure-openai-2027-11-17-gpt-6.2-astra",
    kind: "model-retirement",
    provider: "azure-openai",
    title: "Reported: Azure retires gpt-6.2-astra and gpt-6.2-sol",
    date: "2027-11-17",
    models: ["gpt-6.2-astra", "gpt-6.2-sol"],
    confidence: "tracker",
    sources: [
      { url: "https://github.com/BerriAI/litellm/blob/main/model_prices_and_context_window.json", title: "LiteLLM model list (community-maintained)", checkedOn: "2026-12-21" },
    ],
    summary: "A community-maintained list (LiteLLM) reports that Azure stops serving these models on 17 Nov 2027. This date is not from an official Azure page, so check it with Azure before you rely on it.",
  },
  {
    id: "azure-openai-2027-12-11-gpt-6.3-astra",
    kind: "model-retirement",
    provider: "azure-openai",
    title: "Reported: Azure retires gpt-6.3-astra",
    date: "2027-12-11",
    models: ["gpt-6.3-astra"],
    confidence: "tracker",
    sources: [
      { url: "https://github.com/BerriAI/litellm/blob/main/model_prices_and_context_window.json", title: "LiteLLM model list (community-maintained)", checkedOn: "2026-12-21" },
    ],
    summary: "A community-maintained list (LiteLLM) reports that Azure stops serving this model on 11 Dec 2027. This date is not from an official Azure page, so check it with Azure before you rely on it.",
  },
];
