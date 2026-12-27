import { describe, expect, it, vi } from "vitest";
import { z } from "zod/v4";
import { NotOwnedError } from "@/lib/auth/ownership";
import { type AppContext, defineOperation } from "./scope";

const settings = vi.hoisted(() => ({ REQUIRE_TWO_FACTOR: true }));
vi.mock("@/env", () => ({ env: settings }));

const operation = (role: "user" | "admin", run = async () => ({})) =>
	defineOperation({
		name: "test.run",
		description: "Only used by this test.",
		role,
		effect: "write",
		input: z.object({}),
		output: z.object({}),
		run,
	});

const as = (role: string, twoFactorEnabled = true): AppContext => ({
	actor: { userId: "u", via: "web", credentialId: "s" },
	user: { id: "u", name: "U", email: "u@example.com", role, twoFactorEnabled },
});

describe("the account scope", () => {
	it("lets any signed-in account run a user operation, and only admins an admin one", async () => {
		await expect(operation("user").run(as("user"), {})).resolves.toEqual({});
		await expect(operation("user").run(as("admin"), {})).resolves.toEqual({});
		await expect(operation("admin").run(as("admin"), {})).resolves.toEqual({});
		for (const role of ["user", "", "Admin"]) {
			await expect(operation("admin").run(as(role), {})).rejects.toMatchObject({
				code: "forbidden",
			});
		}
	});

	it("refuses an account that still has to set up two-factor, while it is required", async () => {
		await expect(operation("user").run(as("user", false), {})).rejects.toMatchObject({
			code: "two_factor_required",
			status: 403,
		});
		settings.REQUIRE_TWO_FACTOR = false;
		await expect(operation("user").run(as("user", false), {})).resolves.toEqual({});
		settings.REQUIRE_TWO_FACTOR = true;
	});

	it("turns an id that isn't yours into not found", async () => {
		const run = async () => {
			throw new NotOwnedError("Folder not found");
		};
		await expect(operation("user", run).run(as("user"), {})).rejects.toMatchObject({
			code: "not_found",
			message: "Folder not found.",
		});
	});
});
