# Checks that clicks reach t3tui in Alacritty as people download it, and that t3tui says so when they do
# not. It needs the server of `node scripts/smoke.mjs --serve 8124`, node-pty, and a folder with Mesa's DLLs:
#   scripts/try-mouse.ps1 <t3tui.exe> <screenshot.png> <mesa>
param([string]$T3tui, [string]$Picture, [string]$Mesa)
$ErrorActionPreference = "Stop"
Add-Type -AssemblyName System.Windows.Forms, System.Drawing
Add-Type @"
using System;
using System.Runtime.InteropServices;
public static class Mouse {
  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr window);
  [DllImport("user32.dll")] public static extern bool GetClientRect(IntPtr window, out Rect rect);
  [DllImport("user32.dll")] public static extern bool ClientToScreen(IntPtr window, ref Spot at);
  [DllImport("user32.dll")] public static extern bool SetCursorPos(int x, int y);
  [DllImport("user32.dll")] public static extern void mouse_event(int flags, int x, int y, int data, int extra);
  public struct Rect { public int Left, Top, Right, Bottom; }
  public struct Spot { public int X, Y; }
}
"@
function Save-Screen([string]$name) {
  $area = [Windows.Forms.Screen]::PrimaryScreen.Bounds
  $image = New-Object Drawing.Bitmap $area.Width, $area.Height
  [Drawing.Graphics]::FromImage($image).CopyFromScreen($area.Location, [Drawing.Point]::Empty, $area.Size)
  $image.Save($Picture.Replace(".png", "-$name.png"))
}
function Get-Config { Get-Content "$env:T3TUI_HOME\config.json" -Raw | ConvertFrom-Json }
function Wait-Until([string]$what, [scriptblock]$check, [int]$seconds = 15) {
  $watch = [Diagnostics.Stopwatch]::StartNew()
  while (-not (& $check)) {
    if ($watch.Elapsed.TotalSeconds -gt $seconds) { Save-Screen "failed"; throw "$what did not happen." }
    Start-Sleep -Milliseconds 100
  }
}
# Alacritty with nothing beside it but what draws, so it uses the console that Windows has.
function Open-Alacritty([string]$command) {
  $process = Start-Process $alacritty -PassThru -ArgumentList "-o window.dimensions={columns=104,lines=30} -o window.position={x=0,y=0} -e $command"
  Wait-Until "The start of t3tui" { Get-Process t3tui -ErrorAction SilentlyContinue } 40
  Start-Sleep 5
  $process.Refresh()
  [Mouse]::SetForegroundWindow($process.MainWindowHandle) | Out-Null
  Start-Sleep 1
  $process
}
# Goes to a cell, by way of others.
function Move-Mouse($process, [int]$column, [int]$row) {
  $rect = New-Object Mouse+Rect
  $corner = New-Object Mouse+Spot
  [Mouse]::GetClientRect($process.MainWindowHandle, [ref]$rect) | Out-Null
  [Mouse]::ClientToScreen($process.MainWindowHandle, [ref]$corner) | Out-Null
  $x = $corner.X + [int](($column + 0.5) * $rect.Right / 104)
  $y = $corner.Y + [int](($row + 0.5) * $rect.Bottom / 30)
  foreach ($away in 8, 7, 6, 5, 4, 3, 2, 1, 0) {
    [Mouse]::SetCursorPos($x + 65 * $away, $y + 30 * $away) | Out-Null
    [Mouse]::mouse_event(1, 1, 0, 0, 0)
    Start-Sleep -Milliseconds 150
  }
}
# The button that hides the sidebar.
function Click-Sidebar($process) {
  Move-Mouse $process 31 0
  [Mouse]::mouse_event(2, 0, 0, 0, 0)
  [Mouse]::mouse_event(4, 0, 0, 0, 0)
}
function Close-All {
  Get-Process t3tui, alacritty, t3tui-window -ErrorAction SilentlyContinue | Stop-Process -Force
  Start-Sleep 2
}

$env:GALLIUM_DRIVER = "llvmpipe"
$env:T3TUI_HOME = Join-Path $env:RUNNER_TEMP "mouse-home"
$folder = Join-Path $env:RUNNER_TEMP "stock"
New-Item -ItemType Directory -Force $folder, $env:T3TUI_HOME | Out-Null
$alacritty = "$folder\alacritty.exe"
curl.exe -fsSL --retry 3 -o $alacritty https://github.com/alacritty/alacritty/releases/download/v0.17.0/Alacritty-v0.17.0-portable.exe
if ((Get-FileHash $alacritty).Hash -ne "5ad70ddc5c2a2bfe84084a2c4c73558e9360914f035a902d7a69277be7249f1f") { throw "Alacritty is not what it was." }
Copy-Item "$Mesa\*.dll" $folder
Copy-Item "$Mesa\*.dll" (Join-Path (Split-Path $T3tui) "window")
"Windows $([Environment]::OSVersion.Version)"
$ErrorActionPreference = "Continue"
& $T3tui "http://127.0.0.1:8124/pair#token=GOODCODE" 2>$null
$ErrorActionPreference = "Stop"
if (-not (Get-Config).sidebar) { throw "There is no sidebar to hide." }

"--- A click arrives"
$process = Open-Alacritty $T3tui
Click-Sidebar $process
Wait-Until "The click" { -not (Get-Config).sidebar }
Save-Screen "click"
Close-All

"--- A terminal that keeps the mouse is told"
$process = Open-Alacritty "node $((Resolve-Path scripts/keep-mouse.mjs).Path) $T3tui"
Save-Screen "kept-before"
Click-Sidebar $process
Start-Sleep 1
Save-Screen "kept"
[Windows.Forms.SendKeys]::SendWait("%m")
Wait-Until "T3TUI's own window" { Get-Process t3tui-window -ErrorAction SilentlyContinue | Where-Object MainWindowTitle }
Start-Sleep 4
Save-Screen "kept-window"
Get-Process t3tui-window | Stop-Process -Force
Start-Sleep 2
[Mouse]::SetForegroundWindow($process.MainWindowHandle) | Out-Null
[Windows.Forms.SendKeys]::SendWait("{ESC}")
Wait-Until "Hiding the notice" { -not (Get-Config).mouseNotice }
Save-Screen "kept-hidden"
Close-All
# The pairing above ends with 1, for want of a terminal.
exit 0
