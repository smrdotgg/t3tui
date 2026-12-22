#!/bin/sh
# Adds the app with a t3tui that is installed, opens it as a click does, and takes it away again:
#   sh scripts/try-app.sh <t3tui> <screenshot.png>
set -eu
t3tui="$1"
"$t3tui" app
if [ "$(uname -s)" = Linux ]; then
  entry="$HOME/.local/share/applications/t3tui.desktop"
  desktop-file-validate "$entry"
  "$t3tui" app remove
  test ! -e "$entry"
  exit
fi
app="$HOME/Applications/T3TUI.app"
plutil -lint "$app/Contents/Info.plist"
iconutil -c iconset -o "$(mktemp -d)/T3TUI.iconset" "$app/Contents/Resources/T3TUI.icns"
running() {
  pgrep -f "^$t3tui" >/dev/null
}
open "$app"
tries=0
until running; do
  tries=$((tries + 1))
  test $tries -lt 60 || { echo "t3tui did not start"; screencapture -x "$2"; exit 1; }
  sleep 0.5
done
sleep 4
running
screencapture -x "$2"
pkill -f "^$t3tui"
# One that ends well closes its window.
printf '#!/bin/sh\nsleep 2\n' >"$app/Contents/Resources/fake"
chmod +x "$app/Contents/Resources/fake"
sed -i '' "s|^'.*t3tui'\$|'$app/Contents/Resources/fake'|" "$app/Contents/Resources/T3TUI.command"
grep -q fake "$app/Contents/Resources/T3TUI.command"
windows() {
  osascript -e 'tell application "Terminal" to count windows' || echo unknown
}
before="$(windows)"
open "$app"
sleep 1.5
during="$(windows)"
sleep 5
echo "Terminal windows before, during and after: $before $during $(windows)"
screencapture -x "${2%.png}-after.png"
"$t3tui" app remove
test ! -e "$app"
