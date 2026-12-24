// A result page for a repo with no stored check, when the request came from another site. Owner: web-checker.
// Other sites cannot start checks (lib/checker/intent.ts), so the first check needs one click here.
import Link from "next/link";
import { CodeBlock } from "@/components/ui/CodeBlock";
import { FreshCheckForm } from "./FreshCheckForm";
import styles from "./checker.module.css";

export function StartCheck({ repo }: { repo: string }) {
  return (
    <div className={`container-narrow ${styles.problem}`}>
      <p className={styles.eyebrow}>
        <Link href="/check">Public repo check</Link> / {repo}
      </p>
      <h1>Not checked yet</h1>
      <p>
        Breakdate has no saved result for {repo}. A check downloads the public code from GitHub, scans it in memory and keeps only the
        results. It usually takes a few seconds.
      </p>
      <div>
        <FreshCheckForm repo={repo} label={`Check ${repo} now`} variant="primary" size="md" fresh={false} />
      </div>
      <p className={styles.note}>The README badge says &quot;not checked&quot; until the first check.</p>
      <p>Or run the check in your project. It works offline and your code never leaves your machine.</p>
      <CodeBlock label="Terminal" code={"npx breakdate check"} />
    </div>
  );
}
