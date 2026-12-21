import { db } from "@/db";
import { customer } from "@/db/schema";
import { ownedBy } from "@/lib/auth/ownership";
import { getStripe } from "./client";

/**
 * Return the Stripe customer id for a user, creating the Stripe customer (and
 * our local `customer` row) on first use.
 */
export async function getOrCreateStripeCustomer(params: {
	userId: string;
	email: string;
	name?: string | null;
}): Promise<string> {
	const existing = await db
		.select({ stripeCustomerId: customer.stripeCustomerId })
		.from(customer)
		.where(ownedBy(customer.userId, params.userId))
		.limit(1);
	if (existing[0]) return existing[0].stripeCustomerId;

	const stripe = getStripe();
	const created = await stripe.customers.create({
		email: params.email,
		name: params.name ?? undefined,
		metadata: { userId: params.userId },
	});

	await db
		.insert(customer)
		.values({ userId: params.userId, stripeCustomerId: created.id })
		.onConflictDoNothing();

	return created.id;
}

/**
 * Before an account is deleted (ADR-0031): deletes the user's Stripe customer, which cancels
 * every subscription at once so nobody is billed for an account that is gone. A customer
 * Stripe no longer has counts as done. Billing off, or no customer yet: nothing to do.
 * Throws if Stripe refuses, so the account is not deleted while it can still be charged.
 */
export async function deleteStripeCustomerFor(userId: string): Promise<void> {
	const [row] = await db
		.select({ stripeCustomerId: customer.stripeCustomerId })
		.from(customer)
		.where(ownedBy(customer.userId, userId))
		.limit(1);
	if (!row) return;
	try {
		await getStripe().customers.del(row.stripeCustomerId);
	} catch (err) {
		if ((err as { code?: string }).code === "resource_missing") return;
		throw err;
	}
}
