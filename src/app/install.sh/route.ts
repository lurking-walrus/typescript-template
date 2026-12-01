import { env } from "@/env";
import { installSh } from "@/lib/cli/install-scripts";

/** `curl -fsSL https://<app>/install.sh | sh` (docs/setup/cli.md). */
export function GET() {
	return new Response(installSh(env.NEXT_PUBLIC_APP_URL), {
		headers: {
			"Content-Type": "text/x-shellscript; charset=utf-8",
			"Cache-Control": "public, max-age=300",
		},
	});
}
