#!/usr/bin/env bash
#
# Remove the command-line tool and everything on the server that only serves it
# (`pnpm cli:remove`). One-way; commit first if you may want it back. Safe to
# re-run.
#
# Deletes cli/, the /cli-auth approval page, /api/v1 (the bearer-token API), the signed-in devices operations, the Settings → Command line page, /install.sh and
# /install.ps1, the build scripts, the CI job and deploy steps, its e2e spec, and the
# cli_session / cli_auth_code tables (by generating a migration that drops
# them). Docs prose is left for you to edit. See ADR-0028.
#
# Must keep working with macOS's bash 3.2.
#
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT_DIR"

SCHEMA_BEFORE="$(cat src/db/schema.ts 2>/dev/null || true)"

node <<'NODE'
const fs = require("fs");

// Every edit is computed and checked before anything is written or deleted, so a
// file in an unexpected shape leaves the project untouched.
const writes = [];
const deletes = [
	"cli",
	"public/downloads",
	"scripts/build-cli.sh",
	"scripts/install-go.sh",
	// Builds the CLI as it loads, so the whole e2e run would fail without cli/.
	"e2e/cli.spec.ts",
	"src/lib/cli",
	"src/lib/devices",
	"src/components/cli",
	"src/app/cli-auth",
	"src/app/api/v1",
	"src/app/install.sh",
	"src/app/install.ps1",
	"src/app/(app)/settings/cli",
	// Tests this script on a project that still has a CLI.
	"src/__tests__/remove-cli.test.ts",
	// Fails when an operation has no CLI command.
	"src/__tests__/cli-parity.test.ts",
];
const fail = (message) => {
	console.error(`✗ ${message}\n  Nothing was changed.`);
	process.exit(1);
};
const edit = (file, transform) => {
	if (!fs.existsSync(file)) return;
	const before = fs.readFileSync(file, "utf8");
	const after = transform(before);
	if (after !== before) writes.push([file, after]);
};
const checkJson = (file, text) => {
	try {
		JSON.parse(text);
	} catch (error) {
		fail(`Editing ${file} would produce invalid JSON: ${error.message}`);
	}
	return text;
};

edit("package.json", (text) => {
	const pkg = JSON.parse(text);
	for (const name of ["api:generate", "cli:build", "cli:test", "cli:remove"]) delete pkg.scripts?.[name];
	return `${JSON.stringify(pkg, null, 2)}\n`;
});

// Blocks fenced by `cli:begin` / `cli:end` marker lines, in any comment style:
// `# cli:begin` (YAML), `// cli:begin` (TS), `{/* cli:begin */}` (JSX).
const MARKER = /^(?:#|\/\/|\{\/\*)\s*cli:(begin|end)\s*(?:\*\/\})?$/;
for (const file of [
	".github/dependabot.yml",
	".github/workflows/ci.yml",
	".github/workflows/deploy.yml",
	".github/workflows/e2e-nightly.yml",
	"playwright.config.ts",
	"src/db/schema.ts",
	"src/app/(app)/dashboard/page.tsx",
	"src/operations/registry.ts",
	"src/__tests__/tenant-isolation.specs.ts",
	"src/__tests__/operations-boundary.test.ts",
	"src/__tests__/rename-app.test.ts",
]) {
	edit(file, (text) => {
		const kept = [];
		let inside = false;
		let removed = false;
		for (const line of text.split("\n")) {
			const marker = line.trim().match(MARKER)?.[1];
			if (marker) {
				if ((marker === "begin") === inside) fail(`Unbalanced "cli:${marker}" in ${file}`);
				inside = marker === "begin";
				removed = true;
			} else if (!inside) {
				kept.push(line);
			}
		}
		if (inside) fail(`"cli:begin" without "cli:end" in ${file}`);
		if (!removed) return text;
		let out = `${kept.join("\n").replace(/\n{3,}/g, "\n\n").trimEnd()}\n`;
		// Drop the Link import if nothing else on the dashboard links anywhere.
		if (/^import Link from "next\/link";$/m.test(out) && !/<Link\b/.test(out)) {
			out = out.replace(/^import Link from "next\/link";\n/m, "");
		}
		// And the schema's column builders: with the auth and billing tables coming from
		// packages, only the CLI tables are defined here.
		if (file === "src/db/schema.ts" && !/\bpgTable\(/.test(out)) {
			out = out.replace(/^import \{[^}]*\} from "drizzle-orm\/pg-core";\n/m, "");
		}
		return out;
	});
}

// Text edits (not re-serialising) keep the hand-formatted JSON as it is.
const ruleset = ".github/rulesets/default-branch.json";
edit(ruleset, (text) => {
	const check = String.raw`\{[^{}]*"context"\s*:\s*"CLI \(go vet, go test\)"[^{}]*\}`;
	const after = text
		.replace(new RegExp(String.raw`${check}\s*,\s*`), "")
		.replace(new RegExp(String.raw`(\s*,)?\s*${check}`), "");
	return checkJson(ruleset, after);
});

for (const [file, text] of writes) {
	fs.writeFileSync(file, text);
	console.log(`  ✓ updated ${file}`);
}
for (const target of deletes) {
	if (!fs.existsSync(target)) continue;
	fs.rmSync(target, { recursive: true, force: true });
	console.log(`  ✓ deleted ${target}`);
}
// Leave no empty settings folder behind.
const settings = "src/app/(app)/settings";
if (fs.existsSync(settings) && fs.readdirSync(settings).length === 0) fs.rmdirSync(settings);
NODE

if [ "$SCHEMA_BEFORE" != "$(cat src/db/schema.ts 2>/dev/null || true)" ]; then
	echo "Generating the migration that drops the CLI tables…"
	# drizzle-kit only reads the schema here; it never connects, so any URL works.
	DATABASE_URL="${DATABASE_URL:-postgresql://localhost:5432/unused}" \
		pnpm exec drizzle-kit generate --name remove-cli
fi

echo
echo "✓ The CLI is removed. Review the diff (including the new drizzle/ migration), then run:"
echo "    pnpm check && pnpm typecheck && pnpm test"
if [ "$SCHEMA_BEFORE" != "$(cat src/db/schema.ts 2>/dev/null || true)" ]; then
	echo "The new migration drops the CLI tables, so its pull request needs the destructive-migration label"
	echo "to pass the Destructive migration check (docs/maintenance/database-migrations.md)."
fi
echo "Docs still describe the CLI (CLAUDE.md, AGENTS.md, docs/setup/cli.md); edit or delete those passages."
if [ -f .github/rulesets/default-branch.json ]; then
	echo "If branch protection was already applied on GitHub, re-apply it:"
	echo "    scripts/setup-branch-protection.sh <owner>/<repo>"
fi
