import { afterEach, describe, expect, it, vi } from "vitest";
import {
	applySupportGroupSettings,
	GROUPS_SETTINGS_SCOPE,
	getDelegatedAccessToken,
	SUPPORT_GROUP_SETTINGS,
} from "../../scripts/create-support-group";

describe("create-support-group settings", () => {
	it("opens posting to outside senders and keeps the archive and membership private", () => {
		expect(SUPPORT_GROUP_SETTINGS).toEqual({
			whoCanPostMessage: "ANYONE_CAN_POST",
			whoCanViewGroup: "ALL_MEMBERS_CAN_VIEW",
			whoCanViewMembership: "ALL_MEMBERS_CAN_VIEW",
			allowExternalMembers: "false",
		});
		expect(GROUPS_SETTINGS_SCOPE).toBe("https://www.googleapis.com/auth/apps.groups.settings");
	});

	it("PATCHes the Groups Settings API for the group", async () => {
		const fetchImpl = vi.fn(async () => new Response("{}", { status: 200 }));
		await applySupportGroupSettings(
			"tok",
			"support@example.com",
			fetchImpl as unknown as typeof fetch,
		);

		expect(fetchImpl).toHaveBeenCalledTimes(1);
		const [url, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit];
		expect(url).toBe("https://www.googleapis.com/groups/v1/groups/support%40example.com?alt=json");
		expect(init.method).toBe("PATCH");
		expect((init.headers as Record<string, string>).Authorization).toBe("Bearer tok");
		expect(JSON.parse(init.body as string)).toEqual(SUPPORT_GROUP_SETTINGS);
	});

	it("fails with the manual fix when the API rejects the change", async () => {
		const fetchImpl = vi.fn(async () => new Response("forbidden", { status: 403 }));
		await expect(
			applySupportGroupSettings("tok", "support@example.com", fetchImpl as unknown as typeof fetch),
		).rejects.toThrow(/Who can post → add External/);
	});
});

describe("auth_mode own-role (#668)", () => {
	afterEach(() => {
		vi.unstubAllEnvs();
	});

	it("returns the workflow-minted token and impersonates nobody", async () => {
		vi.stubEnv("WORKSPACE_AUTH_MODE", "own-role");
		vi.stubEnv("WORKSPACE_ACCESS_TOKEN", "own-token");
		const fetchSpy = vi.spyOn(globalThis, "fetch");
		await expect(
			getDelegatedAccessToken("sa@example.com", "admin@example.com", "scope"),
		).resolves.toBe("own-token");
		expect(fetchSpy).not.toHaveBeenCalled();
		fetchSpy.mockRestore();
	});

	it("fails clearly when the workflow did not mint a token", async () => {
		vi.stubEnv("WORKSPACE_AUTH_MODE", "own-role");
		vi.stubEnv("WORKSPACE_ACCESS_TOKEN", "");
		await expect(
			getDelegatedAccessToken("sa@example.com", "admin@example.com", "scope"),
		).rejects.toThrow(/WORKSPACE_ACCESS_TOKEN/);
	});
});
