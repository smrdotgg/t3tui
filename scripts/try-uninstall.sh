#!/bin/sh
# Installs a release that is not out yet, and uninstalls it, in a home folder of its own:
#   scripts/try-uninstall.sh <folder with the release>
set -eu
node "$(dirname "$0")/serve.mjs" "$1" 8125 &
server=$!
work="$(mktemp -d)"
trap 'kill $server; rm -rf "$work"' EXIT
# Reached through a link, as some homes are.
mkdir "$work/real"
ln -s real "$work/home"
home="$work/home"
installer="$(cd "$(dirname "$0")/.." && pwd)/install.sh"
bin="$home/.local/bin"

fail() {
  echo "$1" >&2
  find "$home/" >&2
  exit 1
}
# With nothing of the machine's own, so it adds the app and changes the PATH as for a person.
as() {
  env -i HOME="$home" SHELL="$1" PATH=/usr/bin:/bin DISPLAY=:0 T3TUI_BASE_URL=http://127.0.0.1:8125 sh -c "$2"
}
install() {
  as "$1" "curl -fsS --retry 10 --retry-connrefused --retry-delay 1 http://127.0.0.1:8125/SHA256SUMS >/dev/null && sh '$installer'"
}

if [ "$(uname)" = Darwin ]; then profile="$home/.bash_profile"; else profile="$home/.bashrc"; fi
echo "alias ll='ls -l'" >"$profile"
cp "$profile" "$home/before"
mkdir -p "$home/.config/t3tui"
echo '{"servers":[{"id":"a","name":"box","base":"http://127.0.0.1:1","token":"made-up"}]}' >"$home/.config/t3tui/config.json"

echo "--- All of it, but for the servers"
install /bin/bash
grep -q '^# t3tui$' "$profile" || fail "The PATH was not changed."
if [ "$(uname)" = Darwin ]; then test -d "$home/Applications/T3TUI.app"; else test -f "$home/.local/share/applications/t3tui.desktop"; fi || fail "The app is missing."
as /bin/bash "'$bin/t3tui' uninstall"
cmp "$profile" "$home/before" || fail "The startup file is not what it was."
rm "$home/before"
left="$(cd "$home" && find . -type f ! -name .DS_Store | LC_ALL=C sort | tr '\n' ' ')"
[ "$left" = "./${profile##*/} ./.config/t3tui/config.json " ] || fail "This was left: $left"

echo "--- The servers too, beside a program of someone else's"
install /bin/zsh
echo mine >"$bin/other"
as /bin/zsh "'$bin/t3tui' uninstall --all"
[ -f "$bin/other" ] || fail "It removed another program."
grep -q '^# t3tui$' "$home/.zshrc" || fail "The other program lost its PATH."
[ ! -e "$home/.config/t3tui" ] || fail "The servers were left."
[ ! -e "$bin/t3tui" ] || fail "t3tui was left."
echo "ok  uninstalls"
