// Email templates. Owner: web-alerts. Each returns { subject, text, html }.
export { confirmEmail, type ConfirmEmailInput } from "./confirm";
export { repoAlertEmail, type RepoAlertInput } from "./repo-alert";
export { digestEmail, digestSubject } from "./digest";
export { escapeHtml, httpUrl, renderEmail, renderHtml, renderText, type Block, type Inline, type RenderedEmail } from "./render";
