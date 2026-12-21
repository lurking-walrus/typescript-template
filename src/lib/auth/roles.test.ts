import { describe, expect, it, vi } from "vitest";
import { hasRole, isRole, ROLES, roleOf } from "./roles";

const state = vi.hoisted(() => ({
	user: null as null | { id: string; role?: string; twoFactorEnabled?: boolean },
}));

vi.mock("@/env", () => ({ env: { REQUIRE_TWO_FACTOR: false } }));
vi.mock("next/headers", () => ({ headers: async () => new Headers() }));
vi.mock("next/navigation", () => ({
	redirect: (url: string) => {
		throw new Error(`REDIRECT ${url}`);
	},
	notFound: () => {
		throw new Error("NOT_FOUND");
	},
}));
vi.mock("@/lib/auth", () => ({
	auth: {
		api: {
			getSession: async () =>
				state.user ? { user: state.user, session: { createdAt: new Date() } } : null,
		},
	},
	twoFactorRequired: false,
}));

describe("roles (ADR-0031)", () => {
	it("reads only a known role, and anything else grants nothing", () => {
		expect(roleOf({ role: "admin" })).toBe("admin");
		expect(roleOf({ role: "Admin" })).toBe("user");
		expect(roleOf({ role: "root" })).toBe("user");
		expect(roleOf({})).toBe("user");
		expect(roleOf(null)).toBe("user");
		expect(hasRole({ role: "admin" }, "admin")).toBe(true);
		expect(hasRole({ role: "user" }, "admin")).toBe(false);
		expect(hasRole(null, "user")).toBe(false);
		expect(isRole("admin")).toBe(true);
		expect(isRole(1)).toBe(false);
	});

	it("matches the roles the user:role script accepts", async () => {
		const script = "../../../scripts/user-role.mts";
		const { ROLES: scriptRoles } = (await import(script)) as { ROLES: readonly string[] };
		expect([...scriptRoles]).toEqual([...ROLES]);
	});

	it("requireRole sends strangers to sign-in and answers everyone else without the role with a 404", async () => {
		const { requireRole } = await import("./session");
		state.user = null;
		await expect(requireRole("admin", { next: "/admin" })).rejects.toThrow(
			"REDIRECT /sign-in?next=%2Fadmin",
		);
		state.user = { id: "u1", role: "user" };
		await expect(requireRole("admin")).rejects.toThrow("NOT_FOUND");
		state.user = { id: "u1", role: "admin" };
		await expect(requireRole("admin")).resolves.toMatchObject({ id: "u1" });
	});

	it("adminActionClient refuses an action to anyone but an admin", async () => {
		const { adminActionClient } = await import("@/lib/safe-action");
		const { z } = await import("zod/v4");
		const action = adminActionClient
			.schema(z.object({}))
			.action(async ({ ctx }) => ({ id: ctx.user.id }));
		state.user = { id: "u1", role: "user" };
		expect((await action({})).serverError).toBeTruthy();
		state.user = { id: "u1", role: "admin" };
		expect((await action({})).data).toEqual({ id: "u1" });
	});
});
