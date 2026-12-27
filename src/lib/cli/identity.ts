/**
 * The CLI's name: the binary people type, the OAuth client id, and the prefix
 * of its environment variables. It must equal `cliName` in cli/identity.go;
 * `scripts/rename-app.sh` rewrites both, and src/lib/cli/identity.test.ts
 * fails if they drift apart. See docs/setup/cli.md.
 */
export const CLI_NAME = "typescript-template";

/** Settings → Command line: install steps and signed-in devices. */
export const CLI_SETTINGS_PATH = "/settings/cli";

/** OAuth `client_id` the CLI sends to /cli-auth and the token endpoint. */
export const CLI_CLIENT_ID = `${CLI_NAME}-cli`;

/** e.g. "my-app" -> "MY_APP" (MY_APP_URL overrides the server URL). */
export const CLI_ENV_PREFIX = CLI_NAME.toUpperCase().replace(/[^A-Z0-9]/g, "_");

/** Supported OS/arch builds, in the order the download list shows them. */
export const CLI_TARGETS = [
	{ label: "macOS (Apple silicon)", os: "darwin", arch: "arm64" },
	{ label: "macOS (Intel)", os: "darwin", arch: "amd64" },
	{ label: "Linux x64", os: "linux", arch: "amd64" },
	{ label: "Linux ARM", os: "linux", arch: "arm64" },
	{ label: "Windows x64", os: "windows", arch: "amd64" },
	{ label: "Windows ARM", os: "windows", arch: "arm64" },
] as const;

/**
 * File name of one build under /downloads/. Every name has an extension: the
 * CloudFront router serves an extensionless path in a public/ subfolder as a
 * directory index. Must match binaryName() in cli/clikit/update.go and
 * scripts/build-cli.sh.
 */
export function cliBinaryName(os: string, arch: string): string {
	return `${CLI_NAME}-${os}-${arch}${os === "windows" ? ".exe" : ".bin"}`;
}
