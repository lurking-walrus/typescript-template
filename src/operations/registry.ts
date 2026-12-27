import { createRegistry } from "@kornorg/operations";
import { getMe, setMyName } from "@/lib/profile/operations";
import { openBillingPortal, startCheckout } from "@/lib/stripe/operations";
import type { AppContext } from "./scope";

// Imports a remove script takes out go below this line, so sorting imports can't move them.

// cli:begin
import { listDevices, signOutDevice } from "@/lib/devices/operations";
// cli:end

/**
 * Every operation in the app (ADR-0033). Add yours here: `tenant-isolation.test.ts` then fails
 * until `tenant-isolation.specs.ts` says how to call it as another account.
 */
export const registry = createRegistry<AppContext>([
	getMe,
	setMyName,
	startCheckout,
	openBillingPortal,
	// cli:begin
	listDevices,
	signOutDevice,
	// cli:end
]);
