import { ConsentBanner, ConsentProvider } from "@kornorg/legal/client";
import type { Metadata } from "next";
import localFont from "next/font/local";
import { connection } from "next/server";
import { SiteFooter } from "@/components/site-footer";
import { bannerText, consentConfig } from "@/content/legal/consent";
import { THEME_INIT } from "@/lib/theme-init";
// Design-system feel: tokens + compiled component styles + Geist faces. Swap
// this one import to restyle the whole app (e.g. `.../themes/cobalt.css`).
import "@kornorg/design-system/themes/modern-neutral.css";
import "@kornorg/legal/styles.css";
import "./globals.css";

// The files are in the repository (src/fonts/README.md), so a build needs no font service.
// next/font takes the CSS family name from the constant: `Geist` is also the name the
// design-system theme uses, so keep it.
const Geist = localFont({
	src: "../fonts/Geist-Variable.woff2",
	variable: "--font-geist-sans",
	weight: "100 900",
});

const geistMono = localFont({
	src: "../fonts/GeistMono-Variable.woff2",
	variable: "--font-geist-mono",
	weight: "100 900",
});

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
		<html
			lang="en"
			className={`${Geist.variable} ${geistMono.variable} h-full antialiased`}
			suppressHydrationWarning
		>
			<head>
				{/* Sets the `.dark` class before paint so the design system's class-based
				    dark tokens follow the OS preference with no flash. Static literal,
				    allowlisted in the CSP by hash (src/lib/theme-init.ts + proxy.ts). */}
				{/* biome-ignore lint/security/noDangerouslySetInnerHtml: static literal, CSP-hash-allowlisted */}
				<script dangerouslySetInnerHTML={{ __html: THEME_INIT }} />
			</head>
			<body className="min-h-full flex flex-col">
				<ConsentProvider config={consentConfig}>
					{children}
					<SiteFooter />
					<ConsentBanner text={bannerText} />
				</ConsentProvider>
			</body>
		</html>
	);
}
