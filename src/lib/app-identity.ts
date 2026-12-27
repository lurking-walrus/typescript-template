/**
 * This app's names. scripts/rename-app.sh rewrites them; check them if you rename by hand.
 */

/** Shown at the top of the app's email. */
export const APP_TITLE = "TypeScript Template";

/**
 * The app's name on its Stripe customers, so apps sharing one Stripe account never touch each
 * other's. Never change it once the app has customers.
 */
export const BILLING_APP = "typescript-template";

/**
 * True only if this app has its Stripe account to itself and made customers before it used
 * `@kornorg/billing`: deleting an account then also deletes a customer that carries the
 * account's id and no app name. A new app has none, so it stays false.
 */
export const OWNS_UNTAGGED_CUSTOMERS = false;
