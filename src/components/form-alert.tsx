import { Alert } from "@kornorg/design-system";
import { CircleAlert, TriangleAlert } from "lucide-react";

const KINDS = {
	error: { Icon: CircleAlert, variant: "destructive" },
	warning: { Icon: TriangleAlert, variant: "warning" },
} as const;

/**
 * An error or warning that belongs to no single field (a field's own goes in `Field`'s `error`):
 * an icon and the words, so colour is never the only sign. An error is announced as an alert; a
 * warning is a status unless `role="alert"` says it answers something the person just did.
 */
export function FormAlert({
	kind = "error",
	role,
	className,
	children,
}: {
	kind?: keyof typeof KINDS;
	role?: "alert" | "status";
	className?: string;
	children: React.ReactNode;
}) {
	const { Icon, variant } = KINDS[kind];
	return (
		<Alert variant={variant} {...(role && { role })} className={className}>
			<Icon aria-hidden />
			<div>{children}</div>
		</Alert>
	);
}
