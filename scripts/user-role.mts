/**
 * Give an account a role, or take it back (ADR-0031). Roles change only here: the app never
 * lets anyone set their own (`@kornorg/auth`).
 *
 *   pnpm user:role <email> admin
 *   pnpm user:role <email> user
 *
 * The change applies on the account's next request.
 */
import { ROLES } from "@kornorg/auth/client";
import { Pool } from "pg";

async function main() {
	const [emailArg, role] = process.argv.slice(2);
	const email = emailArg?.trim().toLowerCase();
	if (!email || !role || !(ROLES as readonly string[]).includes(role)) {
		console.error(`user:role: usage: pnpm user:role <email> <${ROLES.join("|")}>`);
		process.exit(1);
	}
	const url = process.env.DATABASE_URL;
	if (!url) {
		console.error("user:role: DATABASE_URL is not set.");
		process.exit(1);
	}
	const local = /@(localhost|127\.0\.0\.1)[:/]/.test(url);
	const pool = new Pool({ connectionString: url, ssl: local ? undefined : true });
	const result = await pool.query(
		'UPDATE "user" SET role = $1, updated_at = now() WHERE lower(email) = $2 RETURNING id',
		[role, email],
	);
	await pool.end();
	if (result.rowCount === 0) {
		console.error(`user:role: no account uses ${email}.`);
		process.exit(1);
	}
	console.log(`${email} is now "${role}". It applies on their next request.`);
}

if (import.meta.url === `file://${process.argv[1]}`) {
	main().catch((error) => {
		console.error(`user:role: ${error instanceof Error ? error.message : String(error)}`);
		process.exit(1);
	});
}
