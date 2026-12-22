#!/bin/sh
# Adds the app with a t3tui that is installed, opens it as a click does, and takes it away again.
# It needs the server of `node scripts/smoke.mjs --serve 8124`:
#   sh scripts/try-app.sh <t3tui> <screenshot.png>
set -eu
t3tui="$1"
picture="${2%.png}"
curl -fsS --retry 10 --retry-connrefused --retry-delay 1 -o /dev/null http://127.0.0.1:8124/.well-known/t3/environment
"$t3tui" 'http://127.0.0.1:8124/pair#token=GOODCODE' </dev/null >/dev/null 2>&1 || true
"$t3tui" servers
running() {
  pgrep -f "^$t3tui" >/dev/null
}
# until_running <how to take a picture of the failure...>
until_running() {
  tries=0
  until running; do
    tries=$((tries + 1))
    test $tries -lt 60 || { echo "t3tui did not start"; "$@"; exit 1; }
    sleep 0.5
  done
  sleep 4
  running
}
until_gone() {
  tries=0
  while pgrep -f "$1" >/dev/null; do
    tries=$((tries + 1))
    test $tries -lt 20 || { echo "$1 is still open"; exit 1; }
    sleep 0.5
  done
}

if [ "$(uname -s)" = Linux ]; then
  entry="$HOME/.local/share/applications/t3tui.desktop"
  "$t3tui" app
  desktop-file-validate "$entry"
  grep -q '^Terminal=true$' "$entry"
  # With Alacritty installed, it opens in that.
  sudo apt-get install -y alacritty libxkbcommon-x11-0 >/dev/null
  "$t3tui" app
  desktop-file-validate "$entry"
  grep -q '^Terminal=false$' "$entry"
  Xvfb :9 -screen 0 1400x900x24 >/dev/null 2>&1 &
  export DISPLAY=:9 LIBGL_ALWAYS_SOFTWARE=1
  sleep 2
  sh -c "$(sed -n 's/^Exec=//p' "$entry")" &
  until_running import -window root "$picture.png"
  import -window root "$picture.png"
  pkill -f "^$t3tui"
  until_gone "alacritty --class t3tui"
  "$t3tui" app remove
  test ! -e "$entry"
  exit
fi

app="$HOME/Applications/T3TUI.app"
window="$HOME/.local/share/t3tui/window"

"$t3tui" app
plutil -lint "$app/Contents/Info.plist"
iconutil -c iconset -o "$(mktemp -d)/T3TUI.iconset" "$app/Contents/Resources/T3TUI.icns"
codesign --verify --verbose "$window/alacritty"
open "$app"
until_running screencapture -x "$picture.png"
screencapture -x "$picture.png"
ps -axo rss,comm | grep -E "alacritty|t3tui" | grep -v grep
pkill -f "^$t3tui"
# The window closes with it.
until_gone "$app/Contents/MacOS/alacritty"

# Without a window of its own, it opens in Terminal.
mv "$window" "$window.away"
"$t3tui" app
open "$app"
until_running screencapture -x "$picture-terminal.png"
screencapture -x "$picture-terminal.png"
ps -axo rss,comm | grep -E "Terminal.app|t3tui" | grep -v grep
pkill -f "^$t3tui"
mv "$window.away" "$window"

"$t3tui" app remove
test ! -e "$app"
