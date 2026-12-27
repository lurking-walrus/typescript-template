import { billing } from "@/lib/billing";

/**
 * For src/lib/auth.ts, before an account is deleted (ADR-0031): cancels every subscription and
 * deletes the Stripe customer. Throws if it can't, so the account is kept.
 */
export const deleteStripeCustomerFor = (userId: string): Promise<void> =>
	billing.deleteCustomer(userId);
