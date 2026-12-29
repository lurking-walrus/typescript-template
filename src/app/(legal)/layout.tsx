import { LegalPage } from "@kornorg/legal/ui";
import Link from "next/link";

export default function LegalLayout({ children }: { children: React.ReactNode }) {
	return (
		<div className="legal-type">
			<LegalPage back={{ href: "/", label: "← Back home" }} linkComponent={Link}>
				{children}
			</LegalPage>
		</div>
	);
}
