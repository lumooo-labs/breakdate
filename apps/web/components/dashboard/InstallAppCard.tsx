// The "install the GitHub App" step: what it asks for and why. Owner: web-dashboard.
import { ButtonLink } from "@/components/ui/Button";
import { Callout } from "@/components/ui/Callout";
import { Card } from "@/components/ui/Card";
import { PLANS } from "@/lib/site";
import styles from "./dashboard.module.css";

export const APP_PERMISSIONS = [
  {
    name: "Metadata",
    level: "Read",
    why: "GitHub requires it for every app. It lets Breakdate see the names of the repos you pick.",
  },
  {
    name: "Contents",
    level: "Read and write",
    why: "Read, to download and scan the code. Write, only to create a new branch named breakdate/fix-... when you click Open pull request. Breakdate never pushes to your default branch.",
  },
  {
    name: "Pull requests",
    level: "Read and write",
    why: "To open the fix pull request after you click the button, and to see when it is merged or closed.",
  },
] as const;

export function InstallAppCard({ installUrl, hasInstallations }: { installUrl: string | null; hasInstallations: boolean }) {
  return (
    <Card
      title={hasInstallations ? "Add another GitHub account" : "Step 1: install the Breakdate GitHub App"}
      description="You choose which repos it can see. You can change that or remove the app at any time in your GitHub settings."
    >
      <div className={styles.sticky}>
        <ol className={styles.steps}>
          <li>Install the app on your GitHub account or an organisation you manage.</li>
          <li>Pick &quot;Only select repositories&quot; and choose the repos to watch, or allow all.</li>
          <li>GitHub sends you back here, and the repos appear in Add project.</li>
        </ol>
        <dl className={styles.perms} aria-label="Permissions the app asks for">
          {APP_PERMISSIONS.map((p) => (
            <div key={p.name}>
              <dt>
                {p.name}
                <span className={styles.permLevel}>{p.level}</span>
              </dt>
              <dd>{p.why}</dd>
            </div>
          ))}
        </dl>
        <p className="muted">
          Installing on a client&apos;s organisation and not an owner there? Organisation members can ask for the install on GitHub, and an owner approves it.
          Write access is used only when you click Open pull request. You can also download each fix as a .patch file and apply it yourself.
        </p>
        <p className="muted">
          The free plan watches up to {PLANS.free.projects} public repos. Breakdate stores scan results, not your code.
        </p>
        {installUrl ? (
          <div className={styles.actions}>
            <ButtonLink href={installUrl} external>
              Install on GitHub
            </ButtonLink>
            <ButtonLink href="/api/github/setup" variant="ghost">
              I already installed it
            </ButtonLink>
          </div>
        ) : (
          <Callout tone="warning" title="The GitHub App is not set up on this server yet.">
            <p>The owner needs to set GITHUB_APP_SLUG and the other GitHub App settings. The checker and the open source tools work without it.</p>
          </Callout>
        )}
      </div>
    </Card>
  );
}
