import { env } from "@/env";

/** The plans this app sells. Callers name one; its Stripe price is configured here. */
export const PLAN_NAMES = ["pro"] as const;

export type PlanName = (typeof PLAN_NAMES)[number];

const PRICES: Record<PlanName, string | undefined> = {
	pro: env.NEXT_PUBLIC_STRIPE_PRICE_ID,
};

/** The Stripe price of a plan, or undefined when it isn't configured. */
export const priceOf = (plan: PlanName): string | undefined => PRICES[plan] || undefined;
