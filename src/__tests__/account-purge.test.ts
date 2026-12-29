import { AccountDeletionBlockedError } from "@kornorg/auth";
import { createTestDb, defineAccountPurgeSuite } from "@kornorg/auth/testing";
import { describe, expect, it, vi } from "vitest";
import * as schema from "@/db/schema";
import { deleteAccountData } from "@/lib/auth-options";

/**
 * Account deletion (ADR-0031): every table either cascades from `user` or is named here with a
 * reason, and deleting a seeded account leaves no row naming it.
 */

const state = vi.hoisted(() => ({ db: undefined as unknown, stripeDown: false }));
vi.mock("@/db", () => ({
	get db() {
		return state.db;
	},
}));
vi.mock("@/env", () => ({ env: { NODE_ENV: "test" } }));
vi.mock("@/lib/email", () => ({ sendEmail: async () => {} }));
vi.mock("@/lib/stripe/client", () => ({ isBillingEnabled: true }));
vi.mock("@/lib/stripe/customer", () => ({
	deleteStripeCustomerFor: async () => {
		if (state.stripeDown) throw new Error("stripe is down");
	},
}));

defineAccountPurgeSuite({
	schema,
	explicitlyPurged: {
		support_request:
			"Support messages may come from signed-out visitors, so they carry an email, not a user id. Rows from the account's email go; the support inbox keeps its own copy of what was emailed.",
	},
	notUserData: {
		stripe_event:
			"Stripe events already handled: event id, type and timings, and in `context` the status and price id a subscription had before the event. No user or customer id.",
	},
	deletion: {
		createDb: async () => {
			const db = await createTestDb({ schema, migrationsFolder: "drizzle" });
			state.db = db;
			return db;
		},
		seed: async (db, account) => {
			await db.insert(schema.supportRequest).values({
				name: "Someone",
				email: account.email,
				category: "other",
				message: "Hello",
				ipHash: "x",
			});
		},
		deleteAccountData,
	},
});

describe("deleting an account with billing on", () => {
	it("stops before anything is deleted when the subscription can't be cancelled", async () => {
		state.stripeDown = true;
		await expect(deleteAccountData({ id: "u1", email: "a@example.com" })).rejects.toThrow(
			AccountDeletionBlockedError,
		);
		state.stripeDown = false;
	});
});
