import document from "@/lib/cli/openapi.json";

/** The API's description, the same for everyone. The committed file is what is served. */
export function GET() {
	return Response.json(document, { headers: { "Cache-Control": "public, max-age=300" } });
}
