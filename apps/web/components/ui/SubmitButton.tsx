"use client";
// A submit button that shows a busy label while its <form> is sending (React useFormStatus).
// Works without JavaScript too: it is a normal submit button until React loads. Owner: web-scaffold.
import { useFormStatus } from "react-dom";
import { Button, type ButtonProps } from "./Button";

export interface SubmitButtonProps extends Omit<ButtonProps, "type" | "busy"> {
  /** Label while the form is sending, e.g. "Checking...". */
  pendingLabel?: string;
}

export function SubmitButton({ pendingLabel, children, ...rest }: SubmitButtonProps) {
  const { pending } = useFormStatus();
  return (
    <Button type="submit" busy={pending} {...rest}>
      {pending && pendingLabel ? pendingLabel : children}
    </Button>
  );
}
