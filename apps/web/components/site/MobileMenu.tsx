"use client";
// The phone menu: a native <details>, keyed by path so it closes after a link is followed.
// Owner: web-scaffold.
import { usePathname } from "next/navigation";
import type { ReactNode } from "react";

export function MobileMenu({ className, buttonClassName, children }: { className?: string; buttonClassName?: string; children: ReactNode }) {
  const pathname = usePathname() ?? "/";
  return (
    <details key={pathname} className={className}>
      <summary className={buttonClassName}>
        <svg width="18" height="14" viewBox="0 0 18 14" aria-hidden="true">
          <path d="M0 1h18M0 7h18M0 13h18" stroke="currentColor" strokeWidth="2" />
        </svg>
        Menu
      </summary>
      {children}
    </details>
  );
}
