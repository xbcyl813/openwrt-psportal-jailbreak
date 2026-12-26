#!/bin/bash
# Run inside openwrt-sdk-builder with:
#   -v <named-volume>:/sdks   (case-sensitive Linux FS holding both SDKs)
#   -v <package-dir>:/pkg:ro
#   -v <out-dir>:/out
# Usage: build-sdk.sh 24.10.5 | 25.12.7
set -e

VER="${1:?usage: build-sdk.sh <24.10.5|25.12.7>}"
PKG="openwrt-psportal-jailbreak"
I18N="luci-i18n-psportal-jailbreak-zh-cn"
SDK="/sdks/sdk-$VER"
[ -f "$SDK/Makefile" ] || { echo "SDK missing: $SDK" >&2; exit 1; }

apt-get update -qq >/dev/null
apt-get install -y -qq gawk >/dev/null

export FORCE=1
rm -rf "$SDK/package/$PKG"
mkdir -p "$SDK/package/$PKG"
cp -a "/pkg/$PKG/." "$SDK/package/$PKG/"
rm -rf "$SDK/bin/packages" "$SDK/build_dir/target-"*/"$PKG"* "$SDK/build_dir/target-"*/"$I18N"*

cd "$SDK"
printf '%s\n' \
	CONFIG_HAVE_DOT_CONFIG=y \
	CONFIG_ALL=n \
	CONFIG_ALL_NONSHARED=n \
	CONFIG_ALL_KMODS=n \
	CONFIG_PACKAGE_python3=m \
	CONFIG_PACKAGE_python3-openssl=m \
	"CONFIG_PACKAGE_${PKG}=m" \
	"CONFIG_PACKAGE_${I18N}=m" \
	> .config

make -r -s prepare-tmpinfo
make -r -s scripts/config/conf
./scripts/config/conf --defconfig=.config Config.in || true

export TOPDIR="$SDK"
export OPENWRT_BUILD=1
export GNU_HOST_NAME="$(scripts/config.guess)"
export HOST_OS="$(uname)"
export HOST_ARCH="$(uname -m)"
export PATH="$SDK/staging_dir/host/bin:$SDK/staging_dir/hostpkg/bin:$PATH"

make -r -C "package/$PKG" compile V=s

mkdir -p /out
FOUND=0
while IFS= read -r f; do
	cp -v "$f" /out/
	FOUND=1
done < <(find bin/packages -type f \( -name "${PKG}*.ipk" -o -name "${PKG}*.apk" -o -name "${I18N}*.ipk" -o -name "${I18N}*.apk" \))
[ "$FOUND" = 1 ] || { echo "ERROR: no ipk/apk produced" >&2; exit 1; }
echo "BUILD_OK $VER"
