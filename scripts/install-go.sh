#!/usr/bin/env bash
#
# Install a pinned Go toolchain into a job-local directory and put it on PATH.
# Used by CI and the deploy job instead of actions/setup-go, whose shared
# runner tool cache (_work/_tool) isn't writable on every self-hosted slot.
#
#   bash scripts/install-go.sh            # installs into $RUNNER_TEMP (or /tmp)
#
# Bump GO_VERSION and both checksums together, from
# https://go.dev/dl/?mode=json&include=all
set -euo pipefail

GO_VERSION="1.23.12"
declare -A SHA256=(
	[linux-amd64]="d3847fef834e9db11bf64e3fb34db9c04db14e068eeb064f49af747010454f90"
	[linux-arm64]="52ce172f96e21da53b1ae9079808560d49b02ac86cecfa457217597f9bc28ab3"
)

case "$(uname -m)" in
x86_64 | amd64) arch=amd64 ;;
aarch64 | arm64) arch=arm64 ;;
*) echo "install-go: unsupported architecture $(uname -m)" >&2 && exit 1 ;;
esac
platform="linux-${arch}"
[ "$(uname -s)" = "Linux" ] || { echo "install-go: Linux runners only" >&2; exit 1; }

dest="${RUNNER_TEMP:-/tmp}/go-${GO_VERSION}"
archive="${dest}.tar.gz"
url="https://go.dev/dl/go${GO_VERSION}.${platform}.tar.gz"

if [ ! -x "${dest}/go/bin/go" ]; then
	curl -fsSL --retry 3 -o "$archive" "$url"
	echo "${SHA256[$platform]}  ${archive}" | sha256sum -c - >/dev/null || {
		echo "install-go: checksum mismatch for ${url}" >&2
		exit 1
	}
	mkdir -p "$dest"
	tar -xzf "$archive" -C "$dest"
	rm -f "$archive"
fi

if [ -n "${GITHUB_PATH:-}" ]; then
	echo "${dest}/go/bin" >>"$GITHUB_PATH"
fi
"${dest}/go/bin/go" version
