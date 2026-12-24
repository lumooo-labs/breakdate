// Form fields: visible label, hint and inline error, all wired with ids and aria attributes.
// Errors render inline under the field, never in a toast. Owner: web-scaffold.
//
//   <TextField id="repo" name="repo" label="GitHub repository" hint="owner/name or a github.com link" error={err} />
// or, for other controls:
//   <Field id="plan" label="Plan" error={err}><Select id="plan" name="plan" invalid={!!err} aria-describedby={describedBy("plan", { error: err })}>...</Select></Field>
import type { InputHTMLAttributes, ReactNode, SelectHTMLAttributes, TextareaHTMLAttributes } from "react";
import styles from "./Field.module.css";

/** The aria-describedby value for a field with this id. */
export function describedBy(id: string, parts: { hint?: ReactNode; error?: ReactNode }): string | undefined {
  const ids = [parts.hint ? `${id}-hint` : null, parts.error ? `${id}-error` : null].filter(Boolean);
  return ids.length ? ids.join(" ") : undefined;
}

export interface FieldProps {
  id: string;
  label: ReactNode;
  hint?: ReactNode;
  error?: ReactNode;
  /** Adds "(optional)" after the label. Mark the optional fields, not the required ones. */
  optional?: boolean;
  children: ReactNode;
  className?: string;
}

export function Field({ id, label, hint, error, optional, children, className }: FieldProps) {
  return (
    <div className={[styles.field, className].filter(Boolean).join(" ")}>
      <label htmlFor={id} className={styles.label}>
        {label}
        {optional && <span className={styles.optional}> (optional)</span>}
      </label>
      {hint && (
        <p id={`${id}-hint`} className={styles.hint}>
          {hint}
        </p>
      )}
      {children}
      {error && (
        <p id={`${id}-error`} className={styles.error}>
          {error}
        </p>
      )}
    </div>
  );
}

type Invalid = { invalid?: boolean };

export function Input({ invalid, className, ...rest }: InputHTMLAttributes<HTMLInputElement> & Invalid) {
  return <input className={[styles.control, className].filter(Boolean).join(" ")} aria-invalid={invalid || undefined} {...rest} />;
}

export function Textarea({ invalid, className, ...rest }: TextareaHTMLAttributes<HTMLTextAreaElement> & Invalid) {
  return <textarea className={[styles.control, className].filter(Boolean).join(" ")} aria-invalid={invalid || undefined} {...rest} />;
}

export function Select({ invalid, className, ...rest }: SelectHTMLAttributes<HTMLSelectElement> & Invalid) {
  return <select className={[styles.control, className].filter(Boolean).join(" ")} aria-invalid={invalid || undefined} {...rest} />;
}

export interface TextFieldProps extends Omit<InputHTMLAttributes<HTMLInputElement>, "id"> {
  id: string;
  label: ReactNode;
  hint?: ReactNode;
  error?: ReactNode;
  optional?: boolean;
  fieldClassName?: string;
}

export function TextField({ id, label, hint, error, optional, fieldClassName, ...input }: TextFieldProps) {
  return (
    <Field id={id} label={label} hint={hint} error={error} optional={optional} className={fieldClassName}>
      <Input id={id} invalid={Boolean(error)} aria-describedby={describedBy(id, { hint, error })} {...input} />
    </Field>
  );
}
