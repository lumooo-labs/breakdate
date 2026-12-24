"use client";
// "Watch this repo" and Switch List sign-up form. Owner: web-alerts.
//
// Posts to /api/alerts/subscribe. With JavaScript it sends the form with fetch and shows the
// result inline (errors under the field or in an inline alert, never a toast). Without JavaScript
// it is a normal form post, and the API sends the browser to /alerts with the result.
//
// Use it on check pages with `repo` (the repo is fixed and shown, not editable), or without it for
// an optional repo field (empty means the weekly Switch List only).
import { useRef, useState, type FormEvent } from "react";
import { Button } from "@/components/ui/Button";
import { Callout } from "@/components/ui/Callout";
import { TextField } from "@/components/ui/Field";
import styles from "./WatchForm.module.css";

export const SUBSCRIBE_ENDPOINT = "/api/alerts/subscribe";

export interface WatchFormProps {
  /** "owner/name". When given, the form watches this repo and the repo field is hidden. */
  repo?: string;
  /** Prefills the optional repo field when `repo` is not given. */
  defaultRepo?: string;
  /** Unique id when the form appears more than once on a page. Also the form's anchor. */
  id?: string;
  /** An error to show inline, e.g. from a form post without JavaScript. */
  error?: string;
  /** Errors for single fields, shown under them. */
  fieldErrors?: { email?: string; repo?: string };
  /** A success message to show inline, e.g. after a form post without JavaScript. */
  notice?: string;
  /** Button text with a fixed repo. Default "Email me before it breaks". */
  submitLabel?: string;
}

type Status =
  | { kind: "idle" }
  | { kind: "sending" }
  | { kind: "done"; message: string }
  | { kind: "error"; message?: string; fields?: { email?: string; repo?: string } };

const NETWORK_ERROR = "We could not reach Breakdate. Check your connection and try again.";
const UNKNOWN_ERROR = "Something went wrong on our side. Try again in a few minutes.";

function initialStatus(props: WatchFormProps): Status {
  if (props.notice) return { kind: "done", message: props.notice };
  if (props.error || props.fieldErrors) return { kind: "error", message: props.error, fields: props.fieldErrors };
  return { kind: "idle" };
}

export function WatchForm(props: WatchFormProps) {
  const { repo, defaultRepo, id = "watch", submitLabel = "Email me before it breaks" } = props;
  const [status, setStatus] = useState<Status>(() => initialStatus(props));
  const [repoValue, setRepoValue] = useState(defaultRepo ?? "");
  const statusRef = useRef<HTMLDivElement>(null);

  const sending = status.kind === "sending";
  const fields = status.kind === "error" ? status.fields : undefined;
  const showWeekly = Boolean(repo) || repoValue.trim() !== "";

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (sending) return;
    const form = event.currentTarget;
    const body = new URLSearchParams();
    for (const [key, value] of new FormData(form)) if (typeof value === "string") body.append(key, value);
    setStatus({ kind: "sending" });

    let next: Status;
    try {
      const res = await fetch(form.action, {
        method: "POST",
        headers: { Accept: "application/json", "Content-Type": "application/x-www-form-urlencoded" },
        body,
        credentials: "same-origin",
      });
      const data = (await res.json().catch(() => ({}))) as { ok?: boolean; message?: string; fields?: { email?: string; repo?: string } };
      if (res.ok && data.ok) {
        next = { kind: "done", message: data.message ?? "Check your inbox for a link to confirm." };
        form.reset();
        setRepoValue("");
      } else {
        next = { kind: "error", message: data.fields ? undefined : (data.message ?? UNKNOWN_ERROR), fields: data.fields };
      }
    } catch {
      next = { kind: "error", message: NETWORK_ERROR };
    }
    setStatus(next);
    // Move focus to the first field with an error, else to the message.
    requestAnimationFrame(() => {
      const field = next.kind === "error" ? (next.fields?.email ? "email" : next.fields?.repo ? "repo" : null) : null;
      const target = field ? document.getElementById(`${id}-${field}`) : null;
      (target ?? statusRef.current)?.focus();
    });
  }

  return (
    <form id={id} method="post" action={SUBSCRIBE_ENDPOINT} className={styles.form} onSubmit={onSubmit} noValidate>
      {repo ? (
        <>
          <input type="hidden" name="repo" value={repo} />
          <p className={styles.repo}>
            Alerts for <strong>{repo}</strong>
          </p>
        </>
      ) : (
        <TextField
          id={`${id}-repo`}
          name="repo"
          label="Public GitHub repo"
          optional
          hint="owner/name or a github.com link. Leave it empty to get only the weekly Switch List."
          value={repoValue}
          onChange={(e) => setRepoValue(e.target.value)}
          error={fields?.repo}
          maxLength={300}
          autoComplete="off"
          autoCapitalize="none"
          spellCheck={false}
        />
      )}

      <TextField
        id={`${id}-email`}
        name="email"
        type="email"
        inputMode="email"
        label="Email"
        autoComplete="email"
        required
        maxLength={254}
        error={fields?.email}
      />

      {showWeekly && (
        <label className={styles.check} htmlFor={`${id}-weekly`}>
          <input id={`${id}-weekly`} type="checkbox" name="weekly" value="1" />
          <span>Also send me the weekly Switch List: what AI models and dev services switch off in the next 90 days.</span>
        </label>
      )}

      {/* Bots fill this in; people never see it. */}
      <div className={styles.trap} aria-hidden="true">
        <label htmlFor={`${id}-website`}>Leave this field empty</label>
        <input id={`${id}-website`} type="text" name="website" tabIndex={-1} autoComplete="off" />
      </div>

      <div ref={statusRef} tabIndex={-1} className={styles.status}>
        {status.kind === "done" && (
          <Callout tone="success" role="status" title="Almost done">
            {status.message}
          </Callout>
        )}
        {status.kind === "error" && status.message && (
          <Callout tone="danger" role="alert">
            {status.message}
          </Callout>
        )}
      </div>

      <div>
        <Button type="submit" variant={repo ? "secondary" : "primary"} busy={sending}>
          {sending ? "Sending..." : repo ? submitLabel : "Sign up"}
        </Button>
      </div>

      <p className={styles.note}>
        {showWeekly
          ? "Repo alerts: one email 30, 7 and 1 day before the earliest break date, and one when a weekly check finds new lines that break. "
          : "The Switch List comes every Monday. "}
        We send a link to confirm first. Every email has a one-click unsubscribe. We use your address only for these emails.{" "}
        <a href="/privacy">Privacy</a>
      </p>
    </form>
  );
}
