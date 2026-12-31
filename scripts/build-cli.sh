#!/usr/bin/env bash
#
# Cross-compiles the CLI (cli/) for every supported OS/arch into
# public/downloads/ and writes public/downloads/SHA256SUMS.txt. The web app
# serves them at https://<app>/downloads/; /install.sh, /install.ps1 and
# `<cli> update` fetch from there. Build output: never committed. Runs in the
# deploy job before `sst deploy` (.github/workflows/deploy.yml); ADR-0028.
#
# The binary's default server (so a bare `<cli> login` works) is, in order:
#   CLI_DEFAULT_URL                 e.g. http://localhost:3000 for a dev build
#   https://$APP_DOMAIN             the same rule as appUrl() in sst.config.ts
#   https://<package name>.${APPS_DOMAIN:-uresu.app}
#
#   pnpm cli:build                        # version = the git id of cli/
#   CLI_VERSION=1.2.3 pnpm cli:build
#
# Every file name has an extension: CloudFront serves an extensionless path in
# a public/ subfolder as a directory index (see cliBinaryName in
# src/lib/cli/identity.ts).
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
OUT="$ROOT/public/downloads"

command -v go >/dev/null 2>&1 || {
	echo "build-cli: 'go' is not on PATH (https://go.dev/dl/)" >&2
	exit 1
}

NAME="$(sed -n 's/^[[:space:]]*cliName[[:space:]]*=[[:space:]]*"\(.*\)"$/\1/p' "$ROOT/cli/identity.go")"
[ -n "$NAME" ] || {
	echo "build-cli: couldn't read cliName from cli/identity.go" >&2
	exit 1
}

# The id of the cli/ folder, not of the commit: installed copies replace
# themselves when the build differs, and most deploys do not change it.
VERSION="${CLI_VERSION:-$(git -C "$ROOT" rev-parse --short HEAD:cli 2>/dev/null || true)}"
[ -n "$VERSION" ] || {
	echo "build-cli: set CLI_VERSION (no git checkout to take a version from)" >&2
	exit 1
}

if [ -n "${CLI_DEFAULT_URL:-}" ]; then
	URL="$CLI_DEFAULT_URL"
elif [ -n "${APP_DOMAIN:-}" ]; then
	URL="https://$APP_DOMAIN"
else
	PKG="$(node -p 'require(process.argv[1]).name' "$ROOT/package.json")"
	URL="https://$PKG.${APPS_DOMAIN:-uresu.app}"
fi
URL="${URL%/}"

TARGETS=(
	darwin/amd64
	darwin/arm64
	linux/amd64
	linux/arm64
	windows/amd64
	windows/arm64
)

mkdir -p "$OUT"
rm -f "$OUT/$NAME"-* "$OUT/SHA256SUMS.txt"

echo "build-cli: $NAME $VERSION, default server $URL ($(go version))"
for target in "${TARGETS[@]}"; do
	goos="${target%/*}"
	goarch="${target#*/}"
	file="$NAME-$goos-$goarch.bin"
	[ "$goos" = windows ] && file="$NAME-$goos-$goarch.exe"
	(
		cd "$ROOT/cli"
		CGO_ENABLED=0 GOOS="$goos" GOARCH="$goarch" go build -trimpath -buildvcs=false \
			-ldflags "-s -w -X main.version=$VERSION -X main.defaultURL=$URL" \
			-o "$OUT/$file" .
	)
	echo "  built $file"
done

if command -v sha256sum >/dev/null 2>&1; then
	SHA=(sha256sum)
else
	SHA=(shasum -a 256)
fi
(cd "$OUT" && "${SHA[@]}" "$NAME"-* >SHA256SUMS.txt)
echo "build-cli: wrote $OUT/SHA256SUMS.txt"
