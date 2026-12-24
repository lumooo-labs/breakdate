// Free email alerts. Owner: web-alerts.
//
//   subscribe(fields)                 sign-up with double opt-in (POST /api/alerts/subscribe)
//   findConfirm / confirmByToken      the link in the confirm email (/alerts/confirm?token=), POST to confirm
//   findUnsubscribe / unsubscribeByToken   the link in every alert (/alerts/unsubscribe?token=)
//   runAlertsCron()                   the daily job (GET /api/cron/alerts)
export { subscribe, watchTargets, CONFIRM_VALID_DAYS, type SubscribeOutcome } from "./subscribe";
export { confirmByToken, findConfirm, type ConfirmInfo, type ConfirmResult } from "./confirm";
export { findUnsubscribe, unsubscribeByToken, type UnsubscribeInfo } from "./unsubscribe";
export { runAlertsCron, pruneAlerts, type AlertsCronOptions, type AlertsCronSummary } from "./cron";
export { buildDigest, mondayOf, type Digest } from "./digest";
export { summarizeScan, findingKeys, type ScanSummary, type AlertGroup } from "./scan-summary";
export { ALERT_THRESHOLDS, dueThreshold, thresholdFor } from "./thresholds";
export { normalizeEmail, normalizeRepo, parseSubscribeFields, HONEYPOT_FIELD } from "./validate";
export { SUBSCRIBE_OK, SUBSCRIBE_ERRORS, subscribeErrorMessage } from "./messages";
