#!/bin/sh
# Makes the package of T3 Desk for this system, from the program that scripts/link.sh made:
#   sh scripts/desk-pack.sh <name> <program> <folder>
# <name> is that of scripts/emit.sh, such as linux-x64. It writes <folder>/t3desk-<name>.tar.gz.
set -eu
name=$1
program=$2
to=$3
version=$(sed -n 's/^pub const VERSION: str = "\(.*\)"/\1/p' core/version.blood)
pack=desktop/pack
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
mkdir -p "$to"

# licenses <folder> <each file>
licenses() {
  into=$1
  shift
  mkdir -p "$into"
  for each in "$@"; do cp "$pack/licenses/$each.txt" "$into/"; done
  cp LICENSE "$into/t3desk.txt"
}

case "$name" in
  linux-*)
    top=t3desk
    mkdir -p "$work/$top/icons"
    cp "$program" "$work/$top/t3desk"
    chmod 755 "$work/$top/t3desk"
    cp -R desktop/fonts "$work/$top/fonts"
    cp "$pack"/icons/*.png "$pack/icons/t3desk.svg" "$work/$top/icons/"
    cp "$pack/linux/t3-desk.desktop" "$work/$top/"
    licenses "$work/$top/licenses" blood wgpu-native libxcb
    ;;
  macos-*)
    top="T3 Desk.app"
    inside="$work/$top/Contents"
    mkdir -p "$inside/MacOS" "$inside/Resources"
    cp "$program" "$inside/MacOS/t3desk"
    chmod 755 "$inside/MacOS/t3desk"
    sed "s/@VERSION@/$version/g" "$pack/macos/Info.plist" >"$inside/Info.plist"
    printf 'APPL????' >"$inside/PkgInfo"
    cp "$pack/icons/t3desk.icns" "$inside/Resources/"
    cp -R desktop/fonts "$inside/Resources/fonts"
    # The system has emoji of its own.
    rm "$inside/Resources/fonts"/NotoEmoji*
    licenses "$inside/Resources/licenses" blood
    plutil -lint "$inside/Info.plist"
    # Signed by nobody in particular: that takes an account with Apple.
    codesign --force --sign - --timestamp=none "$work/$top"
    codesign --verify --strict "$work/$top"
    ;;
  *) echo "desk-pack.sh packs for Linux and macOS, not for $name." >&2; exit 1 ;;
esac
tar -C "$work" -czf "$to/t3desk-$name.tar.gz" "$top"
ls -l "$to/t3desk-$name.tar.gz"
