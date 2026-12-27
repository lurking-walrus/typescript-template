"use client";

import { Button } from "@kornorg/design-system";
import { useAction } from "next-safe-action/hooks";
import { signOutDevice } from "@/lib/cli/actions";

export type CliDevice = {
	id: string;
	deviceName: string;
	createdLabel: string;
	lastUsedLabel: string;
};

/** Devices signed in with `<cli> login`, each with a Sign out button. */
export function CliDevices({ devices }: { devices: CliDevice[] }) {
	const signOut = useAction(signOutDevice);
	if (devices.length === 0) {
		return (
			<p className="text-sm text-muted-foreground" data-testid="no-devices">
				No devices signed in yet.
			</p>
		);
	}
	return (
		<>
			{signOut.result.serverError && (
				<p role="alert" className="text-sm text-destructive">
					{signOut.result.serverError}
				</p>
			)}
			<ul className="flex flex-col divide-y rounded-md border text-sm" data-testid="device-list">
				{devices.map((d) => (
					<li key={d.id} className="flex flex-wrap items-center gap-3 p-3">
						<span className="font-medium">{d.deviceName}</span>
						<span className="text-xs text-muted-foreground">
							signed in {d.createdLabel} · last used {d.lastUsedLabel}
						</span>
						<Button
							type="button"
							size="sm"
							variant="outline"
							className="ml-auto"
							disabled={signOut.isPending}
							onClick={() => signOut.execute({ id: d.id })}
							aria-label={`Sign out ${d.deviceName}`}
						>
							Sign out
						</Button>
					</li>
				))}
			</ul>
		</>
	);
}
