// Inline result and error messages for dashboard pages, from ?error= and ?notice= codes.
// Only fixed texts from lib/dashboard/messages.ts are shown; unknown codes show nothing.
// Errors are inline (role="alert"), never toasts. `children` adds detail under an error
// (for example the upgrade path). Owner: web-dashboard.
import type { ReactNode } from "react";
import { Callout } from "@/components/ui/Callout";
import { errorMessage, noticeMessage } from "@/lib/dashboard/messages";
import styles from "./dashboard.module.css";

type Params = Record<string, string | string[] | undefined>;

export function PageMessages({ params, children }: { params: Params; children?: ReactNode }) {
  const error = errorMessage(params.error);
  const notice = noticeMessage(params.notice);
  const pr = typeof params.pr === "string" && /^\d{1,9}$/.test(params.pr) ? params.pr : null;
  if (!error && !notice) return null;
  return (
    <div className={styles.messages}>
      {error && (
        <Callout tone="danger" role="alert" title="That did not work.">
          <p>{error}</p>
          {children}
        </Callout>
      )}
      {notice && (
        <Callout tone="success" role="status">
          <p>
            {notice}
            {params.notice === "pr-opened" && pr ? ` It is number ${pr}, listed below.` : null}
          </p>
        </Callout>
      )}
    </div>
  );
}
