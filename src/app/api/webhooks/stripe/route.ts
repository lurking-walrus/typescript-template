import { billing } from "@/lib/billing";

// Stripe signature verification needs the raw body + Node crypto.
export const runtime = "nodejs";

export const POST = billing.handleWebhook;
