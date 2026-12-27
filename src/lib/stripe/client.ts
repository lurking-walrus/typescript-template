import { billing } from "@/lib/billing";

/** For src/lib/auth.ts. Elsewhere use `billing.enabled` from `@/lib/billing`. */
export const isBillingEnabled = billing.enabled;
