#!/bin/sh
# Puts the Blood compiler that t3tui is written for in a folder: sh scripts/get-blood.sh <folder>
set -eu
version=0.0.22
case "$(uname -sm)" in
  "Linux x86_64") name=linux-x86_64 sum=f2189452575967f00d754e8a9c67dc6a915f9d8e8110b65514dcf52547e20b7b ;;
  "Linux aarch64") name=linux-arm64 sum=2a40114ff137097ea3910351f8859762712af567d5d4387ccf92ed15071da468 ;;
  "Darwin arm64") name=macos-arm64 sum=c25990eff1787df0a1be04a66173f5f46c32d0c9c90766ec3b28a70d6f17d5c4 ;;
  *) echo "There is no Blood compiler for this computer." >&2; exit 1 ;;
esac
mkdir -p "$1"
curl -fsSL --retry 3 -o "$1/blood.tar.gz" "https://github.com/anomalyco/blood/releases/download/v$version/blood-$version-$name.tar.gz"
if command -v sha256sum >/dev/null; then echo "$sum  $1/blood.tar.gz" | sha256sum -c -; else echo "$sum  $1/blood.tar.gz" | shasum -a 256 -c -; fi
tar -xzf "$1/blood.tar.gz" -C "$1"
rm "$1/blood.tar.gz"
"$1/blood" --version
