#!/bin/sh
# Installs T3 Desk from a release that is not out yet, opens it on the demo server, uses it with the mouse
# and the keys, takes pictures and takes it away again:
#   sh scripts/try-desk.sh <folder with the release> <picture.png>
# On Linux it needs Xvfb, xdotool, ImageMagick and a Vulkan driver, such as Mesa's that draws without a
# card. On a Mac, what starts it has to be allowed to control the computer.
set -eu
release=$1
picture=$2
cd "$(dirname "$0")/.."
work=$(mktemp -d)
node scripts/serve.mjs "$release" 8126 &
files=$!
DEMO_LOG=1 node scripts/demo.mjs 4748 >"$work/demo.log" &
demo=$!
screen=
trap 'kill $files $demo $screen 2>/dev/null || true; rm -rf "$work"' EXIT
curl -fsS --retry 10 --retry-connrefused --retry-delay 1 -o /dev/null http://127.0.0.1:8126/SHA256SUMS
# In a home folder of its own, and not where a person has it.
unset XDG_DATA_HOME T3DESK_INSTALL
export HOME="$work/home with a space" T3TUI_HOME="$work/kept" T3DESK_BASE_URL=http://127.0.0.1:8126
mkdir "$HOME"
sh install-desk.sh

if [ "$(uname -s)" = Linux ]; then
  entry="$HOME/.local/share/applications/t3-desk.desktop"
  desktop-file-validate "$entry"
  Xvfb :9 -screen 0 1280x860x24 >/dev/null 2>&1 &
  screen=$!
  export DISPLAY=:9
  unset WAYLAND_DISPLAY
  sleep 2
  program="$HOME/.local/bin/t3desk"
  take() { import -window root "$1"; }
  # Places are those in the window, which is in the corner of this screen.
  click() { xdotool mousemove "$1" "$2" click 1; }
  text() { xdotool type --delay 30 "$1"; }
  enter() { xdotool key Return; }
  palette() { xdotool key ctrl+k; }
  toggle="24 22"
else
  program="$HOME/Applications/T3 Desk.app/Contents/MacOS/t3desk"
  codesign --verify --strict "$HOME/Applications/T3 Desk.app"
  take() { screencapture -x "$1"; }
  clang -Wall -Werror -o "$work/hand" scripts/mac-hand.c -framework ApplicationServices
  click() { "$work/hand" $app click "$1" "$2"; }
  text() { "$work/hand" $app type "$1"; }
  enter() { "$work/hand" $app key 36; }
  palette() { "$work/hand" $app key 40 cmd; }
  toggle="104 26"
fi
# until_there <text> <file> <what it means where it does not come>
until_there() {
  tries=0
  until grep -q "$1" "$2"; do
    tries=$((tries + 1))
    [ $tries -lt 20 ] || { take "${picture%.png}-failed.png"; tail -n 5 "$2"; echo "$3"; exit 1; }
    sleep 0.3
  done
}

link=$(sed -n 's/.*\(http[^ ]*token=[^ ]*\).*/\1/p' "$work/demo.log" | head -n 1)
"$program" "$link" >"$work/app.log" 2>&1 &
app=$!
sleep 8
take "$picture"
kill -0 $app || { cat "$work/app.log"; echo "It did not stay open."; exit 1; }
cat "$work/app.log"
grep -q '"base": "http://127.0.0.1:4748"' "$T3TUI_HOME/config.json" || { echo "It did not pair."; exit 1; }
ps -o rss=,command= -p $app

[ "$(uname -s)" != Linux ] || xdotool windowfocus "$(xdotool search --onlyvisible --pid $app | tail -n 1)"
text "typed by keys"
enter
until_there '"text":"typed by keys"' "$work/demo.log" "What was typed was not sent."
# The button that hides the sidebar is in the strip where a Mac has the title of a window.
click $toggle
until_there '"sidebar":false' "$T3TUI_HOME/desktop.json" "The button in the top strip did nothing."
click $toggle
until_there '"sidebar":true' "$T3TUI_HOME/desktop.json" "The button in the top strip did nothing the second time."
if [ "$(uname -s)" = Darwin ]; then
  before=$("$work/hand" $app where)
  "$work/hand" $app drag 700 26 740 46
  sleep 1
  after=$("$work/hand" $app where)
  echo "The window went from $before to $after."
  [ "$before" != "$after" ] || { echo "The top strip does not move the window."; exit 1; }
fi
book=$(ls "$T3TUI_HOME"/unsent/*.json)
text "not sent yet"
until_there "not sent yet" "$book" "What was written and not sent was not kept."
palette
sleep 1
take "${picture%.png}-palette.png"
# A second window leaves that alone. Once both have ended, without a word, the next one has it.
# books <how many> <the one with the text> <what the window said> <what it means where that does not come>
books() {
  tries=0
  until [ "$(ls "$T3TUI_HOME"/unsent/*.json | wc -l | tr -d " ")" = "$1" ] && grep -q "not sent yet" $2; do
    tries=$((tries + 1))
    [ $tries -lt 70 ] || { ls -l "$T3TUI_HOME/unsent"; cat "$3"; echo "$4"; exit 1; }
    sleep 0.3
  done
}
"$program" >"$work/second.log" 2>&1 &
second=$!
books 2 "$book" "$work/second.log" "A second window got in the way of the first."
kill $app $second
wait $app $second || true
"$program" >"$work/third.log" 2>&1 &
third=$!
books 1 "$T3TUI_HOME/unsent/*.json" "$work/third.log" "The next window did not go on with what was not sent."
kill $third
wait $third || true
# A window that shows nothing has few colors.
if command -v identify >/dev/null; then
  colors=$(identify -format %k "$picture")
  echo "The picture has $colors colors."
  [ "$colors" -gt 200 ] || { echo "The window is empty."; exit 1; }
fi
sh install-desk.sh remove
if [ "$(uname -s)" = Linux ]; then [ ! -e "$HOME/.local/share/t3desk" ] && [ ! -e "$entry" ]; else [ ! -e "$HOME/Applications/T3 Desk.app" ]; fi
echo "ok  T3 Desk installs, opens, pairs, takes keys and the mouse, and goes away"
