// A button that checks a repo again. Owner: web-checker.
// A GET form, not a link: crawlers follow links but do not submit forms, so they never skip the
// lookup cache, and a click here comes from this site (Sec-Fetch-Site: same-origin), which
// lib/checker/intent.ts requires before a result page starts a check or honours ?fresh=1.
// A plain <form>, not next/form, so nothing is prefetched.
import { Button, type ButtonSize, type ButtonVariant } from "@/components/ui/Button";
import { checkPath } from "@/lib/checker/repo-name";
import styles from "./checker.module.css";

export interface FreshCheckFormProps {
  /** "owner/name", already valid. */
  repo: string;
  label: string;
  variant?: ButtonVariant;
  size?: ButtonSize;
  /** Ask GitHub for the latest commit instead of reusing a lookup from the last few minutes. */
  fresh?: boolean;
}

export function FreshCheckForm({ repo, label, variant = "ghost", size = "sm", fresh = true }: FreshCheckFormProps) {
  return (
    <form action={checkPath(repo)} method="get" className={styles.inlineForm}>
      {fresh && <input type="hidden" name="fresh" value="1" />}
      <Button type="submit" variant={variant} size={size}>
        {label}
      </Button>
    </form>
  );
}
