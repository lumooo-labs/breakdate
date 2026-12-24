"use client";
// Report look: agency name for Care and Agency; logo and accent colour only on Agency.
// The server checks the plan again when saving. Errors show inline. Owner: web-billing-reports.
import { useActionState } from "react";
import type { SettingsState } from "@/app/app/reports/actions";
import styles from "@/components/billing/billing.module.css";
import { Callout } from "@/components/ui/Callout";
import { TextField } from "@/components/ui/Field";
import { SubmitButton } from "@/components/ui/SubmitButton";

type Action = (prev: SettingsState, form: FormData) => Promise<SettingsState>;

export interface ReportSettingsFormProps {
  action: Action;
  whiteLabel: boolean;
  initial: { agencyName: string | null; logoUrl: string | null; accentColor: string | null };
}

export function ReportSettingsForm({ action, whiteLabel, initial }: ReportSettingsFormProps) {
  const [state, formAction] = useActionState(action, { status: "idle" });
  const err = state.errors ?? {};
  return (
    <form action={formAction} className={styles.inlineForm} noValidate>
      {state.status === "error" && state.message && (
        <Callout tone="danger" role="alert">
          {state.message}
        </Callout>
      )}
      <fieldset className={styles.fieldset}>
        <legend className="visually-hidden">Report settings</legend>
        <TextField
          id="agencyName"
          name="agencyName"
          label="Your business name"
          optional
          hint={whiteLabel ? "Shown at the top of every report." : 'Shown as "Prepared by" on every report.'}
          defaultValue={initial.agencyName ?? ""}
          maxLength={80}
          autoComplete="organization"
          error={err.agencyName}
        />
        {whiteLabel && (
          <>
            <TextField
              id="logoUrl"
              name="logoUrl"
              type="url"
              label="Logo link"
              optional
              hint="A full https:// link to a PNG, SVG or JPG you host. About 200 by 60 pixels works well."
              defaultValue={initial.logoUrl ?? ""}
              maxLength={500}
              inputMode="url"
              spellCheck={false}
              error={err.logoUrl}
            />
            <TextField
              id="accentColor"
              name="accentColor"
              label="Accent colour"
              optional
              hint="A hex colour like #1f4e8c. Used for the band at the top and the section rules."
              defaultValue={initial.accentColor ?? ""}
              maxLength={7}
              spellCheck={false}
              autoComplete="off"
              error={err.accentColor}
            />
          </>
        )}
      </fieldset>
      <div>
        <SubmitButton pendingLabel="Saving...">Save settings</SubmitButton>
      </div>
      {state.status === "ok" && (
        <Callout tone="success" role="status">
          {state.message}
        </Callout>
      )}
    </form>
  );
}
