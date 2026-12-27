#!/bin/sh
# One-shot installer shipped inside the public release ZIPs.
# 1. Detect the router package manager and check all plugin dependencies.
# 2. Auto-install missing dependencies via psportal-deps (before the package).
# 3. Install the OpenWrt packages bundled in this ZIP.
#
# Usage (as root on the OpenWrt router, from the extracted ZIP directory):
#   sh install.sh              # check + auto-heal dependencies, then install
#   sh install.sh --check      # dependency check only, install nothing
#   sh install.sh --no-update  # skip opkg/apk index refresh
set -e

DIR=$(cd "$(dirname "$0")" && pwd)
DEPS="$DIR/psportal-deps"
[ -f "$DEPS" ] || { echo "error: psportal-deps not found next to install.sh" >&2; exit 2; }

if command -v opkg >/dev/null 2>&1; then
	MANAGER=opkg
elif command -v apk >/dev/null 2>&1; then
	MANAGER=apk
else
	echo "error: neither opkg nor apk found (run this on the OpenWrt router)." >&2
	exit 2
fi

CHECK_ONLY=0
for arg in "$@"; do
	case "$arg" in
		--check|-c) CHECK_ONLY=1 ;;
	esac
done

echo "== [1/3] dependency check and auto-heal ($MANAGER) =="
if [ "$CHECK_ONLY" = 1 ]; then
	sh "$DEPS" --check "$@"
	echo "check-only mode: packages were not installed."
	exit 0
fi
sh "$DEPS" --auto "$@"

echo "== [2/3] installing packages from $DIR =="
COUNT=0
if [ "$MANAGER" = opkg ]; then
	for pkg in "$DIR"/*.ipk; do
		[ -f "$pkg" ] || continue
		opkg install "$pkg"
		COUNT=$((COUNT + 1))
	done
else
	for pkg in "$DIR"/*.apk; do
		[ -f "$pkg" ] || continue
		apk add --allow-untrusted "$pkg"
		COUNT=$((COUNT + 1))
	done
fi
[ "$COUNT" -gt 0 ] || { echo "error: no .$MANAGER package found in $DIR" >&2; exit 1; }

echo "== [3/3] next steps =="
echo "  Private assets (adbkey, leaf_key.pem, launcher APKs) are NOT in this"
echo "  public release. Stage them with /usr/bin/psportal-assets --dir DIR,"
echo "  then run /usr/bin/psportal-setup and /usr/bin/psportal-check."
echo "install.sh completed."
