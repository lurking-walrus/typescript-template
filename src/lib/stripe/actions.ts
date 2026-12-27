"use server";

import { operationAction } from "@/operations/web";
import { openBillingPortal, startCheckout } from "./operations";

export const createCheckoutSession = operationAction(startCheckout);
export const createBillingPortalSession = operationAction(openBillingPortal);
