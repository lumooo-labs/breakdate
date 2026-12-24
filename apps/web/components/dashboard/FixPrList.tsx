// Fix pull requests Breakdate opened for a project. Owner: web-dashboard.
import { formatDate } from "@breakdate/core";
import { Badge, type BadgeTone } from "@/components/ui/Badge";
import { Table, Td, Th } from "@/components/ui/Table";
import type { FixPr } from "@/lib/db/schema";
import styles from "./dashboard.module.css";

const STATUS: Record<FixPr["status"], { text: string; tone: BadgeTone }> = {
  open: { text: "Open", tone: "accent" },
  merged: { text: "Merged", tone: "safe" },
  closed: { text: "Closed", tone: "neutral" },
};

export function FixPrList({ prs }: { prs: FixPr[] }) {
  return (
    <Table caption="Fix pull requests" hideCaption>
      <thead>
        <tr>
          <Th>Pull request</Th>
          <Th>Branch</Th>
          <Th numeric>Changes</Th>
          <Th>Opened</Th>
          <Th>Status</Th>
        </tr>
      </thead>
      <tbody>
        {prs.map((p) => (
          <tr key={p.id}>
            <Td>
              <a href={p.url} rel="noopener noreferrer" target="_blank">
                #{p.number}
                <span className="visually-hidden"> on GitHub (opens in a new tab)</span>
              </a>
            </Td>
            <Td>
              <span className={styles.mono}>{p.branch}</span>
            </Td>
            <Td numeric>
              {p.editsCount}
              {p.manualCount > 0 && <span className={styles.sub}>{p.manualCount} manual</span>}
            </Td>
            <Td nowrap>{formatDate(p.createdAt.toISOString().slice(0, 10))}</Td>
            <Td>
              <Badge tone={STATUS[p.status].tone} mark={p.status !== "open"}>
                {STATUS[p.status].text}
              </Badge>
            </Td>
          </tr>
        ))}
      </tbody>
    </Table>
  );
}
