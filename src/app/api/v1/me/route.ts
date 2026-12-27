import { operationRoute } from "@/lib/cli/operation-route";
import { getMe, setMyName } from "@/lib/profile/operations";

/**
 * The example `/api/v1` resource: the signed-in user's profile. Copy this shape
 * for a new resource (docs/setup/cli.md, "Add an operation end to end").
 *
 *   GET   /api/v1/me            → { user }       `<cli> me`, MCP tool `me_get`
 *   PATCH /api/v1/me  { name }  → { user }       `<cli> me set-name`, MCP tool `me_set_name`
 */
export const GET = operationRoute(getMe);
export const PATCH = operationRoute(setMyName);
