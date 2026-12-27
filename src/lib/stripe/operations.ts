import { z } from "zod/v4";
import { env } from "@/env";
import { OperationError } from "@/lib/operations";
import { type AppContext, defineOperation } from "@/operations/scope";
import { getStripe, isBillingEnabled } from "./client";
import { getOrCreateStripeCustomer } from "./customer";

const urlOutput = z.object({ url: z.string() });

function requireBilling() {
	if (!isBillingEnabled) throw new OperationError("unavailable", "Billing is not configured.");
	return getStripe();
}

const customerFor = ({ user }: AppContext) =>
	getOrCreateStripeCustomer({ userId: user.id, email: user.email, name: user.name });

/** Falls back to NEXT_PUBLIC_STRIPE_PRICE_ID when no price is passed. */
export const startCheckout = defineOperation({
	name: "billing.startCheckout",
	description:
		"Start a subscription checkout and return the URL where the user pays. Nothing is charged until they finish there.",
	role: "user",
	effect: "write",
	http: { method: "POST", path: "/billing/checkout" },
	input: z.object({ priceId: z.string().optional() }),
	output: urlOutput,
	async run(context, input) {
		const stripe = requireBilling();
		const priceId = input.priceId ?? env.NEXT_PUBLIC_STRIPE_PRICE_ID;
		if (!priceId) throw new OperationError("unavailable", "No Stripe price configured.");
		const session = await stripe.checkout.sessions.create({
			mode: "subscription",
			customer: await customerFor(context),
			line_items: [{ price: priceId, quantity: 1 }],
			success_url: `${env.NEXT_PUBLIC_APP_URL}/dashboard?checkout=success`,
			cancel_url: `${env.NEXT_PUBLIC_APP_URL}/dashboard?checkout=cancelled`,
			allow_promotion_codes: true,
		});
		if (!session.url) throw new Error("Stripe did not return a checkout URL.");
		return { url: session.url };
	},
});

export const openBillingPortal = defineOperation({
	name: "billing.openPortal",
	description:
		"Return a short-lived URL to the billing portal, where the user can change or cancel their subscription.",
	role: "user",
	effect: "write",
	http: { method: "POST", path: "/billing/portal" },
	input: z.object({}),
	output: urlOutput,
	async run(context) {
		const stripe = requireBilling();
		const session = await stripe.billingPortal.sessions.create({
			customer: await customerFor(context),
			return_url: `${env.NEXT_PUBLIC_APP_URL}/dashboard`,
		});
		return { url: session.url };
	},
});
