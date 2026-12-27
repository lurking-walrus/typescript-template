import { describe, expect, it } from "vitest";
import { CLI_CLIENT_ID } from "./identity";
import {
	bearerAccessToken,
	cleanDeviceName,
	isAllowedRedirect,
	loopbackRedirect,
	newAuthCode,
	normalizeAuthCode,
	OOB_REDIRECT_URI,
	parseCliAuthRequest,
	pkceChallenge,
	verifyPkce,
} from "./oauth";

const VERIFIER = "abcdefghijklmnopqrstuvwxyz-ABCDEFGHIJKLMNOP";
// Same vector as TestPKCEChallengeMatchesTheServer in cli/clikit/internal_test.go.
const CHALLENGE = "BFYq2V77iPJsInEDK43nSah5idNG8TJxgJfeRlZ0Prk";

describe("PKCE", () => {
	it("computes the S256 challenge the Go client computes", () => {
		expect(pkceChallenge(VERIFIER)).toBe(CHALLENGE);
	});

	it("verifies only the matching verifier", () => {
		expect(verifyPkce(VERIFIER, CHALLENGE)).toBe(true);
		expect(verifyPkce(`${VERIFIER.slice(0, -1)}Q`, CHALLENGE)).toBe(false);
		expect(verifyPkce("short", pkceChallenge("short"))).toBe(false); // < 43 chars
		expect(verifyPkce(`${VERIFIER}!`, CHALLENGE)).toBe(false); // bad character
	});
});

describe("redirects", () => {
	it.each([
		"http://127.0.0.1:53682/callback",
		"http://localhost:8080/cb",
		"http://[::1]:9000/callback",
		OOB_REDIRECT_URI,
	])("allows loopback %s", (uri) => {
		expect(isAllowedRedirect(uri)).toBe(true);
	});

	it.each([
		"https://evil.example.com/callback",
		"http://evil.example.com/callback",
		"http://127.0.0.1.evil.example.com/cb",
		"http://user:pass@127.0.0.1/cb",
		"http://127.0.0.1/cb#frag",
		"https://127.0.0.1/cb",
		"javascript:alert(1)",
		"myapp://callback",
		"not a url",
	])("blocks %s", (uri) => {
		expect(isAllowedRedirect(uri)).toBe(false);
	});

	it("adds the code and state to the loopback URI", () => {
		expect(loopbackRedirect("http://127.0.0.1:5000/callback", { code: "c", state: "s" })).toBe(
			"http://127.0.0.1:5000/callback?code=c&state=s",
		);
	});
});

describe("parseCliAuthRequest", () => {
	const good = {
		response_type: "code",
		client_id: CLI_CLIENT_ID,
		redirect_uri: "http://127.0.0.1:5000/callback",
		code_challenge: CHALLENGE,
		code_challenge_method: "S256",
		state: "state-1234",
		device: "Ada's laptop",
	};

	it("accepts a request from the CLI", () => {
		const r = parseCliAuthRequest(good);
		expect(r).toEqual({
			ok: true,
			request: {
				redirectUri: good.redirect_uri,
				codeChallenge: CHALLENGE,
				state: "state-1234",
				deviceName: "Ada's laptop",
				manual: false,
			},
		});
	});

	it("marks the out-of-band flow as manual", () => {
		const r = parseCliAuthRequest({ ...good, redirect_uri: OOB_REDIRECT_URI });
		expect(r.ok && r.request.manual).toBe(true);
	});

	it.each([
		["a non-loopback redirect", { redirect_uri: "https://evil.example.com/cb" }, "unsafe"],
		["another client", { client_id: "someone-else" }, "isn't from"],
		["plain PKCE", { code_challenge_method: "plain" }, "malformed"],
		["a bad challenge", { code_challenge: "x" }, "malformed"],
		["a short state", { state: "abc" }, "malformed"],
		[
			"a repeated parameter",
			{ redirect_uri: [good.redirect_uri, "https://evil.example.com"] },
			"unsafe",
		],
	])("rejects %s", (_name, patch, message) => {
		const r = parseCliAuthRequest({ ...good, ...patch });
		expect(r.ok).toBe(false);
		expect(!r.ok && r.error).toContain(message);
	});
});

describe("codes and tokens", () => {
	it("makes short codes for typing and long ones for redirects", () => {
		expect(newAuthCode(true)).toMatch(/^[A-Z2-9]{4}-[A-Z2-9]{4}$/);
		expect(newAuthCode(false).length).toBeGreaterThanOrEqual(43);
	});

	it("accepts a short code typed loosely", () => {
		expect(normalizeAuthCode(" abcd efgh\n")).toBe("ABCD-EFGH");
		expect(normalizeAuthCode("abcd-efgh")).toBe("ABCD-EFGH");
		// Long codes are case-sensitive and left alone.
		expect(normalizeAuthCode("AbC_def-123456789012345")).toBe("AbC_def-123456789012345");
	});

	it("reads only well-formed bearer access tokens", () => {
		const token = `clia_${"x".repeat(43)}`;
		expect(bearerAccessToken(`Bearer ${token}`)).toBe(token);
		expect(bearerAccessToken(`bearer ${token}`)).toBe(token);
		expect(bearerAccessToken(`Bearer clir_${"x".repeat(43)}`)).toBeNull(); // a refresh token
		expect(bearerAccessToken("Basic abc")).toBeNull();
		expect(bearerAccessToken(null)).toBeNull();
	});

	it("keeps device names short and printable", () => {
		expect(cleanDeviceName("Ada's\u0000 laptop\u001b[31m")).toBe("Ada's laptop[31m");
		expect(cleanDeviceName("x".repeat(200))).toHaveLength(80);
		expect(cleanDeviceName("   ")).toMatch(/CLI$/);
	});
});
