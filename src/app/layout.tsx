import { ThemeScript } from "@kornorg/design-system";
import { ConsentBanner, ConsentProvider } from "@kornorg/legal/client";
import type { Metadata } from "next";
import { connection } from "next/server";
import { FontPreload } from "@/components/font-preload";
import { SiteFooter } from "@/components/site-footer";
import { ThemeFollowsSystem } from "@/components/theme-follows-system";
import { bannerText, consentConfig } from "@/content/legal/consent";
// globals.css first: it fixes Tailwind's cascade layer order, which the legal
// styles' own `@layer` line would otherwise change.
import "./globals.css";
import "@kornorg/legal/styles.css";

export const metadata: Metadata = {
	title: {
		default: "App",
		template: "%s · App",
	},
	description: "A Next.js application.",
};

export default async function RootLayout({
	children,
}: Readonly<{
	children: React.ReactNode;
}>) {
	// Every page renders per request. src/proxy.ts sends a new CSP nonce each time,
	// and Next can only put it on the scripts of a page it renders for that request.
	// A prerendered or cached page carries none, or an old one, and 'strict-dynamic'
	// then blocks every script on it (ADR-0014). Do not make pages static again.
	await connection();

	return (
		<html lang="en" className="h-full antialiased" suppressHydrationWarning>
			<head>
				{/* Sets `.dark` before paint from the OS preference (or a stored choice).
				    The CSP in src/proxy.ts allows this script by the package's hash. */}
				<ThemeScript />
			</head>
			<body className="min-h-full flex flex-col">
				<FontPreload />
				<ThemeFollowsSystem />
				<ConsentProvider config={consentConfig}>
					{children}
					<SiteFooter />
					<ConsentBanner text={bannerText} />
				</ConsentProvider>
			</body>
		</html>
	);
}
