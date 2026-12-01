import { CLI_ENV_PREFIX, CLI_NAME } from "./identity";

/**
 * The one-line installers served at /install.sh and /install.ps1, filled in
 * with this app's URL and CLI name. They download the build for the machine
 * from /downloads/, check it against SHA256SUMS.txt, and put it on the PATH.
 * No sudo, admin rights or toolchain needed. Tested in install-scripts.test.ts.
 */

const shQuote = (s: string) => `'${s.replaceAll("'", `'"'"'`)}'`;
const psQuote = (s: string) => `'${s.replaceAll("'", "''")}'`;

export function installSh(baseUrl: string): string {
	const base = baseUrl.replace(/\/+$/, "");
	return `#!/bin/sh
# Installs the ${CLI_NAME} CLI on macOS or Linux. No sudo needed.
#
#   curl -fsSL ${base}/install.sh | sh
#
# Environment:
#   ${CLI_ENV_PREFIX}_INSTALL_DIR      install directory (default ~/.local/bin)
#   ${CLI_ENV_PREFIX}_NO_MODIFY_PATH=1 don't add it to your shell's PATH
set -eu

NAME=${shQuote(CLI_NAME)}
BASE_URL=${shQuote(base)}
INSTALL_DIR="\${${CLI_ENV_PREFIX}_INSTALL_DIR:-$HOME/.local/bin}"

say() { printf '%s\\n' "$*"; }
die() {
	printf '%s install: %s\\n' "$NAME" "$*" >&2
	exit 1
}

case "$(uname -s)" in
Darwin) os=darwin ;;
Linux) os=linux ;;
*) die "unsupported OS $(uname -s); on Windows run: irm $BASE_URL/install.ps1 | iex" ;;
esac

case "$(uname -m)" in
x86_64 | amd64) arch=amd64 ;;
arm64 | aarch64) arch=arm64 ;;
*) die "unsupported CPU architecture $(uname -m)" ;;
esac

# Apple silicon running a Rosetta shell reports x86_64; prefer the native build.
if [ "$os" = darwin ] && [ "$arch" = amd64 ] && [ "$(sysctl -n hw.optional.arm64 2>/dev/null || echo 0)" = 1 ]; then
	arch=arm64
fi

file="$NAME-$os-$arch.bin"

if command -v curl >/dev/null 2>&1; then
	fetch() { curl -fsSL --proto '=https,http' -o "$2" "$1"; }
elif command -v wget >/dev/null 2>&1; then
	fetch() { wget -q -O "$2" "$1"; }
else
	die "need curl or wget"
fi

if command -v sha256sum >/dev/null 2>&1; then
	sha256() { sha256sum "$1" | awk '{print $1}'; }
elif command -v shasum >/dev/null 2>&1; then
	sha256() { shasum -a 256 "$1" | awk '{print $1}'; }
else
	die "need sha256sum or shasum to verify the download"
fi

tmp="$(mktemp -d 2>/dev/null || mktemp -d -t "$NAME-install")"
trap 'rm -rf "$tmp"' EXIT INT TERM

say "Downloading $file from $BASE_URL/downloads/ ..."
fetch "$BASE_URL/downloads/$file" "$tmp/$file" || die "download failed: $BASE_URL/downloads/$file"
fetch "$BASE_URL/downloads/SHA256SUMS.txt" "$tmp/SHA256SUMS" || die "download failed: $BASE_URL/downloads/SHA256SUMS.txt"

want="$(awk -v n="$file" '$2 == n || $2 == "*"n {print $1}' "$tmp/SHA256SUMS" | head -n 1)"
[ -n "$want" ] || die "SHA256SUMS.txt has no entry for $file"
got="$(sha256 "$tmp/$file")"
[ "$want" = "$got" ] || die "checksum mismatch for $file (expected $want, got $got); not installing"

mkdir -p "$INSTALL_DIR" || die "cannot create $INSTALL_DIR (set ${CLI_ENV_PREFIX}_INSTALL_DIR to a directory you own)"
chmod +x "$tmp/$file"
mv -f "$tmp/$file" "$INSTALL_DIR/$NAME" || die "cannot write $INSTALL_DIR/$NAME"
say "Installed $("$INSTALL_DIR/$NAME" version --text 2>/dev/null || echo "$NAME") to $INSTALL_DIR/$NAME"

case ":$PATH:" in
*":$INSTALL_DIR:"*) ;;
*)
	shell_rc="$HOME/.profile"
	case "\${SHELL:-}" in
	*/zsh) shell_rc="$HOME/.zshrc" ;;
	*/bash) if [ "$os" = darwin ]; then shell_rc="$HOME/.bash_profile"; else shell_rc="$HOME/.bashrc"; fi ;;
	esac
	line="export PATH=\\"$INSTALL_DIR:\\$PATH\\""
	if [ "\${${CLI_ENV_PREFIX}_NO_MODIFY_PATH:-}" = 1 ]; then
		say "$INSTALL_DIR is not on your PATH. Add it with:"
		say "  echo '$line' >> $shell_rc"
	elif [ -f "$shell_rc" ] && grep -F "$line" "$shell_rc" >/dev/null 2>&1; then
		say "Open a new terminal window to use $NAME."
	else
		printf '\\n# Added by the %s installer\\n%s\\n' "$NAME" "$line" >>"$shell_rc" ||
			die "couldn't update $shell_rc; add this line yourself: $line"
		say "Added $INSTALL_DIR to your PATH in $shell_rc. Open a new terminal window to use $NAME."
	fi
	;;
esac

say ""
say "Next: sign in (opens your browser):"
say "  $NAME login"
say "Use it from an AI agent over MCP, e.g. Claude Code:"
say "  claude mcp add $NAME -- $INSTALL_DIR/$NAME mcp"
`;
}

export function installPs1(baseUrl: string): string {
	const base = baseUrl.replace(/\/+$/, "");
	return `# Installs the ${CLI_NAME} CLI on Windows. No admin rights needed.
#
#   irm ${base}/install.ps1 | iex
#
# Environment:
#   ${CLI_ENV_PREFIX}_INSTALL_DIR  install directory (default %LOCALAPPDATA%\\Programs\\${CLI_NAME})

& {
	$ErrorActionPreference = 'Stop'
	$ProgressPreference = 'SilentlyContinue'
	[Net.ServicePointManager]::SecurityProtocol = [Net.ServicePointManager]::SecurityProtocol -bor [Net.SecurityProtocolType]::Tls12

	$name = ${psQuote(CLI_NAME)}
	$baseUrl = ${psQuote(base)}
	$installDir = $env:${CLI_ENV_PREFIX}_INSTALL_DIR
	if (-not $installDir) { $installDir = Join-Path $env:LOCALAPPDATA "Programs\\$name" }

	$arch = $env:PROCESSOR_ARCHITEW6432
	if (-not $arch) { $arch = $env:PROCESSOR_ARCHITECTURE }
	switch ($arch) {
		'AMD64' { $goarch = 'amd64' }
		'ARM64' { $goarch = 'arm64' }
		default { throw "Unsupported architecture: $arch (64-bit Windows on x64 or ARM64 is required)" }
	}
	$file = "$name-windows-$goarch.exe"

	$tmp = Join-Path ([IO.Path]::GetTempPath()) ("$name-install-" + [Guid]::NewGuid().ToString('N'))
	New-Item -ItemType Directory -Path $tmp | Out-Null
	try {
		Write-Host "Downloading $file from $baseUrl/downloads/ ..."
		$binPath = Join-Path $tmp $file
		$sumsPath = Join-Path $tmp 'SHA256SUMS'
		Invoke-WebRequest -UseBasicParsing -Uri "$baseUrl/downloads/$file" -OutFile $binPath
		Invoke-WebRequest -UseBasicParsing -Uri "$baseUrl/downloads/SHA256SUMS.txt" -OutFile $sumsPath

		$want = $null
		foreach ($line in Get-Content -LiteralPath $sumsPath) {
			$parts = $line.Trim() -split '\\s+'
			if ($parts.Count -eq 2 -and ($parts[1] -eq $file -or $parts[1] -eq "*$file")) { $want = $parts[0].ToLower(); break }
		}
		if (-not $want) { throw "SHA256SUMS.txt has no entry for $file" }
		$got = (Get-FileHash -Algorithm SHA256 -LiteralPath $binPath).Hash.ToLower()
		if ($got -ne $want) { throw "Checksum mismatch for $file (expected $want, got $got); not installing" }

		New-Item -ItemType Directory -Force -Path $installDir | Out-Null
		$target = Join-Path $installDir "$name.exe"
		if (Test-Path -LiteralPath $target) {
			# A running exe can't be overwritten, but it can be renamed.
			$old = "$target.old"
			Remove-Item -LiteralPath $old -Force -ErrorAction SilentlyContinue
			Move-Item -LiteralPath $target -Destination $old -Force
		}
		Move-Item -LiteralPath $binPath -Destination $target -Force
	}
	finally {
		Remove-Item -LiteralPath $tmp -Recurse -Force -ErrorAction SilentlyContinue
	}

	$userPath = [Environment]::GetEnvironmentVariable('Path', 'User')
	$entries = @()
	if ($userPath) { $entries = $userPath -split ';' | Where-Object { $_ } }
	if (-not ($entries | Where-Object { $_.TrimEnd('\\') -ieq $installDir.TrimEnd('\\') })) {
		[Environment]::SetEnvironmentVariable('Path', (($entries + $installDir) -join ';'), 'User')
		Write-Host "Added $installDir to your user PATH (open a new terminal to pick it up)."
	}
	if (-not (($env:Path -split ';') | Where-Object { $_.TrimEnd('\\') -ieq $installDir.TrimEnd('\\') })) {
		$env:Path = "$env:Path;$installDir"
	}

	Write-Host "Installed $target"
	Write-Host ''
	Write-Host 'Next: sign in (opens your browser):'
	Write-Host "  $name login"
	Write-Host 'Use it from an AI agent over MCP, e.g. Claude Code:'
	Write-Host "  claude mcp add $name -- $name mcp"
}
`;
}
