#!/usr/bin/env bash
#
# Adds .github/workflows/deploy-follows-main.yml, which deploys a merge into
# main, to an app that can use it: a private repository in the lurking-walrus
# organization. Anywhere else it changes nothing, because the workflow it calls
# cannot be read from there. setup-branch-protection.sh runs this.
#
# Usage:
#   scripts/add-deploy-follows-main.sh                # infers owner/repo from `origin`
#   scripts/add-deploy-follows-main.sh <owner>/<repo>
#
# Requires the `gh` CLI. It only writes the file: commit it with a pull request.
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
CALLER=".github/workflows/deploy-follows-main.yml"

if [ -e "$ROOT_DIR/$CALLER" ]; then
	echo "✓ $CALLER is already here; left as it is."
	exit 0
fi

REPO="${1:-$(cd "$ROOT_DIR" && gh repo view --json nameWithOwner --jq .nameWithOwner)}"
info="$(gh api "repos/$REPO" --jq '"\(.private) \(.owner.login)"')"
read -r private owner <<<"$info"

if [ "$private" != "true" ] || [ "$(printf '%s' "$owner" | tr '[:upper:]' '[:lower:]')" != "lurking-walrus" ]; then
	echo "→ $REPO is not a private lurking-walrus repository: $CALLER not added."
	echo "  To deploy on merge there, see docs/setup/deployment.md (\"Deploy\")."
	exit 0
fi

# The file goes into this checkout, so this checkout has to be that repository.
origin="$(git -C "$ROOT_DIR" remote get-url origin 2>/dev/null || true)"
origin="$(printf '%s' "${origin%.git}" | tr '[:upper:]' '[:lower:]')"
wanted="$(printf '%s' "$REPO" | tr '[:upper:]' '[:lower:]')"
case "$origin" in
*[:/]"$wanted") ;;
*)
	echo "✗ This checkout's origin is not $REPO, so $CALLER was not added." >&2
	echo "  Run this script from a checkout of $REPO." >&2
	exit 1
	;;
esac

cp "$ROOT_DIR/templates/workflows/deploy-follows-main.yml" "$ROOT_DIR/$CALLER"
echo "✓ Added $CALLER. Commit it with a pull request: until it is merged, nothing deploys on merge."
