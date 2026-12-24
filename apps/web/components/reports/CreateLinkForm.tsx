"use client";
// Make a private report link for one client (or all projects). The link is shown once: only a
// fingerprint of it is stored. Errors show inline. Owner: web-billing-reports.
import { useActionState } from "react";
import type { CreateLinkState } from "@/app/app/reports/actions";
import styles from "@/components/billing/billing.module.css";
import { Callout } from "@/components/ui/Callout";
import { CopyButton } from "@/components/ui/CopyButton";
import { describedBy, Field, Select } from "@/components/ui/Field";
import { SubmitButton } from "@/components/ui/SubmitButton";

type Action = (prev: CreateLinkState, form: FormData) => Promise<CreateLinkState>;

export function CreateLinkForm({ action, clients }: { action: Action; clients: { id: string; name: string }[] }) {
  const [state, formAction] = useActionState(action, { status: "idle" });
  const error = state.status === "error" ? state.message : undefined;
  const hint = "The report shows only the projects of this client.";
  return (
    <form action={formAction} className={styles.inlineForm}>
      <Field id="client" label="Client" hint={hint} error={error}>
        <Select id="client" name="client" defaultValue={clients[0]?.id ?? "all"} invalid={Boolean(error)} aria-describedby={describedBy("client", { hint, error })}>
          {clients.map((c) => (
            <option key={c.id} value={c.id}>
              {c.name}
            </option>
          ))}
          <option value="all">All projects</option>
        </Select>
      </Field>
      <div>
        <SubmitButton pendingLabel="Making link...">Create private link</SubmitButton>
      </div>
      {state.status === "ok" && state.url && (
        <Callout tone="success" role="status" title="Copy this link now">
          <div className={styles.linkOut}>
            <div className={styles.linkBox}>
              <code>{state.url}</code>
              <CopyButton text={state.url} label="Copy link" />
            </div>
            <p>We keep only a fingerprint of it, so it cannot be shown again. Anyone with the link can read the report until you turn it off below.</p>
          </div>
        </Callout>
      )}
    </form>
  );
}
