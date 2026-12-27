import { beforeEach, describe, expect, it, vi } from "vitest";
import type { AppContext } from "@/operations/scope";
import { startCheckout } from "./operations";

const env = vi.hoisted(() => ({
	REQUIRE_TWO_FACTOR: false,
	NEXT_PUBLIC_APP_URL: "http://localhost:3000",
	NEXT_PUBLIC_STRIPE_PRICE_ID: "price_configured",
}));
const create = vi.hoisted(() => vi.fn(async () => ({ url: "https://checkout.example/1" })));
vi.mock("@/env", () => ({ env }));
vi.mock("./client", () => ({
	isBillingEnabled: true,
	getStripe: () => ({ checkout: { sessions: { create } } }),
}));
vi.mock("./customer", () => ({ getOrCreateStripeCustomer: async () => "cus_1" }));

const context: AppContext = {
	actor: { userId: "u1", via: "cli", credentialId: "d1" },
	user: { id: "u1", name: "Ada", email: "ada@example.com", role: "user", twoFactorEnabled: false },
};

describe("billing.startCheckout", () => {
	beforeEach(() => create.mockClear());

	it("sells a plan by name, at its configured price", async () => {
		for (const input of [{}, { plan: "pro" as const }]) {
			expect(await startCheckout.run(context, input)).toEqual({
				url: "https://checkout.example/1",
			});
			expect(create).toHaveBeenLastCalledWith(
				expect.objectContaining({
					customer: "cus_1",
					line_items: [{ price: "price_configured", quantity: 1 }],
				}),
			);
		}
	});

	it("refuses a plan the app doesn't have", async () => {
		await expect(startCheckout.run(context, { plan: "gold" as "pro" })).rejects.toMatchObject({
			code: "invalid",
			issues: [{ path: "plan" }],
		});
		expect(create).not.toHaveBeenCalled();
	});
});
