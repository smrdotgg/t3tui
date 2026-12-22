# Adds the app with a t3tui that is installed, opens it as a click does, and takes it away again.
# It needs the server of `node scripts/smoke.mjs --serve 8124`, and a folder with Mesa's DLLs:
#   scripts/try-app.ps1 <t3tui.exe> <screenshot.png> <mesa>
param([string]$T3tui, [string]$Picture, [string]$Mesa)
$ErrorActionPreference = "Stop"
Add-Type -AssemblyName System.Windows.Forms, System.Drawing
Add-Type @"
using System;
using System.Runtime.InteropServices;
public static class Win {
  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr window);
  [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr window, out Rect rect);
  [DllImport("user32.dll")] public static extern bool SetCursorPos(int x, int y);
  [DllImport("user32.dll")] public static extern void mouse_event(int flags, int x, int y, int data, int extra);
  [DllImport("user32.dll")] public static extern bool MoveWindow(IntPtr window, int x, int y, int width, int height, bool paint);
  public struct Rect { public int Left, Top, Right, Bottom; }
}
"@
function Save-Screen([string]$name) {
  $area = [Windows.Forms.Screen]::PrimaryScreen.Bounds
  $image = New-Object Drawing.Bitmap $area.Width, $area.Height
  [Drawing.Graphics]::FromImage($image).CopyFromScreen($area.Location, [Drawing.Point]::Empty, $area.Size)
  $image.Save($Picture.Replace(".png", "$name.png"))
}
function Open-App {
  $watch = [Diagnostics.Stopwatch]::StartNew()
  Start-Process $links[0]
  while (-not (Get-Process t3tui -ErrorAction SilentlyContinue)) {
    if ($watch.Elapsed.TotalSeconds -gt 40) { Save-Screen "-failed"; throw "t3tui did not start." }
    Start-Sleep -Milliseconds 20
  }
  "t3tui started after $($watch.ElapsedMilliseconds) ms"
  Start-Sleep 6
}
function Show-Memory {
  Get-Process t3tui, t3tui-window, WindowsTerminal, OpenConsole, conhost -ErrorAction SilentlyContinue |
    Format-Table Name, Id, @{ n = "MB"; e = { [int]($_.WorkingSet64 / 1MB) } }, @{ n = "Private MB"; e = { [int]($_.PrivateMemorySize64 / 1MB) } }, MainWindowTitle | Out-String
}
$links = @("Programs", "Desktop") | ForEach-Object { Join-Path ([Environment]::GetFolderPath($_)) "T3TUI.lnk" }
$fragment = "$env:LOCALAPPDATA\Microsoft\Windows Terminal\Fragments\t3tui\t3tui.json"
$window = Join-Path (Split-Path $T3tui) "window"
$ErrorActionPreference = "Continue"
& $T3tui "http://127.0.0.1:8124/pair#token=GOODCODE" 2>$null
& $T3tui servers
$ErrorActionPreference = "Stop"

"--- With no OpenGL, it opens in the system's terminal"
$said = & $T3tui app desktop
if ($LASTEXITCODE -ne 0) { throw "t3tui app failed." }
$said
if ($said -notmatch "Windows' own terminal") { throw "It did not say where it opens." }
foreach ($link in $links) { if (-not (Test-Path $link)) { throw "$link is missing." } }
$made = (New-Object -ComObject WScript.Shell).CreateShortcut($links[0])
"Shortcut: $($made.TargetPath) $($made.Arguments)"
$icon = New-Object Drawing.Icon ($made.IconLocation -replace ",0$"), 48, 48
"Icon size: $($icon.Width)"
Get-Content $fragment
Open-App
Save-Screen "-terminal"
Show-Memory
Get-Process t3tui | Stop-Process
Start-Sleep 2

"--- With OpenGL, it has its own window"
Copy-Item "$Mesa\*.dll" $window
$env:GALLIUM_DRIVER = "llvmpipe"
$said = & $T3tui app desktop
$said
if ($said -match "opens in") { throw "Its own window did not work." }
if (Test-Path $fragment) { throw "The profile was left behind." }
$made = (New-Object -ComObject WScript.Shell).CreateShortcut($links[0])
"Shortcut: $($made.TargetPath) $($made.Arguments)"
if ($made.TargetPath -ne (Join-Path $window "t3tui-window.exe")) { throw "The shortcut opens something else." }
Open-App
$own = Get-Process t3tui-window
Get-Process OpenConsole | Where-Object { $_.Path -like "$window*" } | ForEach-Object { "Console: $($_.Path)" }
[Win]::SetForegroundWindow($own.MainWindowHandle) | Out-Null
# All of it on the runner's small screen.
[Win]::MoveWindow($own.MainWindowHandle, 0, 0, 1024, 720, $true) | Out-Null
Start-Sleep 1
$rect = New-Object Win+Rect
[Win]::GetWindowRect($own.MainWindowHandle, [ref]$rect) | Out-Null
"Window: $($rect.Left),$($rect.Top) to $($rect.Right),$($rect.Bottom)"
Save-Screen ""
Show-Memory
$program = Get-Process t3tui
$before = $program.TotalProcessorTime
Start-Sleep 10
$program.Refresh()
"Left alone for 10 s, t3tui used $([int]($program.TotalProcessorTime - $before).TotalMilliseconds) ms of a processor"
# Types two lines, pastes a picture, and points at the sidebar's last row.
$image = New-Object Drawing.Bitmap 20, 20
[Windows.Forms.Clipboard]::SetImage($image)
[Windows.Forms.SendKeys]::SendWait("first line")
[Windows.Forms.SendKeys]::SendWait("+{ENTER}")
[Windows.Forms.SendKeys]::SendWait("second line")
[Windows.Forms.SendKeys]::SendWait("^v")
Start-Sleep 4
[Win]::SetCursorPos($rect.Left + 60, $rect.Bottom - 28) | Out-Null
[Win]::mouse_event(1, 2, 0, 0, 0)
Start-Sleep 1
Save-Screen "-typed"
# The right button, on the agent's message above the three rows that were typed.
[Win]::SetCursorPos($rect.Left + 380, $rect.Bottom - 143) | Out-Null
[Win]::mouse_event(8, 0, 0, 0, 0)
[Win]::mouse_event(16, 0, 0, 0, 0)
Start-Sleep 1
Save-Screen "-menu"
[Windows.Forms.SendKeys]::SendWait("{ESC}")
[Windows.Forms.SendKeys]::SendWait("%s")
Start-Sleep 2
Save-Screen "-usage"
Get-Process t3tui | Stop-Process
Start-Sleep 3
if (Get-Process t3tui-window -ErrorAction SilentlyContinue) { throw "The window stayed open." }

& $T3tui app remove
foreach ($link in $links) { if (Test-Path $link) { throw "$link was left behind." } }
if (Test-Path $fragment) { throw "The profile was left behind." }
