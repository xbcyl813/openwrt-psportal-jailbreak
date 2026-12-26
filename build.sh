#!/bin/bash
# Reproducible build of openwrt-psportal-jailbreak for 24.10.5 (ipk) and 25.12.7 (apk).
# Requires Docker image openwrt-sdk-builder:latest and named volume pspp-openwrt-sdks.
set -e
# Git Bashpwd returns /d/... which native Windows python3 misreads as D:\d\...;
# use pwd -W when available so both python3 and docker get a Windows path.
HERE="$(cd "$(dirname "$0")" && (pwd -W 2>/dev/null || pwd))"

# Optional: `bash build.sh --sync` first pulls upstream qLiteOut assets
# (see scripts/sync-upstream.py), then builds with the synced assets.
if [ "${1:-}" = "--sync" ]; then
	shift
	python3 "$HERE/scripts/sync-upstream.py" --sync
fi

python3 "$HERE/scripts/prepare-package.py" "$@"
python3 "$HERE/scripts/build-lmo.py"

for VER in 24.10.5 25.12.7; do
	echo "=== building $VER ==="
	MSYS_NO_PATHCONV=1 docker run --rm \
		-v pspp-openwrt-sdks:/sdks \
		-v "$HERE:/pkg:ro" \
		-v "$HERE/out:/out" \
		openwrt-sdk-builder:latest \
		bash /pkg/scripts/build-sdk.sh "$VER"
done
ls -lh "$HERE/out"
