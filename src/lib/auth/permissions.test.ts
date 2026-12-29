import { describe, expect, it } from "vitest";
import {
	can,
	ORG_ROLES,
	ORGANIZATIONS_ENABLED,
	type OrgRole,
	PERMISSIONS,
	type Permission,
} from "./permissions";

const user = { id: "u1" };
const permissions = Object.keys(PERMISSIONS) as Permission[];
const granted = (role: string) =>
	permissions.filter((p) =>
		can(user, p, { organizations: true, membership: { userId: user.id, role } }),
	);

describe("can() (ADR-0035)", () => {
	it("is off in the template: an account is one person, who owns it", () => {
		expect(ORGANIZATIONS_ENABLED).toBe(false);
		for (const permission of permissions) expect(can(user, permission)).toBe(true);
	});

	it("grants a signed-out visitor nothing, on or off", () => {
		for (const organizations of [false, true]) {
			expect(can(null, "data:read", { organizations })).toBe(false);
			expect(can(undefined, "data:read", { organizations })).toBe(false);
		}
	});

	it("grants each role what the map says", () => {
		const expected: Record<OrgRole, Permission[]> = {
			owner: permissions,
			admin: ["data:read", "data:write", "members:manage"],
			member: ["data:read", "data:write"],
		};
		for (const role of ORG_ROLES) expect(granted(role)).toEqual(expected[role]);
	});

	it("grants nothing without a membership of one's own", () => {
		expect(can(user, "data:read", { organizations: true })).toBe(false);
		expect(can(user, "data:read", { organizations: true, membership: null })).toBe(false);
		expect(
			can(user, "data:read", {
				organizations: true,
				membership: { userId: "someone-else", role: "owner" },
			}),
		).toBe(false);
	});

	it("grants nothing for an unknown role, and the app-wide admin role is not one", () => {
		for (const role of ["", "superuser", "Owner", "user"]) expect(granted(role)).toEqual([]);
		const appAdmin = { id: user.id, role: "admin" };
		expect(can(appAdmin, "data:read", { organizations: true })).toBe(false);
	});

	it("adds up several roles stored together", () => {
		expect(granted("member,admin")).toEqual(["data:read", "data:write", "members:manage"]);
	});

	it("grants nothing for a permission that isn't in the map", () => {
		for (const unknown of ["billing:steal", "toString"] as string[] as Permission[]) {
			expect(can(user, unknown)).toBe(false);
		}
	});
});
