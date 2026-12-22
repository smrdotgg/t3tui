# Adds the app with a t3tui that is installed, opens it as a click does, and takes it away again:
#   scripts/try-app.ps1 <t3tui.exe> <screenshot.png>
param([string]$T3tui, [string]$Picture)
$ErrorActionPreference = "Stop"
Add-Type -AssemblyName System.Windows.Forms, System.Drawing
function Save-Screen([string]$path) {
  $area = [Windows.Forms.Screen]::PrimaryScreen.Bounds
  $image = New-Object Drawing.Bitmap $area.Width, $area.Height
  [Drawing.Graphics]::FromImage($image).CopyFromScreen($area.Location, [Drawing.Point]::Empty, $area.Size)
  $image.Save($path)
}
& $T3tui app desktop
if ($LASTEXITCODE -ne 0) { throw "t3tui app failed." }
$links = @("Programs", "Desktop") | ForEach-Object { Join-Path ([Environment]::GetFolderPath($_)) "T3TUI.lnk" }
foreach ($link in $links) { if (-not (Test-Path $link)) { throw "$link is missing." } }
$made = (New-Object -ComObject WScript.Shell).CreateShortcut($links[0])
"Shortcut: $($made.TargetPath) $($made.Arguments)"
"Icon: $($made.IconLocation)"
$icon = New-Object Drawing.Icon ($made.IconLocation -replace ",0$"), 48, 48
"Icon size: $($icon.Width)"
Get-Content "$env:LOCALAPPDATA\Microsoft\Windows Terminal\Fragments\t3tui\t3tui.json"
Start-Process $links[0]
$end = (Get-Date).AddSeconds(40)
while (-not (Get-Process t3tui -ErrorAction SilentlyContinue)) {
  if ((Get-Date) -gt $end) { Save-Screen $Picture; throw "t3tui did not start." }
  Start-Sleep -Milliseconds 500
}
Start-Sleep 6
$process = Get-Process t3tui
Save-Screen $Picture
"Running: $($process.Path)"
Get-Process WindowsTerminal, OpenConsole, conhost -ErrorAction SilentlyContinue | Format-Table Name, Id, MainWindowTitle | Out-String
$process | Stop-Process
Start-Sleep 1
& $T3tui app remove
foreach ($link in $links) { if (Test-Path $link) { throw "$link was left behind." } }
if (Test-Path "$env:LOCALAPPDATA\Microsoft\Windows Terminal\Fragments\t3tui") { throw "The profile was left behind." }
