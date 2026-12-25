#!/bin/sh
# Installs what T3 Desk is built with on Debian and Ubuntu, and says how to build it: sh scripts/desk-setup.sh
# A Mac needs nothing but Xcode's command line tools, and Windows is served by scripts/emit.sh.
set -eu
cd "$(dirname "$0")/.."

# What draws the window, in the version that Blood's `ui` is written for.
version=v29.0.1.1
case "$(uname -sm)" in
  "Linux x86_64") name=x86_64 sum=95a4d90c071005a98d03eab348beaa6b07e16eb00d1dcdb9f8348f75eb97ec5a ;;
  "Linux aarch64") name=aarch64 sum=015fcdf1dbae82e614a783cc38017e5399ae0927a889fe9b69c9b664bc61b47a ;;
  *) echo "This is for Linux on x86_64 and aarch64." >&2; exit 1 ;;
esac

# The C of `ui` is for Clang 19 or newer.
clang=clang
[ "$(echo __clang_major__ | clang -E -P - 2>/dev/null || echo 0)" -ge 19 ] || clang=clang-19
sudo apt-get update -q >/dev/null
sudo apt-get install -yq "$clang" unzip libxcb1-dev libxcb-randr0-dev libwayland-dev libxkbcommon-dev \
  libharfbuzz-dev libfreetype-dev libfontconfig-dev >/dev/null
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
curl -fsSL --retry 3 -o "$work/wgpu.zip" "https://github.com/gfx-rs/wgpu-native/releases/download/$version/wgpu-linux-$name-release.zip"
echo "$sum  $work/wgpu.zip" | sha256sum -c --quiet -
unzip -q "$work/wgpu.zip" 'include/*' lib/libwgpu_native.a -d "$work/wgpu"
sudo install -D -m 644 -t /usr/local/include/webgpu "$work"/wgpu/include/webgpu/*.h
# The static one, which ends up in the program.
sudo install -D -m 644 -t /usr/local/lib "$work/wgpu/lib/libwgpu_native.a"

# Beside Clang itself, as Blood takes a compiler's own headers only from there.
clang=$(readlink -f "$(command -v "$clang")")
sudo install -m 755 scripts/ui-cc.sh "$(dirname "$clang")/clang-ui"
# CC is for scripts/link.sh.
[ -z "${GITHUB_ENV:-}" ] || printf 'BLOOD_CC=%s\nCC=%s\n' "$(dirname "$clang")/clang-ui" "$clang" >>"$GITHUB_ENV"
echo "Blood finds it with: export BLOOD_CC=$(dirname "$clang")/clang-ui"
