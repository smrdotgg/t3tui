#!/bin/sh
# Puts the Blood compiler that t3tui is written for in a folder: sh scripts/get-blood.sh <folder>
set -eu
version=0.0.19
case "$(uname -sm)" in
  "Linux x86_64") name=linux-x86_64 sum=1ed9c1a22f26a5de04901a0cd2ac4e5dc86fc74dc1151231d30cc01f88a1b9c8 ;;
  "Linux aarch64") name=linux-arm64 sum=248d179c4d42c238a05ab8508b5de2c9ee32782290532274e8056393e46d1e90 ;;
  "Darwin arm64") name=macos-arm64 sum=7cbb55dae59d7224e2d1fb1c6a204a4d360105c258f7a8a0e463637ced922128 ;;
  *) echo "There is no Blood compiler for this computer." >&2; exit 1 ;;
esac
mkdir -p "$1"
curl -fsSL --retry 3 -o "$1/blood.tar.gz" "https://github.com/anomalyco/blood/releases/download/v$version/blood-$version-$name.tar.gz"
if command -v sha256sum >/dev/null; then echo "$sum  $1/blood.tar.gz" | sha256sum -c -; else echo "$sum  $1/blood.tar.gz" | shasum -a 256 -c -; fi
tar -xzf "$1/blood.tar.gz" -C "$1"
rm "$1/blood.tar.gz"
"$1/blood" --version
