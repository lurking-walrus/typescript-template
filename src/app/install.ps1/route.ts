import { env } from "@/env";
import { installPs1 } from "@/lib/cli/install-scripts";

/** `irm https://<app>/install.ps1 | iex` (docs/setup/cli.md). */
export function GET() {
	return new Response(installPs1(env.NEXT_PUBLIC_APP_URL), {
		headers: {
			"Content-Type": "text/plain; charset=utf-8",
			"Cache-Control": "public, max-age=300",
		},
	});
}
