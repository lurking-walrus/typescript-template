import { LegalLinks } from "@kornorg/legal/ui";
import Link from "next/link";
import { legalConfig } from "@/content/legal/config";
import { env } from "@/env";

export function SiteFooter() {
	return (
		<footer className="border-t border-border px-6 py-6 pb-20 text-xs text-muted-foreground">
			<div className="mx-auto flex max-w-4xl flex-wrap items-center justify-center gap-x-4 gap-y-2">
				<span>
					© {new Date().getFullYear()} {legalConfig.companyName}
				</span>
				<LegalLinks
					label="Legal and support"
					linkComponent={Link}
					links={[
						{ href: "/terms", label: "Terms" },
						{ href: "/privacy", label: "Privacy" },
						{ href: "/acceptable-use", label: "Acceptable Use" },
						{ href: "/cookies", label: "Cookies" },
						{ href: "/support", label: "Support" },
						{
							href: "/ai-disclosure",
							label: "AI Disclosure",
							when: env.NEXT_PUBLIC_AI_FEATURES_ENABLED,
						},
					]}
				/>
			</div>
		</footer>
	);
}
