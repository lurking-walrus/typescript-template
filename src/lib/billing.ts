import { type CreateBillingOptions, createBilling } from "@kornorg/billing";
import { db } from "@/db";
import { customer, stripeEvent, subscription } from "@/db/schema";
import { env } from "@/env";
import { BILLING_APP, OWNS_UNTAGGED_CUSTOMERS } from "@/lib/app-identity";
import { PLAN_NAMES, priceOf } from "@/lib/stripe/plans";

/** This app's billing (`@kornorg/billing`, ADR-0013). Inert until `STRIPE_SECRET_KEY` is set. */
export function makeBilling(overrides: Partial<CreateBillingOptions> = {}) {
	return createBilling({
		db,
		tables: { customer, subscription, stripeEvent },
		app: BILLING_APP,
		ownsUntaggedCustomers: OWNS_UNTAGGED_CUSTOMERS,
		secretKey: env.STRIPE_SECRET_KEY,
		webhookSecret: env.STRIPE_WEBHOOK_SIGNING_SECRET,
		plans: Object.fromEntries(PLAN_NAMES.map((name) => [name, [priceOf(name)]])),
		...overrides,
	});
}

export const billing = makeBilling();
