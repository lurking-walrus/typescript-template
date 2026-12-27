export async function register() {
	// A bad email setup stops the server as it starts, not at the first password reset.
	if (process.env.NEXT_RUNTIME === "nodejs") await import("@/lib/email");
}
