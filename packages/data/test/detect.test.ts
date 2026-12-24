import { describe, expect, it } from "vitest";
import { events } from "../src/index.js";
import type { BreakEvent, DetectRule } from "../src/types.js";

/** Speed limits are for a developer machine running nothing else. CI machines are slower and shared, so they get 4 times as long. */
const SLOW = (globalThis as { process?: { env: Record<string, string | undefined> } }).process?.env.CI ? 4 : 1;

// Mirrors how packages/core applies a detect rule: `files` is an ignore-style glob (no "/" matches any path segment,
// with "/" it is anchored at the root, "*" stays inside a segment, "**" crosses segments); `pattern` is compiled
// with flags "gm"; a rule with only `files` matches when the file exists. Core also drops matches inside comments
// in files it can lex; the end-to-end check for that runs against core itself.
function globToRegex(glob: string): RegExp {
  let out = "";
  for (let i = 0; i < glob.length; i++) {
    const c = glob[i]!;
    if (c === "*") {
      if (glob[i + 1] === "*") {
        out += ".*";
        i++;
        if (glob[i + 1] === "/") i++;
      } else out += "[^/]*";
    } else if (c === "?") out += "[^/]";
    else out += c.replace(/[.+^${}()|[\]\\]/g, "\\$&");
  }
  return new RegExp(`^${out}(?:/.*)?$`);
}

function fileMatches(path: string, pattern: string): boolean {
  const hasGlob = /[*?]/.test(pattern);
  if (!pattern.includes("/")) {
    const segs = path.split("/");
    if (!hasGlob) return segs.includes(pattern);
    const g = globToRegex(pattern);
    return segs.some((s) => g.test(s));
  }
  if (!hasGlob) return path === pattern || path.startsWith(pattern + "/");
  return globToRegex(pattern).test(path);
}

function ruleHits(r: DetectRule, path: string, content: string): string[] {
  if (r.files !== undefined && !fileMatches(path, r.files)) return [];
  if (r.contains !== undefined && !new RegExp(r.contains, "m").test(content)) return [];
  if (r.pattern === undefined) return [`<file ${path}>`];
  const rx = new RegExp(r.pattern, "gm");
  const out: string[] = [];
  let m: RegExpExecArray | null;
  while ((m = rx.exec(content))) {
    if (m[0].length === 0) {
      rx.lastIndex++;
      continue;
    }
    out.push(m[0]);
  }
  return out;
}

function byId(id: string): BreakEvent {
  const e = events.find((x) => x.id === id);
  if (!e) throw new Error(`no event ${id}`);
  return e;
}

/** Every match of every detect rule on the event, for one file. */
function hits(id: string, path: string, content: string): string[] {
  return (byId(id).detect ?? []).flatMap((r) => ruleHits(r, path, content));
}

type Sample = [path: string, content: string];
interface Case {
  yes: Sample[];
  no: Sample[];
}

const MCP_JSON = (headers: string) =>
  `{\n  "mcpServers": {\n    "stripe": {\n      "type": "http",\n      "url": "https://mcp.stripe.com"${headers}\n    }\n  }\n}\n`;

const CASES: Record<string, Case> = {
  "google-2027-01-01-custom-search-json-api": {
    yes: [
      ["search.py", 'service = build("customsearch", "v1", developerKey=KEY)\n'],
      ["search.ts", "const cs = google.customsearch('v1');\n"],
      ["main.go", 'import customsearch "google.golang.org/api/customsearch/v1"\n'],
      ["Search.java", "import com.google.api.services.customsearch.v1.CustomSearchAPI;\n"],
    ],
    no: [
      ["drive.py", 'service = build("drive", "v3")\n'],
      ["search.ts", "const res = await customSearch(query);\n"],
    ],
  },
  "google-2027-01-01-gemini-paid-price-double": {
    yes: [
      ["app.py", 'r = client.models.generate_content(model="gemini-3.8-flash", contents=q)\n'],
      ["app.ts", 'const model = "models/gemini-3.6-flash";\n'],
      ["tts.py", 'MODEL = "gemini-3.8-flash-lite-tts"\n'],
      ["tts.ts", 'const voice = { model: "gemini-3.8-flash-tts" };\n'],
      ["robot.py", 'model = "gemini-robotics-er-2-streaming-preview"\n'],
      ["robot2.py", 'model = "gemini-robotics-er-2-preview"\n'],
      [".env", "GEMINI_MODEL=gemini-3.8-flash\n"],
      ["llm.py", 'completion(model="gemini/gemini-3.8-flash", messages=m)\n'],
    ],
    no: [
      ["app.py", 'model = "gemini-3.8-flash-lite"\n'],
      ["app.py", 'model = "gemini-3.7-flash"\n'],
      ["app.py", 'model = "gemini-3.8-live"\n'],
      ["vertex.py", 'client = genai.Client(vertexai=True, project=P)\nr = client.models.generate_content(model="gemini-3.8-flash")\n'],
      ["vertex.ts", 'import { VertexAI } from "@google-cloud/vertexai";\nconst m = "gemini-3.6-flash";\n'],
      ["router.ts", 'const model = "google/gemini-3.8-flash";\n'],
      ["llm.py", 'completion(model="vertex_ai/gemini-3.8-flash")\n'],
      ["paths.py", 'p = "prompts/gemini-3.8-flash.txt"\n'],
    ],
  },
  "google-2027-01-12-gemini-4-cache-writes": {
    yes: [
      ["app.py", 'interaction = client.interactions.create(model="gemini-4-neon", input=q)\n'],
      ["app.ts", 'const m = "gemini-4-carbon";\n'],
      ["live.py", 'MODEL = "models/gemini-4-live"\n'],
      [".env", "GEMINI_MODEL=gemini-4-hydrogen\n"],
      // Gemini 4 models whose IDs do not start with "gemini-4": Google's model list and caching table name them.
      ["helium.py", 'r = client.interactions.create(model="gemini-helium", input=q)\n'],
      ["live.ts", 'const MODEL = "gemini-live-1";\n'],
      ["duplex.py", 'MODEL = "models/gemini-live-duplex-1"\n'],
    ],
    no: [
      ["app.py", 'model = "gemini-3.8-flash"\n'],
      ["app.py", 'model = "gemini-40-pro"\n'],
      ["app.py", 'model = "gemini-helium-2"\n'],
      ["app.py", 'model = "gemini-live-1.5"\n'],
      ["vertex.py", 'client = genai.Client(vertexai=True)\nclient.models.generate_content(model="gemini-helium")\n'],
      ["links.ts", 'const url = "https://aistudio.google.com/docs/caching#gemini-4-caching-pricing-changes";\n'],
      ["vertex.py", 'client = genai.Client(vertexai=True)\nclient.models.generate_content(model="gemini-4-neon")\n'],
      ["flags.py", "GEMINI_4_ENABLED = True\n"],
    ],
  },
  "stripe-2027-01-11-mcp-secret-keys": {
    yes: [
      [".mcp.json", MCP_JSON(',\n      "headers": { "Authorization": "Bearer ${STRIPE_SECRET_KEY}" }')],
      [".cursor/mcp.json", MCP_JSON(',\n      "headers": { "Authorization": "Bearer ${env:STRIPE_SECRET_KEY}" }')],
      [".vscode/mcp.json", MCP_JSON(',\n      "headers": { "Authorization": "Bearer sk_test_EXAMPLE" }')],
    ],
    no: [
      [".mcp.json", MCP_JSON("")],
      [".mcp.json", MCP_JSON(',\n      "headers": { "Authorization": "Bearer ${STRIPE_AGENT_API_KEY}" }')],
      ["pay.ts", 'await fetch("https://api.stripe.com/v1/charges", { headers: { Authorization: `Bearer ${STRIPE_SECRET_KEY}` } });\n'],
    ],
  },
  "openai-2027-01-11-eu-data-residency-fast-priority": {
    yes: [
      [
        "app.py",
        'client = OpenAI(base_url="https://eu.api.openai.com/v1")\nr = client.responses.create(model="gpt-5.4", input=q, service_tier="priority")\n',
      ],
      [
        "app.ts",
        'const client = new OpenAI({ baseURL: "https://eu.api.openai.com/v1" });\nawait client.responses.create({ model: "gpt-5.4-mini", input, service_tier: "fast" });\n',
      ],
      ["body.json", '{ "model": "gpt-5.2", "service_tier": "priority", "_base": "https://eu.api.openai.com/v1" }\n'],
    ],
    no: [
      ["app.py", 'client = OpenAI()\nr = client.responses.create(model="gpt-5.4", input=q, service_tier="priority")\n'],
      ["app.py", 'client = OpenAI(base_url="https://eu.api.openai.com/v1")\nr = client.responses.create(model="gpt-6.2-astra", input=q, service_tier="priority")\n'],
      ["app.py", 'client = OpenAI(base_url="https://eu.api.openai.com/v1")\nr = client.responses.create(model="gpt-5.4", input=q, service_tier="default")\n'],
    ],
  },
  "openai-2026-08-26-assistants-api": {
    yes: [
      ["app/api/assistants/route.ts", 'import { openai } from "@/app/openai";\nconst assistant = await openai.beta.assistants.create({ name: "x" });\n'],
      ["route.ts", "const stream = openai.beta.threads.runs.stream(threadId, { assistant_id: assistantId });\n"],
      ["chain.ts", "await openai.beta\n  .threads.messages.create(threadId, { role: 'user', content });\n"],
      ["app.py", "from openai import OpenAI\nclient = OpenAI()\nrun = client.beta.threads.runs.create_and_poll(thread_id=t, assistant_id=a)\n"],
      ["async.py", "await asyncio.to_thread(self.client.beta.threads.messages.list, thread_id)\n"],
      ["app.rb", 'thread = openai.beta.threads.create\n'],
      ["main.go", "thread, err := client.Beta.Threads.New(ctx, openai.BetaThreadNewParams{})\n"],
      ["App.java", "Assistant a = client.beta().assistants().create(params);\n"],
      ["ask.py", 'headers = {"Authorization": f"Bearer {key}", "OpenAI-Beta": "assistants=v2"}\n'],
      ["ask.sh", 'curl "$BASE/v1/threads" -H "OpenAI-Beta: assistants=v2"\n'],
      ["ask.ts", "await fetch(`https://api.openai.com/v1/threads/${id}/runs`, opts);\n"],
      ["ask2.ts", 'await fetch("https://api.openai.com/v1/assistants", opts);\n'],
      ["eu.py", 'requests.post("https://eu.api.openai.com/v1/threads/runs", json=body)\n'],
      // The header next to a vector store call and a thread call: the thread call breaks.
      ["both.ts", 'const h = { "OpenAI-Beta": "assistants=v2" };\nawait fetch(`${base}/vector_stores`, { headers: h });\nawait fetch(`${base}/threads`, { headers: h });\n'],
      // A file with an Azure client and a plain OpenAI client is not an Azure file: its OpenAI branch breaks.
      [
        "both.py",
        "def client(model):\n    if 'azure' in model:\n        return openai.AzureOpenAI(azure_endpoint=e)\n    return openai.OpenAI(api_key=k)\n\nclient(m).beta.threads.create()\n",
      ],
      ["router.py", 'router = OpenAI(base_url="https://openrouter.ai/api/v1")\n' + "x = 1\n".repeat(80) + "client = OpenAI()\nclient.beta.threads.create()\n"],
    ],
    no: [
      ["azure.py", 'from openai import AzureOpenAI\nclient = AzureOpenAI(api_version="2024-05-01-preview")\nthread = client.beta.threads.create()\n'],
      ["azure.ts", 'import { AzureOpenAI } from "openai";\nconst t = await client.beta.threads.create();\n'],
      ["azure-v1.py", 'client = OpenAI(base_url="https://my-res.openai.azure.com/openai/v1/")\na = client.beta.assistants.list()\n'],
      ["azure-far.py", "from openai import AzureOpenAI\nclient = AzureOpenAI()\n" + "x = 1\n".repeat(1500) + "client.beta.threads.create()\n"],
      // Vector stores are not shut down, and OpenAI's own reference still sends this header with them.
      ["stores.sh", 'curl https://api.openai.com/v1/vector_stores -H "OpenAI-Beta: assistants=v2"\n'],
      ["stores.py", "store = client.vector_stores.create(name='docs')\nclient.beta.vector_stores.files.list(store.id)\n"],
      ["realtime.ts", 'const headers = { "OpenAI-Beta": "realtime=v1" };\n'],
      // OpenAI's SDK sends the assistants header with beta Realtime sessions too.
      ["sessions.py", 'headers = {"OpenAI-Beta": "assistants=v2"}\nreturn self._post("/realtime/sessions", headers=headers)\n'],
      // No Azure client in this file, but it passes an Azure deployment name.
      ["deploy.py", "from app_config import client, open_ai_deployment_name\nclient.beta.assistants.create(model=open_ai_deployment_name)\n"],
      ["types.py", "from openai.types.beta.threads.runs import ToolCall\nfrom openai.resources.beta.threads import Threads\n"],
      ["types.ts", "type Run = OpenAI.Beta.Threads.Runs.Run;\n"],
      ["kit.py", "client.beta.chatkit.threads.list()\n"],
      ["claude.py", "client.beta.messages.create(model=m)\nclient.beta.agents.create(name=n)\n"],
      ["forum.ts", "db.threads.create({ title });\nconst betaThreads = api.threads;\n"],
      ["links.ts", 'const url = "https://platform.openai.com/docs/api-reference/threads";\n'],
      ["own.ts", 'await fetch("/api/assistants/threads", { method: "POST" });\nawait fetch("https://api.example.com/v1/threads");\n'],
    ],
  },
  "openai-2026-09-24-videos-api": {
    yes: [
      ["video.py", 'from openai import OpenAI\nclient = OpenAI()\nvideo = client.videos.create_and_poll(model=m, prompt=p)\n'],
      ["video.ts", "const video = await openai.videos.create({ prompt });\n"],
      ["get.ts", "const file = await this.openai.videos.downloadContent(video.id);\n"],
      ["remix.py", "import openai\nv = openai_client.videos.remix(video_id=i, prompt=p)\n"],
      ["main.go", 'import "github.com/openai/openai-go/v3"\n\nvideo, err := client.Videos.New(ctx, openai.VideoNewParams{})\n'],
      ["raw.py", 'requests.post("https://api.openai.com/v1/videos", files=f, headers=h)\n'],
      ["raw.ts", "await fetch(`https://api.openai.com/v1/videos/${id}/content`, opts);\n"],
    ],
    no: [
      ["azure.py", 'from openai import AzureOpenAI\nclient = AzureOpenAI()\nclient.videos.create(model="my-sora", prompt=p)\n'],
      ["yt.ts", 'import OpenAI from "openai";\nconst r = await youtube.videos.list({ part: ["snippet"], id });\n'],
      ["yt.py", 'import openai\nr = youtube.videos().list(part="snippet", id=i).execute()\n'],
      ["db.ts", 'import OpenAI from "openai";\nawait prisma.videos.create({ data });\nawait db.videos.delete({ where });\n'],
      ["together.py", 'from together import Together\nclient = Together()\njob = client.videos.create(model="openai/sora-2", prompt=p)\n'],
      ["other.py", 'client = OpenAI(base_url="https://api.other-host.ai/v1", api_key=k)\nclient.videos.create(model=m, prompt=p)\n'],
      ["mux.ts", "const v = await client.videos.create({ title });\n"],
      ["mux2.ts", 'import { openai } from "@ai-sdk/openai";\nconst v = await client.videos.create({ title });\n'],
      ["other-key.py", 'client = OpenAI(api_key=os.getenv("OTHER_KEY"), base_url="https://api.other-host.ai/v1")\nclient.videos.create(model=m, prompt=p)\n'],
      ["own.ts", 'await fetch("/v1/videos");\nawait fetch("https://api.example.com/v1/videos");\n'],
    ],
  },
  "openai-2026-11-30-v1-prompts": {
    yes: [
      ["app.py", 'r = client.responses.create(prompt={"id": "pmpt_abc123", "version": "2"})\n'],
      ["app.ts", "const PROMPT = 'pmpt_68ad1f0e5f448190b2a58c2b7b7d0f3e0a1b2c3d4e5f6071';\n"],
      [".env", "OPENAI_PROMPT_ID=pmpt_68ad1f0e5f448190b2a58c2b7b7d0f3e0a1b2c3d4e5f6071\n"],
      ["raw.sh", 'curl "https://api.openai.com/v1/prompts/$ID"\n'],
    ],
    no: [
      ["train.py", "pmpt_len = len(pmpt_ids)\npmpt_token1 = tok[0]\n"],
      ["train2.py", 'x = batch["pmpt_ids"]\ny = batch["pmpt_text"]\n'],
      [".env.example", "OPENAI_PROMPT_ID=pmpt_\n"],
      ["own.ts", 'await fetch("/v1/prompts");\nawait fetch("https://api.example.com/v1/prompts");\n'],
    ],
  },
  "openai-2026-11-30-evals-api": {
    yes: [
      ["evals.py", 'from openai import OpenAI\nclient = OpenAI()\ne = client.evals.create(name="x", data_source_config=c, testing_criteria=t)\n'],
      ["runs.py", "import openai\nrun = openai.evals.runs.retrieve(run_id, eval_id=e)\n"],
      ["runs.ts", "const items = await openai.evals.runs.outputItems.list(runId, { eval_id });\n"],
      ["raw.sh", "curl https://api.openai.com/v1/evals/$EVAL_ID/runs -H \"Authorization: Bearer $OPENAI_API_KEY\"\n"],
    ],
    no: [
      ["foundry.py", "from azure.ai.projects import AIProjectClient\nopenai_client = project_client.get_openai_client()\nopenai_client.evals.create(name=n)\n"],
      ["vertex.py", "import vertexai\n# compare with openai\nclient = vertexai.Client(project=p)\nclient.evals.evaluate(dataset=d)\nclient.evals.run_inference(model=m, src=d)\n"],
      ["own.ts", 'import OpenAI from "openai";\nawait db.evals.create({ data });\nconst n = results.evals.list(1);\n'],
      ["phoenix.py", "import openai\nfrom phoenix.evals import llm_classify\nfrom deepeval import evaluate\n"],
      ["other.py", "e = client.evals.create(name=n)\n"],
      ["volt.ts", 'import { openai } from "@ai-sdk/openai";\nconst run = await this.#client.evals.runs.create(payload);\n'],
    ],
  },
  "openai-2026-12-15-fine-tuning-api": {
    yes: [
      ["tune.py", 'from openai import OpenAI\nclient = OpenAI()\njob = client.fine_tuning.jobs.create(training_file=f, model="gpt-4o-mini-2024-07-18")\n'],
      ["tune.ts", "const job = await openai.fineTuning.jobs.create({ training_file, model });\n"],
      ["events.py", "for e in self.client.fine_tuning.jobs.list_events(job_id):\n    print(e)\n"],
      ["perm.py", "client.fine_tuning.checkpoints.permissions.create(ckpt, project_ids=p)\n"],
      ["tune.sh", "openai api fine_tuning.jobs.create -m gpt-4o-mini-2024-07-18 -F train.jsonl\n"],
      ["main.go", "job, err := client.FineTuning.Jobs.New(ctx, params)\n"],
      ["Tune.java", "FineTuningJob job = client.fineTuning().jobs().create(params);\n"],
      ["raw.py", 'requests.post("https://api.openai.com/v1/fine_tuning/jobs", json=b, headers=h)\n'],
      // A Mistral model name in the same file does not make it a Mistral file.
      ["mixed.py", 'BASES = ["mistralai/Mistral-7B-v0.3"]\njob = client.fine_tuning.jobs.create(training_file=f, model=m)\n'],
    ],
    no: [
      ["azure.py", 'client = AzureOpenAI(azure_endpoint=e, api_version=v)\njob = client.fine_tuning.jobs.create(training_file=f, model="gpt-4.1")\n'],
      ["mistral.py", 'from mistralai import Mistral\nclient = Mistral(api_key=k)\njob = client.fine_tuning.jobs.create(model="open-mistral-7b", training_files=t)\n'],
      ["mistral.ts", 'import { Mistral } from "@mistralai/mistralai";\nconst job = await client.fineTuning.jobs.create({ model });\n'],
      ["other.py", 'client = OpenAI(base_url="https://api.other-host.ai/v1/", api_key=k)\njob = client.fine_tuning.jobs.create(training_file=f, model=m)\n'],
      ["types.py", "from openai.types.fine_tuning.jobs.fine_tuning_job_checkpoint import FineTuningJobCheckpoint\nfrom openai.types.fine_tuning import FineTuningJob\n"],
      ["types.ts", "type Job = OpenAI.FineTuning.Jobs.FineTuningJob;\n"],
      ["infer.py", 'client.chat.completions.create(model="ft:gpt-4o-mini-2024-07-18:acme::abc123", messages=m)\n'],
      ["together.py", "client.fine_tuning.create(training_file=f, model=m)\n"],
    ],
  },
  "leancloud-2027-01-12-shutdown": {
    yes: [
      ["package.json", '{ "dependencies": { "leancloud-storage": "^4.15.2" } }\n'],
      ["web/package.json", '{ "dependencies": { "leancloud-realtime": "^5.0.0" } }\n'],
      ["requirements.txt", "flask==3.0.0\nleancloud==2.9.12\n"],
      ["pyproject.toml", '[project]\ndependencies = ["leancloud>=2.9"]\n'],
      ["go.mod", "module x\n\nrequire github.com/leancloud/go-sdk v0.3.3\n"],
      ["app/build.gradle", "dependencies {\n    implementation 'cn.leancloud:storage-android:8.2.0'\n}\n"],
      ["App.java", "import cn.leancloud.LCObject;\n"],
      ["config.ts", 'AV.init({ appId, appKey, serverURLs: { api: "https://abcd1234.api.lncldglobal.com" } });\n'],
    ],
    no: [
      ["package.json", '{ "name": "my-app", "keywords": ["leancloud-storage"] }\n'],
      ["requirements.txt", "# leancloud==2.9.12\nleancloud-helper==1.0\n"],
      ["app/build.gradle", "dependencies {\n    // implementation 'cn.leancloud:storage-android:8.2.0'\n}\n"],
      ["notes.ts", 'const url = "https://docs.leancloud.app/en/sdk/announcements/sunset-announcement/";\n'],
    ],
  },
  "reddit-2027-01-12-data-api-unregistered": {
    yes: [
      ["requirements.txt", "praw==7.8.1\n"],
      ["pyproject.toml", '[project]\ndependencies = ["asyncpraw>=7.8"]\n'],
      ["package.json", '{ "dependencies": { "snoowrap": "^1.23.0" } }\n'],
      ["bot.py", 'r = requests.get("https://oauth.reddit.com/r/python/hot", headers=h)\n'],
      ["bot2.py", "import praw\n\nreddit = praw.Reddit(client_id=ID)\n"],
    ],
    no: [
      ["links.ts", 'const url = "https://www.reddit.com/r/python";\n'],
      ["requirements.txt", "prawcore==2.4.0\n"],
      ["draw.py", "import prawn\n"],
    ],
  },
  "heroku-2027-01-28-postgres-15-forced-upgrades": {
    yes: [
      ["app.json", '{ "addons": [ { "plan": "heroku-postgresql:essential-0", "options": { "version": "15" } } ] }\n'],
      ["bin/setup.sh", "heroku addons:create heroku-postgresql:standard-0 --version=15\n"],
    ],
    no: [
      ["app.json", '{ "addons": [ { "plan": "heroku-postgresql:essential-0", "options": { "version": "16" } } ] }\n'],
      ["app.json", '{ "addons": [ { "plan": "heroku-redis:mini", "options": { "version": "15" } } ] }\n'],
      ["bin/setup.sh", "heroku addons:create heroku-postgresql:standard-0 --version 16\n"],
    ],
  },
  "heroku-2027-02-28-postgres-15-end-of-life": {
    yes: [["app.json", '{"addons":[{"plan":"heroku-postgresql","options":{"version":"15"}}]}\n']],
    no: [["app.json", '{"addons":[{"plan":"heroku-postgresql","options":{"version":"17"}}]}\n']],
  },
  "google-cloud-2027-01-31-app-engine-first-gen": {
    yes: [
      ["app.yaml", "runtime: python27\napi_version: 1\nthreadsafe: true\n"],
      ["service/app.yaml", "runtime: go111\n"],
      ["src/main/webapp/WEB-INF/appengine-web.xml", "<appengine-web-app>\n  <runtime>java8</runtime>\n</appengine-web-app>\n"],
    ],
    no: [
      ["app.yaml", "runtime: python312\n"],
      ["app.yaml", "# runtime: python27\nruntime: python313\n"],
      ["config.yaml", "runtime: python27\n"],
      ["WEB-INF/appengine-web.xml", "<!-- <runtime>java8</runtime> -->\n<runtime>java21</runtime>\n"],
    ],
  },
  "google-cloud-2027-03-02-app-engine-go124-go125": {
    yes: [["app.yaml", "runtime: go124\n"], ["app.yaml", 'runtime: "go125"\n']],
    no: [["app.yaml", "runtime: go126\n"], ["app.yaml", "runtime: go1245\n"]],
  },
  "google-cloud-2027-03-31-app-engine-ruby33": {
    yes: [["app.yaml", "runtime: ruby33\nentrypoint: bundle exec rackup\n"]],
    no: [["app.yaml", "runtime: ruby34\n"]],
  },
  "google-cloud-2027-04-30-app-engine-nodejs22": {
    yes: [["app.yaml", "runtime: nodejs22\n"]],
    no: [["app.yaml", "runtime: nodejs24\n"], ["serverless.yml", "runtime: nodejs22\n"]],
  },
  "google-cloud-2027-10-24-app-engine-python311": {
    yes: [["app.yaml", "runtime: python311  # pinned\n"]],
    no: [["app.yaml", "runtime: python312\n"]],
  },
  "google-cloud-2027-12-31-app-engine-php83": {
    yes: [["app.yaml", "runtime: php83\n"]],
    no: [["app.yaml", "runtime: php84\n"]],
  },
  "sourcegraph-2027-01-31-cody": {
    yes: [
      [".vscode/extensions.json", '{ "recommendations": ["dbaeumer.vscode-eslint", "sourcegraph.cody-ai"] }\n'],
      [".vscode/settings.json", '{ "cody.autocomplete.enabled": true }\n'],
    ],
    no: [
      [".vscode/extensions.json", '{ "recommendations": [], "unwantedRecommendations": ["sourcegraph.cody-ai"] }\n'],
      [".vscode/settings.json", '{ "python.cody": true, "editor.fontSize": 14 }\n'],
    ],
  },
  "netlify-2027-02-08-visual-editor": {
    yes: [
      ["stackbit.config.ts", "export default defineStackbitConfig({});\n"],
      ["site/stackbit.config.js", "module.exports = {};\n"],
      ["package.json", '{ "devDependencies": { "@stackbit/types": "^2.1.15", "@stackbit/cms-git": "^1.0.38" } }\n'],
    ],
    no: [
      ["stackbit.config.ts.bak", "old\n"],
      ["package.json", '{ "devDependencies": { "stackbit": "^1.0.0" } }\n'],
    ],
  },
  "firebase-2027-03-22-studio": {
    yes: [[".idx/dev.nix", "{ pkgs, ... }: { channel = \"stable-24.05\"; }\n"]],
    no: [["nix/dev.nix", "{ }\n"], ["docs/dev.nix", "{ }\n"]],
  },
  "firebase-2027-03-31-extensions": {
    yes: [["firebase.json", '{ "extensions": { "resize": "firebase/storage-resize-images@^0.1.22" } }\n']],
    no: [
      ["firebase.json", '{ "extensions": {} }\n'],
      ["firebase.json", '{ "hosting": { "public": "dist" } }\n'],
    ],
  },
  "gadget-2027-03-31-shutdown": {
    yes: [
      ["package.json", '{ "dependencies": { "@gadgetinc/react": "^0.25.1", "@gadget-client/my-app": "^1.0.0" } }\n'],
      ["api.ts", 'const endpoint = "https://my-app.gadget.app/api/graphql";\n'],
      ["dev.ts", 'const endpoint = "https://my-app--development.gadget.app/api/graphql";\n'],
    ],
    no: [
      ["links.ts", 'const blog = "https://gadget.dev/blog/gadget-wind-down";\n'],
      ["links.ts", 'const x = "https://docs.gadget.app.example.com/";\n'],
    ],
  },
  "lemon-squeezy-2027-03-31-shutdown": {
    yes: [
      ["package.json", '{ "dependencies": { "@lemonsqueezy/lemonsqueezy.js": "^4.0.0" } }\n'],
      ["composer.json", '{ "require": { "lemonsqueezy/laravel": "^1.9" } }\n'],
      ["pay.ts", 'await fetch("https://api.lemonsqueezy.com/v1/checkouts", opts);\n'],
      ["index.html", '<script src="https://app.lemonsqueezy.com/js/lemon.js" defer></script>\n'],
      ["pricing.tsx", '<a href="https://mystore.lemonsqueezy.com/buy/2f1d7a">Buy</a>\n'],
    ],
    no: [
      ["support.ts", 'const email = "hello@lemonsqueezy.com";\n'],
      ["links.ts", 'const url = "https://docs.lemonsqueezy.com/migration";\n'],
    ],
  },
  "cloudflare-2027-03-31-zone-settings-batch": {
    yes: [
      ["cf.ts", 'await fetch(`https://api.cloudflare.com/client/v4/zones/${zoneId}/settings`, { method: "PATCH", body });\n'],
      ["cf.py", 'r = requests.get(f"https://api.cloudflare.com/client/v4/zones/{zone_id}/settings", headers=h)\n'],
      ["cf.go", 'import cloudflare "github.com/cloudflare/cloudflare-go"\n\nfunc f() { api.UpdateZoneSettings(ctx, zoneID, settings) }\n'],
    ],
    no: [
      ["cf.ts", 'await fetch(`https://api.cloudflare.com/client/v4/zones/${zoneId}/settings/ssl`, { method: "PATCH" });\n'],
      ["dns.ts", "await fetch(`${DNS_API}/zones/${zoneId}/settings`);\n"],
      ["cf.go", 'import cloudflare "github.com/cloudflare/cloudflare-go"\n\nfunc f() { api.ZoneSingleSetting(ctx, zoneID, "ssl") }\n'],
    ],
  },
  "cloudflare-2027-04-02-radar-top-browsers": {
    yes: [
      ["radar.ts", "const r = await cf(`/radar/http/top/browser?dateRange=7d`);\n"],
      ["radar.py", 'r = get(BASE + "/radar/http/top/browser_family")\n'],
      ["radar.sh", 'curl "https://api.cloudflare.com/client/v4/radar/netflows/summary?format=json"\n'],
    ],
    no: [
      ["radar.ts", 'const r = await cf("/radar/http/summary/BROWSER");\n'],
      ["radar.ts", 'const r = await cf("/radar/netflows/summary/PRODUCT");\n'],
      ["radar.ts", 'const r = await cf("/radar/http/top/browsers");\n'],
    ],
  },
  "cloudflare-2027-06-30-r2-custom-domain-routes": {
    yes: [
      ["r2.ts", "await cf(`/accounts/${id}/r2/buckets/${bucket}/custom_domains`);\n"],
      ["r2.py", 'cf(f"/accounts/{acct}/r2/buckets/{bucket_name}/custom_domains/example.com")\n'],
    ],
    no: [["r2.ts", "await cf(`/accounts/${id}/r2/buckets/${bucket}/domains/custom`);\n"]],
  },
  "auth0-2027-04-30-hooks": {
    yes: [
      ["infra/main.tf", 'resource "auth0_hook" "pre_reg" {\n  name = "pre-reg"\n}\n'],
      ["tenant.yaml", "rules: []\nhooks:\n  - name: pre-reg\n    enabled: true\n"],
      ["auth0.ts", 'await fetch("https://my-tenant.us.auth0.com/api/v2/hooks/abc", opts);\n'],
    ],
    no: [
      ["tenant.yaml", "hooks: []\nactions:\n  - name: login\n"],
      ["infra/main.tf", 'resource "auth0_action" "login" {\n  name = "login"\n}\n'],
      ["other.ts", 'await fetch("https://api.example.com/api/v2/hooks");\n'],
    ],
  },
  "aws-2027-04-30-q-developer-ide": {
    yes: [
      [".vscode/extensions.json", '{ "recommendations": ["amazonwebservices.amazon-q-vscode"] }\n'],
      [".vscode/extensions.json", '{\n  "recommendations": [\n    "AmazonWebServices.amazon-q-vscode"\n  ]\n}\n'],
    ],
    no: [[".vscode/extensions.json", '{ "recommendations": ["amazonwebservices.aws-toolkit-vscode"] }\n']],
  },
  "heroku-2027-05-01-heroku-22-builds": {
    yes: [["app.json", '{ "stack": "heroku-22" }\n']],
    no: [["app.json", '{ "stack": "heroku-24" }\n']],
  },
  "auth0-2027-05-10-node-18-runtime": {
    yes: [
      ["infra/auth0.tf", 'resource "auth0_action" "login" {\n  name    = "login"\n  runtime = "node18"\n  code    = file("login.js")\n}\n'],
      ["tenant.yaml", "actions:\n  - name: login\n    runtime: node18\n"],
      ["auth0/actions/login.json", '{ "name": "login", "runtime": "node18-actions" }\n'],
    ],
    no: [
      ["infra/auth0.tf", 'resource "auth0_action" "login" {\n  runtime = "node22"\n}\n'],
      ["infra/other.tf", 'resource "netlify_function" "x" {\n  runtime = "node18"\n}\n'],
      ["tenant.yaml", "actions:\n  - name: login\n    runtime: node22\n"],
    ],
  },
  "aws-2027-07-29-lambda-block-create": {
    yes: [
      ["serverless.yaml", "provider:\n  runtime: nodejs20.x\n"],
      ["template.yml", "Resources:\n  Fn:\n    Properties:\n      Runtime: python3.11\n"],
      ["infra/lambda.tf", 'resource "aws_lambda_function" "f" {\n  runtime = "nodejs18.x"\n}\n'],
      ["lib/stack.ts", "new lambda.Function(this, 'F', { runtime: lambda.Runtime.NODEJS_18_X, handler: 'index.handler' });\n"],
      ["app/stack.py", "_lambda.Function(self, 'F', runtime=_lambda.Runtime.PYTHON_3_9, handler='index.handler')\n"],
    ],
    no: [
      ["infra/lambda.tf", 'resource "aws_lambda_function" "f" {\n  runtime = "nodejs24.x"\n}\n'],
      ["infra/gcf.tf", 'resource "google_cloudfunctions_function" "f" {\n  runtime = "python39"\n}\n'],
      ["infra/gcf.tf", 'resource "google_cloudfunctions_function" "f" {\n  runtime = "java17"\n}\n'],
      ["lib/stack.ts", "runtime: lambda.Runtime.NODEJS_24_X,\nruntime: lambda.Runtime.PROVIDED_AL2023,\nruntime: lambda.Runtime.JAVA_21,\n"],
    ],
  },
  "aws-2027-08-31-lambda-block-update": {
    yes: [
      ["infra/lambda.tf", '  runtime = "go1.x"\n'],
      ["infra/lambda2.tf", '  runtime = "provided"\n'],
      ["lib/stack.ts", "runtime: lambda.Runtime.GO_1_X,\n"],
      ["lib/java.ts", "runtime: lambda.Runtime.JAVA_8,\n"],
      ["lib/node.ts", "runtime: lambda.Runtime.NODEJS_14_X,\n"],
    ],
    no: [
      ["lib/stack.ts", "runtime: lambda.Runtime.PROVIDED_AL2023,\n"],
      ["infra/lambda.tf", '  runtime = "provided.al2023"\n'],
    ],
  },
  "instant-2027-08-31-cloud-shutdown": {
    yes: [
      ["package.json", '{ "dependencies": { "@instantdb/react": "^1.0.67" } }\n'],
      ["db.ts", 'const db = init({ appId, apiURI: "https://api.instantdb.com" });\n'],
    ],
    no: [
      ["links.ts", 'const docs = "https://www.instantdb.com/docs";\n'],
      ["package.json", '{ "dependencies": { "instant": "^1.0.0" } }\n'],
    ],
  },
  "firebase-2027-09-30-test-lab": {
    yes: [
      [".github/workflows/android.yml", "      - run: gcloud firebase test android run --type robo --app app.apk\n"],
      ["scripts/ios.sh", "gcloud beta firebase test ios run --test tests.zip\n"],
    ],
    no: [["scripts/deploy.sh", "gcloud firebase deploy\nfirebase deploy --only hosting\n"]],
  },
  "twilio-2027-10-31-notify": {
    yes: [
      ["push.py", 'client.notify.v1.services("IS123").notifications.create(identity="u", body="hi")\n'],
      ["push.js", "await client.notify.services(sid).notifications.create({ identity, body });\n"],
      ["push.php", "$twilio->notify->v1->services($sid)->notifications->create($opts);\n"],
      ["Push.java", "import com.twilio.rest.notify.v1.service.Notification;\n"],
      ["Push.cs", "using Twilio.Rest.Notify.V1.Service;\n"],
      ["push.go", "resp, err := client.NotifyV1.CreateNotification(sid, params)\n"],
      ["push.ts", 'const url = "https://notify.twilio.com/v1/Services";\n'],
    ],
    no: [
      ["sms.py", "client.messages.create(to=n, body=b)\nnotify(user)\n"],
      ["ui.ts", "this.notifyServices();\n"],
      ["sms.ts", 'const url = "https://api.twilio.com/2010-04-01/Accounts";\n'],
    ],
  },
  "github-2027-11-29-macos-15": {
    yes: [
      [".github/workflows/ci.yml", "jobs:\n  build:\n    runs-on: macos-15\n"],
      [".github/workflows/ci.yaml", "    runs-on: macos-15-xlarge\n"],
      [".github/workflows/test.yml", "    strategy:\n      matrix:\n        os: [ubuntu-latest, macos-15-intel]\n"],
    ],
    no: [
      [".github/workflows/ci.yml", "    runs-on: macos-26\n    runs-on: macos-latest\n"],
      ["ci/pipeline.yml", "    runs-on: macos-15\n"],
    ],
  },
  "atlassian-2027-12-15-opsgenie": {
    yes: [
      ["alert.py", 'requests.post("https://api.opsgenie.com/v2/alerts", json=a, headers=h)\n'],
      ["alert.ts", 'await fetch("https://api.eu.opsgenie.com/v2/alerts", opts);\n'],
      ["package.json", '{ "dependencies": { "opsgenie-sdk": "^0.5.1" } }\n'],
      ["requirements.txt", "opsgenie-sdk==2.1.5\n"],
      ["go.mod", "module x\n\nrequire (\n\tgithub.com/opsgenie/opsgenie-go-sdk-v2 v1.2.23\n)\n"],
      ["infra/main.tf", 'provider "opsgenie" {\n  api_key = var.key\n}\nresource "opsgenie_team" "ops" {\n  name = "ops"\n}\n'],
    ],
    no: [
      ["links.ts", 'const url = "https://www.atlassian.com/software/opsgenie/migration";\n'],
      ["requirements.txt", "opsgenie-lambda==1.0\n"],
    ],
  },
  "google-vertex-2026-06-24-vertex-ai-sdk-generative-ai-module": {
    yes: [
      ["app.py", "from vertexai.generative_models import GenerativeModel\n"],
      ["app2.py", "from vertexai.preview.generative_models import GenerativeModel\n"],
      ["app3.py", "from vertexai import generative_models\n"],
      ["package.json", '{ "dependencies": { "@google-cloud/vertexai": "^1.9.0" } }\n'],
      ["app.ts", 'import { VertexAI } from "@google-cloud/vertexai";\n'],
      // The other modules and packages the migration guide lists as removed.
      ["lm.py", "from vertexai.language_models import TextEmbeddingModel\n"],
      ["img.py", "from vertexai.preview.vision_models import ImageGenerationModel\n"],
      ["cache.py", "from vertexai.preview import caching\n"],
      ["tune.py", "from vertexai.tuning import sft\n"],
      ["tune2.py", "job = vertexai.tuning.sft.train(source_model=m)\n"],
      ["main.go", 'import "cloud.google.com/go/vertexai/genai"\n'],
      ["App.java", "import com.google.cloud.vertexai.generativeai.GenerativeModel;\n"],
    ],
    no: [
      ["app.py", "from google import genai\nclient = genai.Client(vertexai=True)\n"],
      ["cache.py", "from langchain_google_vertexai.caching import cache\n"],
      ["main.go", 'import "google.golang.org/genai"\n'],
      ["App.java", "import com.google.genai.Client;\n"],
      ["rag.py", "from vertexai.preview import rag\n"],
      ["chain.py", "from langchain_google_vertexai import ChatVertexAI\n"],
      ["init.py", "import vertexai\nvertexai.init(project=p)\n"],
    ],
  },
};

describe("detect rules: positive and negative examples", () => {
  for (const [id, c] of Object.entries(CASES)) {
    it(`${id} finds its signal and nothing else`, () => {
      expect(byId(id).detect?.length ?? 0, `${id} has no detect rules`).toBeGreaterThan(0);
      for (const [path, content] of c.yes) expect(hits(id, path, content).length, `should match ${path}: ${content}`).toBeGreaterThan(0);
      for (const [path, content] of c.no) expect(hits(id, path, content), `should not match ${path}: ${content}`).toEqual([]);
    });
  }

  it("still finds ubuntu-22.04 in matrix lists, once per spot, and not 24.04", () => {
    for (const id of ["github-2027-03-23-ubuntu-22-04-brownout", "github-2027-04-17-ubuntu-22-04-retired"]) {
      expect(hits(id, ".github/workflows/ci.yml", "    runs-on: ubuntu-22.04\n"), id).toHaveLength(1);
      expect(hits(id, ".github/workflows/ci.yml", "      matrix:\n        os: [ubuntu-22.04, windows-latest]\n"), id).toHaveLength(1);
      expect(hits(id, ".github/workflows/ci.yaml", "        include:\n          - os: ubuntu-22.04-arm\n"), id).toHaveLength(1);
      expect(hits(id, ".github/workflows/ci.yml", "        os: [ubuntu-24.04]\n"), id).toEqual([]);
    }
  });

  it("puts the same signals on both Heroku-22 events", () => {
    expect(byId("heroku-2027-05-01-heroku-22-builds").detect).toEqual(byId("heroku-2027-02-01-heroku-22-build-errors").detect);
  });

  it("names what a match means in plain words", () => {
    for (const e of events) {
      for (const r of e.detect ?? []) {
        if (r.label === undefined) continue;
        expect(r.label, e.id).not.toMatch(/[\u2013\u2014]/);
        expect(r.label.length, e.id).toBeLessThanOrEqual(80);
      }
    }
  });
});

describe("detect coverage", () => {
  // Service, endpoint and price events from 22 Sep 2026 on with no code signal precise enough to report.
  const NO_PRECISE_SIGNAL = [
    "aws-2027-01-01-support-plans", // an account plan, not code
    "cloudflare-2027-02-01-lb-monitor-legacy-tls", // origin TLS settings live on the server, not in the repo
    "pipedream-2027-04-30-workflows-data", // *.m.pipedream.net URLs serve Workflows and event sources alike
  ];

  it("gives every recent service, endpoint and price event a detect rule or endpoint, except the listed ones", () => {
    const missing = events
      .filter((e) => e.kind !== "model-retirement" && e.date >= "2026-09-22")
      .filter((e) => !(e.detect?.length || e.endpoints?.length))
      .map((e) => e.id)
      .sort();
    expect(missing).toEqual([...NO_PRECISE_SIGNAL].sort());
  });
});

describe("detect patterns stay fast", () => {
  // A file that is full of near misses for every rule: each look-around is bounded, so no rule may take long.
  const chunk = [
    '"recommendations": [ "a.b", "heroku-postgresql:x", "options": { "v": 1, resource "auth0_action" "a" { runtime = "x" ',
    "runs-on: [ self-hosted, gemini-3.8-flash gemini-4-neon models/gemini-3.6-flash Bearer sk_test_ Bearer ${STRIPE_SECRET_KEY} ",
    'service_tier="priority" "gpt-5.4" /zones/abc/settings /radar/http/top/browser /r2/buckets/b/custom_domains ',
    "notify.v1.services( cn.leancloud: x.gadget.app api.opsgenie.com Runtime.NODEJS_18_X runtime: nodejs18.x hooks:",
    "client.beta.messages client.beta.threads.create( openai.videos.create( client.evals.create( fine_tuning.jobs.create( ",
    '"OpenAI-Beta": "assistants=v2" "pmpt_abc123" api.openai.com/v1/chat youtube.videos.list( prisma.videos.create( ',
  ].join("\n");
  const big = (chunk + "\n").repeat(Math.ceil(300_000 / (chunk.length + 1)));
  const oneLine = chunk.replace(/\n/g, " ").repeat(Math.ceil(300_000 / chunk.length));

  // A real JSON fixture held one run of 65,000 spaces. A pattern that starts with a look-behind such as (?<=\.\s*)
  // tries that run again at every space and takes 5 to 15 seconds, so patterns start with literal text.
  const spaces = `{ "name": "beta",${" ".repeat(60_000)}"videos": [${"\n".repeat(30_000)}"evals" ] }`;

  it("runs every pattern over 300 KB of near misses in well under a second", () => {
    for (const e of events) {
      for (const r of e.detect ?? []) {
        if (r.pattern === undefined) continue;
        for (const text of [big, oneLine, spaces]) {
          const rx = new RegExp(r.pattern, "gm");
          const t0 = performance.now();
          let m: RegExpExecArray | null;
          while ((m = rx.exec(text))) if (m[0].length === 0) rx.lastIndex++;
          const ms = performance.now() - t0;
          expect(ms, `${e.id}: ${r.pattern}`).toBeLessThan(750 * SLOW);
        }
      }
    }
  });
});
