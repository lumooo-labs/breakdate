// Status of a project in words, shape and colour. Owner: web-dashboard.
import { Badge, type BadgeTone } from "@/components/ui/Badge";
import type { ProjectState } from "@/lib/dashboard/overview";

const LABEL: Record<ProjectState, { text: string; tone: BadgeTone }> = {
  breaks: { text: "Breaks", tone: "breaks" },
  changes: { text: "Changes", tone: "changes" },
  safe: { text: "No breaks found", tone: "safe" },
  "not-scanned": { text: "Not scanned yet", tone: "neutral" },
  scanning: { text: "Scanning", tone: "accent" },
  error: { text: "Scan failed", tone: "changes" },
  "no-access": { text: "Paused", tone: "neutral" },
};

export function StateBadge({ state }: { state: ProjectState }) {
  const l = LABEL[state];
  return <Badge tone={l.tone}>{l.text}</Badge>;
}
