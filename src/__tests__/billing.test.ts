import { checkBillingWiring, type createFakeStripe } from "@kornorg/billing/testing";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { POST } from "@/app/api/webhooks/stripe/route";
import { db } from "@/db";
import { user } from "@/db/schema";
import { billing } from "@/lib/billing";
import { deleteStripeCustomerFor } from "@/lib/stripe/customer";

// The app's own billing, webhook route and deletion hook, over PGlite and a fake Stripe.
const fake = vi.hoisted(async () => {
	process.env.SKIP_ENV_VALIDATION = "1";
	return (await import("@kornorg/billing/testing")).createFakeStripe();
});
vi.mock("@/db", async () => ({ db: await (await import("@/db/test-db")).createTestDb() }));
vi.mock("@/lib/billing", async (original) => {
	const { makeBilling } = await original<typeof import("@/lib/billing")>();
	const { stripe, webhookSecret } = await fake;
	return {
		makeBilling,
		billing: makeBilling({ stripe, webhookSecret, plans: { pro: ["price_test"] } }),
	};
});

describe("@kornorg/billing", () => {
	beforeAll(async () => {
		await db.insert(user).values({ id: "owner", name: "Owner", email: "owner@example.test" });
	});

	it("is wired to the webhook route and to account deletion", async () => {
		await checkBillingWiring({
			fake: (await fake) as ReturnType<typeof createFakeStripe>,
			billing,
			ownerId: "owner",
			priceId: "price_test",
			webhook: POST,
			deleteAccount: deleteStripeCustomerFor,
		});
		expect((await fake).subscriptions.size).toBe(1);
	});
});
