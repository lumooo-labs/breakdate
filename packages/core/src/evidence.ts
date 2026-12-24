// Proof that a model name is really used: the file calls a provider, the call around the name is a model call, or the
// setting that holds the name is read in a file that calls a provider. A name with none of these may be a list, sample
// data or dead code, so it is a line to check, not a break.

/** Python modules that call models: provider SDKs and the frameworks on top of them. */
const PY_MODULES =
  "openai|anthropic|litellm|langchain\\w*|langgraph|google\\.(?:genai|generativeai|adk)|vertexai|cohere|mistralai|groq|together|fireworks|replicate|ollama|instructor|pydantic_ai|crewai|autogen\\w*|ag2|llama_index|dspy|agents|agno|phi|smolagents|haystack|semantic_kernel|agent_framework|strands|embedchain|mem0|camel|browser_use|mirascope|marvin|magentic|outlines|guidance|aisuite|portkey_ai|langfuse\\.openai|azure\\.ai|azure\\.identity|ragas|deepeval|promptfoo|livekit\\.plugins|pipecat|claude_agent_sdk|fal_client|elevenlabs";
/** npm packages that call models. */
const JS_MODULES =
  "openai(?:/[^\"']*)?|@anthropic-ai/[^\"']+|@google/(?:genai|generative-ai|adk)|@google-cloud/(?:vertexai|aiplatform)|ai(?:/[^\"']*)?|@ai-sdk/[^\"']+|@langchain/[^\"']+|langchain(?:/[^\"']*)?|@mastra/[^\"']+|litellm|groq-sdk|together-ai|replicate|ollama|cohere-ai|@mistralai/[^\"']+|@aws-sdk/client-bedrock[^\"']*|@azure/openai|@azure-rest/ai-inference|@azure/ai-[^\"']+|@openrouter/[^\"']+|@openai/[^\"']+|llamaindex|@llamaindex/[^\"']+|promptfoo|@livekit/agents[^\"']*|@copilotkit/[^\"']+|mirascope|@fal-ai/[^\"']+|token\\.js|modelfusion|genkit|@genkit-ai/[^\"']+|npm:openai[^\"']*|https://esm\\.sh/openai[^\"']*";

const PY_IMPORT = new RegExp(`^[ \\t]*(?:from|import)[ \\t]+(?:${PY_MODULES})(?![\\w])`, "m");
const JS_IMPORT = new RegExp(`(?:\\bfrom\\s*|\\brequire\\s*\\(\\s*|\\bimport\\s*\\(\\s*|\\bimport\\s+)["'](?:${JS_MODULES})["']`);

/** A provider's API host, or the path of a request to one. */
const HOST =
  /api\.openai\.com|api\.anthropic\.com|generativelanguage\.googleapis\.com|aiplatform\.googleapis\.com|openai\.azure\.com|services\.ai\.azure\.com|api\.mistral\.ai|api\.groq\.com|api\.x\.ai|api\.deepseek\.com|openrouter\.ai\/api|gateway\.ai\.cloudflare\.com|\/chat\/completions\b|\/v1\/(?:messages|responses|completions|embeddings|images|audio|realtime)\b|bedrock-runtime|InvokeModel|\binvoke_model\b/;

/** A request made with an SDK object, or a framework's call function. */
const CALL =
  /(?:chat|completions|responses|embeddings|messages|images|transcriptions|translations|speech|realtime|models)(?:\s*\(\s*\))?\s*\.\s*(?:create|acreate|new|parse|stream|generate|generateContent|generateContentStream|generate_content|generate_content_stream|embedContent|embed_content|connect|edit)\s*\(|(?<![\w$])(?:a?completion|a?embedding|generateText|streamText|generateObject|streamObject|embedMany|init_chat_model|ChatOpenAI|ChatAnthropic|OpenAIEmbeddings|AzureChatOpenAI)\s*\(|\bopenai\s*\.\s*(?:ChatCompletion|Completion|Embedding|Image|Audio)\b/;

/** Go, Java, Kotlin, C#, Ruby, PHP, Rust, Swift and other languages: an SDK, a client class or a host by name. */
const OTHER_LANG =
  /\bopen_?ai\b|\banthropic\b|\bgenai\b|\bgenerative-?ai\b|\bbedrock(?:runtime)?\b|\blang(?:chain|chain4j)\b|\bsemantic_?kernel\b|\bspring\.ai\b|\b(?:Azure)?OpenAI\w*(?:Client|Service|Api|API)\b|\bClaude\w*Client\b|\bGemini\w*Client\b|\bCreate(?:ChatCompletion|Response|Embedding)Request/i;

/** True when code text (comments blanked out) calls a model provider, or imports an SDK that does. */
export function usesProvider(text: string, lang: "python" | "js" | "other"): boolean {
  if (HOST.test(text) || CALL.test(text)) return true;
  if (lang === "python") return PY_IMPORT.test(text);
  if (lang === "js") return JS_IMPORT.test(text);
  return OTHER_LANG.test(text);
}

/** The last word of a callee that names a model, an agent, an LLM or a request to one: llm.Model, marvin.Agent, get_model. */
const MODEL_CALLEE =
  /(?:LLM|Model|Agent|OpenAI|Embeddings?|Embedder|Completions?|Anthropic|Gemini|Bedrock|LiteLlm)$|^(?:Chat|OpenAI|Azure|Anthropic|Gemini|Google)[A-Z]\w*$|^(?:get|create|use|init|load|make|build|new|override)?_?(?:chat_?|default_?|language_?)?(?:llm|model|agent|chat_?model|completion|embedder|embeddings?)$|^(?:llm|chat|complete|completion|generate|ask|prompt|embed|call|query)_?(?:llm|gpt|openai|claude|gemini|text|image|response|completion|model)$/i;
/** Classes that hold settings and call nothing by themselves: LLMConfig(model=...), ModelInfo(...), BaseModel. */
const RECORD_CALLEE = /(?:Config|Settings|Info|Spec|Card|Entry|Record|Option|Field|Schema|Pricing|Price|Cost|Usage|Metadata|Params|BaseModel|DataModel|LanguageModel)$/;

export function modelCallee(callee: string): boolean {
  const last = callee.slice(callee.lastIndexOf(".") + 1);
  return last !== "" && !RECORD_CALLEE.test(last) && MODEL_CALLEE.test(last);
}

/**
 * A setting's name that is its own: two words or more and 8 characters or more (DEFAULT_MODEL, openaiModel,
 * embedding_model). A plain "model" is used everywhere, so finding it in another file proves nothing.
 */
export function distinctName(name: string): boolean {
  return name.length >= 8 && /[A-Za-z0-9]_[A-Za-z0-9]|[a-z][A-Z]/.test(name) && !/^(?:model_?name|model_?id|modelName|modelId|api_?model|llm_?model|llmModel|base_?model|baseModel)$/.test(name);
}

/** The default of an environment variable that names a model: os.getenv("EVAL_MODEL", "..."), process.env.LLM_MODEL ?? "...". */
const ENV_DEFAULT =
  /(?:getenv|environ\s*\.\s*get|\w*env\w*(?:\s*\.\s*\w+)?|_?(?:str|get_?str|config|cfg|settings?)(?:\s*\.\s*get)?)\s*\(\s*["']([A-Z][A-Z0-9_]*)["']\s*,\s*(?:default\s*=\s*)?$|\benv\s*(?:\.\s*|\[\s*["'])([A-Z][A-Z0-9_]*)(?:["']\s*\])?\s*(?:\?\?|\|\||\?[^:\n]*:)\s*$/;

/** The code right before a value reads a model setting from the environment, with the value as its default. */
export function envDefault(before: string): boolean {
  const m = ENV_DEFAULT.exec(before);
  const name = m?.[1] ?? m?.[2];
  return !!name && /MODEL|DEPLOYMENT|ENGINE|LLM/.test(name);
}

/** The code right before a value sets a model variable for the program: os.environ["AZURE_OPENAI_DEPLOYMENT"] = "...". */
export function envSet(before: string): boolean {
  return /(?:\benviron\s*(?:\[|\.\s*setdefault\s*\()\s*["']\w*(?:MODEL|DEPLOYMENT|ENGINE|LLM)\w*["']\s*(?:\]\s*=|,)|\bprocess\s*\.\s*env\s*\.\s*\w*(?:MODEL|DEPLOYMENT|ENGINE|LLM)\w*\s*(?:\?\?|\|\|)?=)\s*$/.test(before);
}

/** Keys only a request to a model has. `inside` is the text between the brackets around the model name. */
const REQUEST_KEYS = /(?:^|[,{(\s])["']?(?:messages|contents|max_tokens|maxTokens|max_completion_tokens|maxOutputTokens|max_output_tokens|temperature|top_p|response_format)["']?\s*(?:[=:]|,|$)/;
export function requestShape(inside: string): boolean {
  return REQUEST_KEYS.test(inside);
}

/** A model name inside a longer string that is a command line (--model gpt-4o) or a request body ("messages": ...). */
export function usedInString(before: string, whole: string): boolean {
  return /(?:^|\s)--?m(?:odel)?(?:[-_]?name)?(?:\s+|=)["']?$/.test(before) || (/["']model["']\s*:\s*["']$/.test(before) && /["'](?:messages|input|contents|prompt)["']\s*:/.test(whole));
}

/** A name that says the value is the model used when nothing else is set: DEFAULT_MODEL, openAiDefaultModelId, DEFAULT_MODELS. */
export function defaultModelName(name: string): boolean {
  return /default/i.test(name) && /model/i.test(name);
}

/** JSON files that hold settings an app or a tool reads: config.json, settings.json, .continuerc.json, agent.json. */
const JSON_SETTINGS = /(?:^|[._-])(?:config\w*|settings?|appsettings|options|defaults?|preferences|prefs|env|local|agents?|assistant|bot|llm|ai|promptfoo\w*|litellm\w*|\w*rc)(?:[._-][\w-]+)*\.(?:json|jsonc|json5)$/i;
/** More model names than this in one JSON file is a list of models or saved output, whatever the file is called. */
const JSON_SETTINGS_MAX = 6;

export function jsonSettingsFile(base: string, models: number): boolean {
  return models <= JSON_SETTINGS_MAX && JSON_SETTINGS.test(base);
}

// ---------------------------------------------------------------- pinned Azure versions

/** Files that deploy Azure models, where a deployment names its version. */
export const AZURE_DEPLOY_FILE = /\.(?:bicep|bicepparam|tf|tfvars|json|ya?ml|sh|ps1|azcli)$/i;

/**
 * The versions a deployment file pins for a model: { name: 'gpt-4o' version: '2024-11-20' } in Bicep or Terraform,
 * --model-name gpt-4o --model-version "2024-11-20" in a script. The version follows the name within the same block.
 */
export function pinnedVersions(text: string, model: string): string[] {
  if (!/version/i.test(text)) return [];
  const esc = model.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const re = new RegExp(`["'\\s=]${esc}(?![\\w.-])([^}]{0,300})`, "g");
  const out = new Set<string>();
  let m: RegExpExecArray | null;
  while ((m = re.exec(text))) {
    const v = /(?<!api[-_ ]?|api)version\w*["']?\s*(?:string)?\s*[:=]?\s*["']?(\d{4}-\d{2}-\d{2})\b/i.exec(m[1]!);
    if (v) out.add(v[1]!);
  }
  return [...out].sort();
}
