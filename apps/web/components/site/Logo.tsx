// The mark: one planner day, filled in red, beside the name. Owner: web-scaffold.
import { SITE } from "@/lib/site";

export function LogoMark({ size = 22 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 22 22" aria-hidden="true" style={{ flex: "none" }}>
      <path d="M0 0h10v10H0zM0 12h10v10H0zM12 0h10v10H12z" fill="currentColor" />
      <path d="M12 12h10v10H12z" fill="var(--color-breaks-block)" />
    </svg>
  );
}

export function Logo() {
  return (
    <>
      <LogoMark />
      {SITE.name}
    </>
  );
}
