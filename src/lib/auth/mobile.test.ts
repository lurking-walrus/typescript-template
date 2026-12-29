import { APP_SCHEME } from "@app/shared/app";
import { describe, expect, it } from "vitest";
import { mobileFor } from "./mobile";

describe("mobileFor", () => {
	it("trusts Expo Go in development only", () => {
		expect(mobileFor("development")).toEqual({ appScheme: APP_SCHEME, development: true });
		for (const env of ["production", "test"]) {
			expect(mobileFor(env)).toEqual({ appScheme: APP_SCHEME, development: false });
		}
	});
});
