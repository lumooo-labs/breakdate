// The paste-a-repo form (landing page, /check and result pages). Owner: web-checker.
// Contract: a GET form to /check with a "repo" field, so it works without JavaScript. /check then
// redirects to the shareable /check/owner/name. next/form adds client navigation.
import Form from "next/form";
import { Button } from "@/components/ui/Button";
import { TextField } from "@/components/ui/Field";
import styles from "./CheckForm.module.css";

export interface CheckFormProps {
  defaultValue?: string;
  /** Unique id when the form appears more than once on a page. */
  id?: string;
  error?: string;
}

export function CheckForm({ defaultValue, id = "check-repo", error }: CheckFormProps) {
  return (
    <Form action="/check" className={styles.form}>
      <TextField
        id={id}
        fieldClassName={styles.field}
        name="repo"
        label="Public GitHub repository"
        hint="owner/name or a github.com link"
        placeholder="lumooo-labs/breakdate"
        defaultValue={defaultValue}
        error={error}
        autoComplete="off"
        autoCapitalize="none"
        spellCheck={false}
        required
        maxLength={200}
      />
      <Button type="submit">Check repo</Button>
    </Form>
  );
}
