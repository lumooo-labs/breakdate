// Form field names shared by the billing forms and /api/billing/checkout. Owner: web-billing-reports.
// No server-only import: components use these too.

/**
 * A buyer sends full_price=1 to go on at the normal Care price after being told the founding seats
 * are gone. Without it, checkout stops instead of charging $29 where a page showed $19.
 */
export const FULL_PRICE_FIELD = "full_price";
