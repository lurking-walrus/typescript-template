import { apiError, json, readBody, withCliBearer } from "@/lib/cli/bearer";
import { getProfile, updateProfile, updateProfileSchema } from "@/lib/profile/commands";

/**
 * The example `/api/v1` resource: the signed-in user's profile. Copy this shape
 * for a new resource (docs/setup/cli.md, "Add a command end to end").
 *
 *   GET   /api/v1/me            → { user }       `<cli> me`, MCP tool `me_get`
 *   PATCH /api/v1/me  { name }  → { user }       `<cli> me set-name`, MCP tool `me_set_name`
 */

export const GET = withCliBearer(async (_request, { user }) => {
	const profile = await getProfile(user.id);
	return profile ? json({ user: profile }) : apiError(404, "Account not found.");
});

export const PATCH = withCliBearer(async (request, { user }) => {
	const body = await readBody(request, updateProfileSchema);
	if ("response" in body) return body.response;
	const profile = await updateProfile(user.id, body.data);
	return profile ? json({ user: profile }) : apiError(404, "Account not found.");
});
