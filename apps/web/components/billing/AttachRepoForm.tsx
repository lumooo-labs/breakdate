"use client";
// Name the private repo a Fix-now pass covers. Errors show inline under the field. Owner: web-billing-reports.
import { useActionState } from "react";
import type { AttachRepoState } from "@/app/app/billing/actions";
import { SubmitButton } from "@/components/ui/SubmitButton";
import { Callout } from "@/components/ui/Callout";
import { TextField } from "@/components/ui/Field";
import styles from "./billing.module.css";

type Action = (prev: AttachRepoState, form: FormData) => Promise<AttachRepoState>;

export function AttachRepoForm({ action, purchaseId, current }: { action: Action; purchaseId: string; current: string | null }) {
  const [state, formAction] = useActionState(action, { status: "idle" });
  const id = `repo-${purchaseId}`;
  return (
    <form action={formAction} className={styles.inlineForm}>
      <input type="hidden" name="purchaseId" value={purchaseId} />
      <TextField
        id={id}
        name="repo"
        label={current ? "Change the repo" : "Which private repo?"}
        hint="owner/name, for example acme/shop"
        defaultValue={current ?? ""}
        autoComplete="off"
        spellCheck={false}
        required
        error={state.status === "error" ? state.message : undefined}
      />
      <div>
        <SubmitButton variant="secondary" size="sm" pendingLabel="Saving...">
          Save repo
        </SubmitButton>
      </div>
      {state.status === "ok" && (
        <Callout tone="success" role="status">
          {state.message}
        </Callout>
      )}
    </form>
  );
}
