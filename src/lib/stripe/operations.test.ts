import { AlreadySubscribedError, NoCustomerError } from "@kornorg/billing";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { AppContext } from "@/operations/scope";
import { openBillingPortal, startCheckout } from "./operations";

const env = vi.hoisted(() => ({
	REQUIRE_TWO_FACTOR: false,
	NEXT_PUBLIC_APP_URL: "http://localhost:3000",
	NEXT_PUBLIC_STRIPE_PRICE_ID: "price_configured",
}));
const billing = vi.hoisted(() => ({
	enabled: true,
	createCheckoutSession: vi.fn(async () => ({ id: "cs_1", url: "https://checkout.example/1" })),
	createPortalSession: vi.fn(async () => ({ url: "https://portal.example/1" })),
}));
vi.mock("@/env", () => ({ env }));
vi.mock("@/lib/billing", () => ({ billing }));

const context: AppContext = {
	actor: { userId: "u1", via: "cli", credentialId: "d1" },
	user: { id: "u1", name: "Ada", email: "ada@example.com", role: "user", twoFactorEnabled: false },
};

describe("billing.startCheckout", () => {
	beforeEach(() => vi.clearAllMocks());

	it("sells a plan by name, at its configured price, to the caller", async () => {
		for (const input of [{}, { plan: "pro" as const }]) {
			expect(await startCheckout.run(context, input)).toEqual({
				url: "https://checkout.example/1",
			});
			expect(billing.createCheckoutSession).toHaveBeenLastCalledWith(
				expect.objectContaining({
					owner: { id: "u1", email: "ada@example.com", name: "Ada" },
					priceId: "price_configured",
				}),
			);
		}
	});

	it("refuses a plan the app doesn't have", async () => {
		await expect(startCheckout.run(context, { plan: "gold" as "pro" })).rejects.toMatchObject({
			code: "invalid",
			issues: [{ path: "plan" }],
		});
		expect(billing.createCheckoutSession).not.toHaveBeenCalled();
	});

	it("says why when the package refuses", async () => {
		billing.createCheckoutSession.mockRejectedValueOnce(new AlreadySubscribedError());
		await expect(startCheckout.run(context, {})).rejects.toMatchObject({
			code: "conflict",
			message: new AlreadySubscribedError().message,
		});
		billing.createPortalSession.mockRejectedValueOnce(new NoCustomerError());
		await expect(openBillingPortal.run(context, {})).rejects.toMatchObject({ code: "conflict" });
	});
});
