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

GO_VERSION="1.27.5"
declare -A SHA256=(
	[linux-amd64]="174b28eaedab04ef98bf14ee72d24122d14f66fcde618c76028b61d9f88fff91"
	[linux-arm64]="6646f0fca41f88090aef3ebbfc2b93a80b33c329f16f8a140302809eea0ebbdb"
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
