import { describe, expect, it, vi } from "vitest";
import { z } from "zod/v4";

const state = vi.hoisted(() => ({
	user: null as null | { id: string; role: string; twoFactorEnabled: boolean },
}));
vi.mock("@/env", () => ({ env: { REQUIRE_TWO_FACTOR: true } }));
vi.mock("@/lib/auth/session", () => ({
	getSession: async () => (state.user ? { user: state.user } : null),
}));

const { adminActionClient } = await import("./safe-action");
const action = adminActionClient
	.schema(z.object({}))
	.action(async ({ ctx }) => ({ id: ctx.user.id }));

describe("adminActionClient (ADR-0031)", () => {
	it("runs for an admin with two-factor, and for nobody else", async () => {
		for (const user of [
			null,
			{ id: "u1", role: "user", twoFactorEnabled: true },
			{ id: "u1", role: "admin", twoFactorEnabled: false },
		]) {
			state.user = user;
			expect((await action({})).serverError).toBeTruthy();
		}
		state.user = { id: "u1", role: "admin", twoFactorEnabled: true };
		expect((await action({})).data).toEqual({ id: "u1" });
	});
});
