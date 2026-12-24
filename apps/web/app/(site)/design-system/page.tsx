// /design-system  Every shared component in one place, for the engineers building pages.
// Owner: web-scaffold. Not linked from the site and not indexed. Dates come from @breakdate/data.
import type { Metadata } from "next";
import { getEvent } from "@breakdate/data";
import { Badge, ConfidenceBadge, SeverityBadge } from "@/components/ui/Badge";
import { Button, ButtonLink } from "@/components/ui/Button";
import { Callout } from "@/components/ui/Callout";
import { Card } from "@/components/ui/Card";
import { CodeBlock } from "@/components/ui/CodeBlock";
import { Countdown, todayUtc } from "@/components/ui/Countdown";
import { EmptyState } from "@/components/ui/EmptyState";
import { Field, Select, TextField, describedBy } from "@/components/ui/Field";
import { Table, Td, Th } from "@/components/ui/Table";
import styles from "./design.module.css";

export const metadata: Metadata = { title: "Design system", robots: { index: false, follow: false } };
export const revalidate = 3600;

const COLORS = [
  "bg",
  "surface",
  "sunken",
  "border",
  "field-border",
  "text",
  "text-muted",
  "ink",
  "accent",
  "breaks",
  "changes",
  "info",
  "safe",
];

const DIFF = `--- a/app.py
+++ b/app.py
@@ -3,3 +3,4 @@
 resp = client.chat.completions.create(
-    model="gpt-4o",
+    model="gpt-6-luna",
+    reasoning_effort="none",
     messages=messages,`;

export default function DesignSystem() {
  const today = todayUtc();
  const gpt4o = getEvent("openai-2027-01-14-gpt-4o");
  const tts = getEvent("openai-2027-01-06-tts-1");
  return (
    <div className={`container ${styles.page}`}>
      <section className={styles.block}>
        <h1>Design system</h1>
        <p className="muted prose">
          Tokens live in app/globals.css. Components live in components/ui. Use them instead of new colours, sizes or spacing.
        </p>
      </section>

      <section className={styles.block} aria-labelledby="type">
        <h2 id="type">Type</h2>
        <div className={styles.scale}>
          <p className={styles.serif} style={{ fontSize: "var(--text-display)", lineHeight: 1 }}>
            14
          </p>
          <p className={styles.serif} style={{ fontSize: "var(--text-3xl)" }}>
            Know your break date. Fix it first.
          </p>
          <p className={styles.serif} style={{ fontSize: "var(--text-2xl)" }}>
            Next break dates
          </p>
          <p style={{ fontSize: "var(--text-lg)", fontWeight: 600 }}>Findings in src/chat.py</p>
          <p>Body text is the system sans at 16px with 1.6 leading, kept to 65 characters a line.</p>
          <p className="muted" style={{ fontSize: "var(--text-sm)" }}>
            Muted small text for hints and captions.
          </p>
          <p>
            Inline code: <code>npx breakdate check</code>
          </p>
        </div>
      </section>

      <section className={styles.block} aria-labelledby="color">
        <h2 id="color">Colour</h2>
        <div className={styles.swatches}>
          {COLORS.map((c) => (
            <div key={c} className={styles.swatch}>
              <span className={styles.chip} style={{ background: `var(--color-${c})` }} />
              <code>--color-{c}</code>
            </div>
          ))}
        </div>
      </section>

      <section className={styles.block} aria-labelledby="buttons">
        <h2 id="buttons">Buttons</h2>
        <div className={styles.row}>
          <Button>Check repo</Button>
          <Button variant="secondary">Prepare fix</Button>
          <Button variant="ghost">Show manual steps</Button>
          <Button variant="danger">Delete project</Button>
          <Button busy>Checking...</Button>
          <Button disabled>Disabled</Button>
          <ButtonLink href="/pricing" size="sm" variant="secondary">
            See pricing
          </ButtonLink>
        </div>
      </section>

      <section className={styles.block} aria-labelledby="badges">
        <h2 id="badges">Badges</h2>
        <div className={styles.row}>
          <SeverityBadge severity="breaks" />
          <SeverityBadge severity="changes" />
          <SeverityBadge severity="info" />
          <SeverityBadge severity="safe" />
          <Badge tone="accent">Fixable</Badge>
          <ConfidenceBadge confidence="official" />
          <ConfidenceBadge confidence="tracker" />
        </div>
      </section>

      <section className={styles.block} aria-labelledby="countdown">
        <h2 id="countdown">Countdown</h2>
        <div className={styles.row} style={{ alignItems: "flex-start" }}>
          {gpt4o && (
            <Countdown variant="leaf" date={gpt4o.date} today={today} caption={gpt4o.title} confidence={gpt4o.confidence} sourceUrl={gpt4o.sources[0]?.url} />
          )}
          {tts && <Countdown variant="leaf" date={tts.date} today={today} />}
        </div>
        {gpt4o && (
          <p>
            Inline: <Countdown date={gpt4o.date} today={today} />
          </p>
        )}
      </section>

      <section className={styles.block} aria-labelledby="callouts">
        <h2 id="callouts">Callouts</h2>
        <div className={styles.grid}>
          <Callout title="Reported, check vendor">This date comes from a community list, not the vendor&apos;s own page.</Callout>
          <Callout tone="warning" title="3 lines need a manual step">Breakdate cannot set reasoning effort in .env files.</Callout>
          <Callout tone="danger" role="alert" title="We could not read that repo.">
            Check that it is public and the name is owner/name.
          </Callout>
          <Callout tone="success" title="No breaking lines found">Example text: every file in the repo was checked.</Callout>
        </div>
      </section>

      <section className={styles.block} aria-labelledby="table">
        <h2 id="table">Table</h2>
        <Table caption="Example findings">
          <thead>
            <tr>
              <Th>File</Th>
              <Th>Model</Th>
              <Th>Severity</Th>
              <Th numeric>Line</Th>
            </tr>
          </thead>
          <tbody>
            <tr>
              <Td>
                <code>src/chat.py</code>
              </Td>
              <Td>gpt-4o</Td>
              <Td>
                <SeverityBadge severity="breaks" />
              </Td>
              <Td numeric>12</Td>
            </tr>
            <tr>
              <Td>
                <code>.env.example</code>
              </Td>
              <Td>gpt-4o-mini</Td>
              <Td>
                <SeverityBadge severity="breaks" />
              </Td>
              <Td numeric>3</Td>
            </tr>
          </tbody>
        </Table>
      </section>

      <section className={styles.block} aria-labelledby="code">
        <h2 id="code">Code</h2>
        <CodeBlock code="npx breakdate check" />
        <CodeBlock code={DIFF} label="app.py" diff />
      </section>

      <section className={styles.block} aria-labelledby="fields">
        <h2 id="fields">Fields</h2>
        <div className={styles.grid}>
          <TextField id="ds-repo" label="Public GitHub repository" hint="owner/name or a github.com link" placeholder="lumooo-labs/breakdate" />
          <TextField id="ds-email" label="Email" type="email" error="Enter an email address like name@example.com." defaultValue="name@" />
          <TextField id="ds-client" label="Client name" optional />
          <Field id="ds-plan" label="Plan" hint="Change it any time.">
            <Select id="ds-plan" aria-describedby={describedBy("ds-plan", { hint: true })} defaultValue="care">
              <option value="care">Care</option>
              <option value="agency">Agency</option>
            </Select>
          </Field>
        </div>
      </section>

      <section className={styles.block} aria-labelledby="cards">
        <h2 id="cards">Card and empty state</h2>
        <div className={styles.grid}>
          <Card title="example/support-bot" description="Last checked today" actions={<Button size="sm" variant="secondary">Check now</Button>}>
            <p>Example text: breaking lines and how many are fixable.</p>
          </Card>
          <EmptyState title="No projects yet" action={<ButtonLink href="/app">Add a repo</ButtonLink>}>
            Add a repo to see its break dates here. The free plan covers 3 public repos.
          </EmptyState>
        </div>
      </section>
    </div>
  );
}
