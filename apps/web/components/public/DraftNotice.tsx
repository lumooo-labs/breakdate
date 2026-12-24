// The legal draft banner. Owner: web-public.
// Shown while LEGAL_ENTITY_NAME or LEGAL_COUNTRY is missing (legalDetails() in lib/public/legal.ts),
// and gone once both are set. /terms, /privacy and /faq are static, so this reads the values at build
// time: set them, then build again.
import type { ReactNode } from "react";
import { Callout } from "@/components/ui/Callout";
import { legalDetails } from "@/lib/public/legal";

export const DRAFT_TITLE = "Draft. The company name and country are not filled in yet.";

export function DraftNotice({ children }: { children?: ReactNode }) {
  if (legalDetails()) return null;
  return (
    <Callout tone="warning" title={DRAFT_TITLE}>
      {children ?? <p>The text may change before launch.</p>}
    </Callout>
  );
}
