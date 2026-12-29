/**
 * Issue a sign-up invitation while public sign-up is closed (typescript-template#161).
 *
 *   pnpm invite:create [email] [--days N] [--note "..."]
 *
 * Prints the code and a sign-up link once; only its SHA-256 is stored. With an email, only
 * that address can use it. The code and its hash come from `@kornorg/auth`, as the server's do.
 */
import { randomUUID } from "node:crypto";
import { newInvite } from "@kornorg/auth";
import { Pool } from "pg";

const MAX_DAYS = 30;

async function main() {
	const args = process.argv.slice(2);
	const flag = (name: string) => {
		const i = args.indexOf(name);
		return i === -1 ? undefined : args.splice(i, 2)[1];
	};
	const days = Number(flag("--days") ?? 7);
	const note = flag("--note") ?? null;
	const email = args[0]?.trim().toLowerCase() || null;
	if (!Number.isInteger(days) || days < 1 || days > MAX_DAYS) {
		console.error(`invite: --days must be a whole number from 1 to ${MAX_DAYS}.`);
		process.exit(1);
	}
	if (email && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) {
		console.error("invite: that doesn't look like an email address.");
		process.exit(1);
	}
	const url = process.env.DATABASE_URL;
	if (!url) {
		console.error("invite: DATABASE_URL is not set.");
		process.exit(1);
	}
	const local = /@(localhost|127\.0\.0\.1)[:/]/.test(url);
	const pool = new Pool({ connectionString: url, ssl: local ? undefined : true });
	const { code, codeHash } = newInvite();
	const expiresAt = new Date(Date.now() + days * 86_400_000);
	await pool.query(
		"INSERT INTO signup_invite (id, code_hash, email, note, expires_at, created_at) VALUES ($1, $2, $3, $4, $5, now())",
		[randomUUID(), codeHash, email, note, expiresAt],
	);
	await pool.end();
	const app = process.env.NEXT_PUBLIC_APP_URL ?? "http://localhost:3000";
	console.log(`Invitation${email ? ` for ${email}` : ""}, valid until ${expiresAt.toISOString()}:`);
	console.log(`  ${code}`);
	console.log(`  ${app}/sign-up#invite=${code}`);
	console.log("It works once. It is not stored, so keep it until it's used.");
}

if (import.meta.url === `file://${process.argv[1]}`) {
	main().catch((error) => {
		console.error(`invite: ${error instanceof Error ? error.message : String(error)}`);
		process.exit(1);
	});
}
