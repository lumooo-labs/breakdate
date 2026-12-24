"use client";
// Opens the browser's print dialog (save as PDF there). Hidden when printing. Owner: web-billing-reports.
import { Button } from "@/components/ui/Button";

export function PrintButton({ label = "Print or save as PDF" }: { label?: string }) {
  return (
    <Button type="button" variant="secondary" size="sm" className="no-print" onClick={() => window.print()}>
      {label}
    </Button>
  );
}
