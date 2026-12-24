// The safe gpt-6-luna fix for one old model ID: before and after code for Python and JavaScript,
// Chat Completions and Responses. The "after" is exactly what `npx breakdate fix` writes.
// Owner: web-public.
import { CodeBlock } from "@/components/ui/CodeBlock";
import { LUNA, lunaExamples, lunaMode } from "@/lib/public/luna";
import styles from "./LunaFix.module.css";

export function LunaFix({ model }: { model: string }) {
  const examples = lunaExamples(model);
  const mode = lunaMode(model);
  return (
    <div className={styles.wrap}>
      <ul className={styles.rules}>
        <li>
          Change the model to <code>{LUNA.model}</code>.
        </li>
        {mode === "effort-none" ? (
          <li>
            Set reasoning effort to <code>&quot;none&quot;</code>: <code>reasoning_effort</code> in Chat Completions,{" "}
            <code>reasoning.effort</code> in Responses. {model} never had a reasoning step, so &quot;none&quot; keeps the new model closest to
            it, and keeps temperature, top_p, logprobs and Chat Completions tools working.
          </li>
        ) : (
          <li>
            Keep the reasoning effort you use today. {model} is a reasoning model, and {LUNA.model} defaults to &quot;medium&quot;. If the call
            sets temperature, top_p, top_logprobs or logprobs, those work only with effort &quot;none&quot;, so Breakdate leaves that call to you
            with a written step.
          </li>
        )}
        <li>
          If you set <code>prompt_cache_retention</code>, replace it with <code>prompt_cache_options</code> and a ttl of{" "}
          <code>&quot;30m&quot;</code>.
        </li>
        {mode === "effort-none" && (
          <li>
            Check your SDK version. <code>reasoning_effort</code> needs the openai Python package {LUNA.pythonSdkMin} or later (
            <a href={LUNA.pythonChangelog}>changelog</a>), and effort &quot;none&quot; needs the openai npm package {LUNA.nodeSdkMin} or later (
            <a href={LUNA.nodeChangelog}>changelog</a>).
          </li>
        )}
      </ul>
      {examples.map((ex) => (
        <section key={`${ex.lang}-${ex.api}`} className={styles.example} aria-labelledby={`fix-${ex.lang}-${ex.api}`}>
          <h3 id={`fix-${ex.lang}-${ex.api}`} className={styles.title}>
            {ex.title}
          </h3>
          <div className={styles.pair}>
            <CodeBlock code={ex.before} label={`Before: ${ex.file}`} copy={false} />
            <CodeBlock code={ex.after} label={`After: ${ex.file}`} />
          </div>
        </section>
      ))}
      <p className={styles.note}>
        Breakdate makes these changes for you in Python, JavaScript and TypeScript: run <code>npx breakdate fix</code> to see the diff,
        then <code>npx breakdate fix --write</code>. The rules come from{" "}
        <a href={LUNA.docsUrl}>OpenAI&apos;s migration quickstart</a> and the <a href={LUNA.modelUrl}>{LUNA.model} model page</a>.
      </p>
    </div>
  );
}
