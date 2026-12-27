"use server";

import { operationAction } from "@/operations/web";
import { setMyName } from "./operations";

export const setDisplayName = operationAction(setMyName, {
	revalidate: ["/dashboard", "/settings/profile"],
});
