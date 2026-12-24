// Buttons follow hierarchy, not meaning: primary (solid, one per view), secondary (outline),
// ghost (link-like). "danger" is only for the confirming step of a destructive action.
// Owner: web-scaffold.
import Link from "next/link";
import type { AnchorHTMLAttributes, ButtonHTMLAttributes, ReactNode } from "react";
import styles from "./Button.module.css";

export type ButtonVariant = "primary" | "secondary" | "ghost" | "danger";
export type ButtonSize = "md" | "sm";

interface CommonProps {
  variant?: ButtonVariant;
  size?: ButtonSize;
  fullWidth?: boolean;
  className?: string;
  children: ReactNode;
}

export function buttonClass({ variant = "primary", size = "md", fullWidth = false, className }: Omit<CommonProps, "children">): string {
  return [styles.button, styles[variant], size === "sm" && styles.sm, fullWidth && styles.full, className].filter(Boolean).join(" ");
}

export interface ButtonProps extends CommonProps, Omit<ButtonHTMLAttributes<HTMLButtonElement>, "className" | "children"> {
  /** Shows the busy state and blocks clicks. */
  busy?: boolean;
}

export function Button({ variant, size, fullWidth, className, busy, disabled, type = "button", children, ...rest }: ButtonProps) {
  return (
    <button
      type={type}
      className={buttonClass({ variant, size, fullWidth, className })}
      disabled={disabled || busy}
      aria-busy={busy || undefined}
      {...rest}
    >
      {children}
    </button>
  );
}

export interface ButtonLinkProps extends CommonProps, Omit<AnchorHTMLAttributes<HTMLAnchorElement>, "className" | "children" | "href"> {
  href: string;
  /** Use a plain <a> (for route handlers like /api/auth/login, downloads and other sites). */
  external?: boolean;
}

/** A link that looks like a button. Internal pages use next/link. */
export function ButtonLink({ variant, size, fullWidth, className, href, external, children, ...rest }: ButtonLinkProps) {
  const cls = buttonClass({ variant, size, fullWidth, className });
  if (external || /^https?:\/\//.test(href) || href.startsWith("/api/")) {
    return (
      <a className={cls} href={href} {...rest}>
        {children}
      </a>
    );
  }
  return (
    <Link className={cls} href={href} {...rest}>
      {children}
    </Link>
  );
}
