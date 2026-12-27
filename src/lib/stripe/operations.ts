import { AlreadySubscribedError, NoCustomerError } from "@kornorg/billing";
import { OperationError } from "@kornorg/operations";
import { z } from "zod/v4";
import { env } from "@/env";
import { billing } from "@/lib/billing";
import { defineOperation } from "@/operations/scope";
import { PLAN_NAMES, priceOf } from "./plans";

const urlOutput = z.object({ url: z.string() });

function requireBilling() {
	if (!billing.enabled) throw new OperationError("unavailable", "Billing is not configured.");
}

/** The package's refusals that a person can act on. */
function refused(error: unknown): never {
	if (error instanceof AlreadySubscribedError || error instanceof NoCustomerError) {
		throw new OperationError("conflict", error.message);
	}
	throw error;
}

export const startCheckout = defineOperation({
	name: "billing.startCheckout",
	description:
		"Start a subscription checkout and return the URL where the user pays. Nothing is charged until they finish there.",
	role: "user",
	effect: "write",
	http: { method: "POST", path: "/billing/checkout" },
	input: z.object({
		plan: z.enum(PLAN_NAMES).default("pro").describe("Which plan to subscribe to."),
	}),
	output: urlOutput,
	async run({ user }, input) {
		requireBilling();
		const price = priceOf(input.plan);
		if (!price) throw new OperationError("unavailable", "No Stripe price configured.");
		const { url } = await billing
			.createCheckoutSession({
				owner: { id: user.id, email: user.email, name: user.name },
				priceId: price,
				successUrl: `${env.NEXT_PUBLIC_APP_URL}/dashboard?checkout=success`,
				cancelUrl: `${env.NEXT_PUBLIC_APP_URL}/dashboard?checkout=cancelled`,
				params: { allow_promotion_codes: true },
			})
			.catch(refused);
		return { url };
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
	async run({ user }) {
		requireBilling();
		return billing
			.createPortalSession({ ownerId: user.id, returnUrl: `${env.NEXT_PUBLIC_APP_URL}/dashboard` })
			.catch(refused);
	},
});
