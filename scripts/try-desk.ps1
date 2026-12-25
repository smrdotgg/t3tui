# Installs T3 Desk from a release that is not out yet, opens it on the demo server, takes pictures and
# takes it away again: scripts/try-desk.ps1 <folder with the release> <picture.png>
# It is for a machine of GitHub's: the T3 Desk in the Start menu becomes this one, and is gone at the end.
param([string]$Release, [string]$Picture)
$ErrorActionPreference = "Stop"
Add-Type -AssemblyName System.Windows.Forms, System.Drawing
Add-Type @"
using System;
using System.Runtime.InteropServices;
public static class Win {
  [DllImport("user32.dll")] public static extern bool SetProcessDPIAware();
  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr window);
  [DllImport("user32.dll")] public static extern bool MoveWindow(IntPtr window, int x, int y, int width, int height, bool paint);
  [DllImport("user32.dll")] public static extern bool ClientToScreen(IntPtr window, ref System.Drawing.Point point);
  [DllImport("user32.dll")] public static extern void mouse_event(uint what, uint x, uint y, uint data, UIntPtr more);
}
"@ -ReferencedAssemblies System.Drawing
[Win]::SetProcessDPIAware() | Out-Null
$area = [Windows.Forms.Screen]::PrimaryScreen.Bounds
# Takes a picture, and says how many colors are in it.
function Save-Screen([string]$name) {
  $image = New-Object Drawing.Bitmap $area.Width, $area.Height
  [Drawing.Graphics]::FromImage($image).CopyFromScreen($area.Location, [Drawing.Point]::Empty, $area.Size)
  $image.Save($Picture.Replace(".png", "$name.png"))
  $colors = @{}
  for ($y = 0; $y -lt [Math]::Min(700, $area.Height); $y += 2) { for ($x = 0; $x -lt [Math]::Min(1000, $area.Width); $x += 2) { $colors[$image.GetPixel($x, $y).ToArgb()] = 1 } }
  $colors.Count
}
# Waits until there are so many books with what was not sent, of which this one has the text.
function Wait-Books([int]$many, [string]$which, [string]$else) {
  for ($i = 0; $i -lt 60; $i++) {
    $there = @(Get-ChildItem "$env:T3TUI_HOME\unsent\*.json")
    # One can go, or be written again, while it is read.
    $text = Get-Content $which -Raw -ErrorAction SilentlyContinue
    if ($there.Count -eq $many -and "$text" -match "not sent yet") { return }
    Start-Sleep -Milliseconds 400
  }
  Get-ChildItem "$env:T3TUI_HOME\unsent" | Format-Table Name, Length | Out-String | Write-Host
  throw $else
}
$files = Start-Process node -ArgumentList "scripts/serve.mjs", $Release, "8126" -PassThru -NoNewWindow
$env:DEMO_LOG = "1"
$said = "$env:RUNNER_TEMP\demo.log"
$demo = Start-Process node -ArgumentList "scripts/demo.mjs", "4748" -PassThru -NoNewWindow -RedirectStandardOutput $said
Start-Sleep 3
try {
  # With what it keeps in a folder of its own, and not where a person has it.
  $env:T3TUI_HOME = Join-Path $env:RUNNER_TEMP "kept"
  $env:T3DESK_BASE_URL = "http://127.0.0.1:8126"
  $env:T3DESK_INSTALL = Join-Path $env:RUNNER_TEMP "desk with a space"
  $installer = Get-Content install-desk.ps1 -Raw
  Invoke-Expression $installer
  $exe = Join-Path $env:T3DESK_INSTALL "t3desk\t3desk.exe"
  $about = (Get-Item $exe).VersionInfo
  $about | Format-List ProductName, FileVersion | Out-String
  if ($about.ProductName -ne "T3 Desk") { throw "It does not say what it is." }
  $link = Join-Path ([Environment]::GetFolderPath("Programs")) "T3 Desk.lnk"
  if (-not (Test-Path $link)) { throw "It is not in the Start menu." }

  $app = Start-Process $exe -ArgumentList "http://127.0.0.1:4748/pair#token=GOODCODE" -PassThru -RedirectStandardError "$env:RUNNER_TEMP\desk.log"
  Start-Sleep 10
  $app.Refresh()
  Get-Content "$env:RUNNER_TEMP\desk.log"
  if ($app.HasExited) { Save-Screen "-failed"; throw "It did not stay open: $($app.ExitCode)" }
  "Window: $($app.MainWindowTitle), $([int]($app.WorkingSet64 / 1MB)) MB"
  [Win]::MoveWindow($app.MainWindowHandle, 0, 0, [Math]::Min(1240, $area.Width), [Math]::Min(820, $area.Height - 40), $true) | Out-Null
  [Win]::SetForegroundWindow($app.MainWindowHandle) | Out-Null
  Start-Sleep 2
  $colors = Save-Screen ""
  "The picture has $colors colors."
  if ($colors -lt 200) { throw "The window is empty." }
  if ((Get-Content "$env:T3TUI_HOME\config.json" -Raw) -notmatch "127.0.0.1:4748") { throw "It did not pair." }
  # Again, over the one that is open, with one file that is another.
  Add-Content "$env:T3DESK_INSTALL\t3desk\licenses\t3desk.txt" "x"
  Set-Content "$env:T3DESK_INSTALL\mine.txt" "x"
  Invoke-Expression $installer
  if ((Get-Content "$env:T3DESK_INSTALL\t3desk\licenses\t3desk.txt" -Tail 1) -eq "x") { throw "It did not replace a file." }
  Get-ChildItem "$env:T3DESK_INSTALL\t3desk" -Recurse -File | ForEach-Object FullName
  [Win]::SetForegroundWindow($app.MainWindowHandle) | Out-Null
  [Windows.Forms.SendKeys]::SendWait("typed by keys{ENTER}")
  Start-Sleep 2
  Save-Screen "-typed" | Out-Null
  if (-not (Select-String -LiteralPath $said -SimpleMatch '"text":"typed by keys"' -Quiet)) { throw "What was typed was not sent." }
  # The button that hides the sidebar.
  $corner = New-Object Drawing.Point 24, 22
  [Win]::ClientToScreen($app.MainWindowHandle, [ref]$corner) | Out-Null
  [Windows.Forms.Cursor]::Position = $corner
  [Win]::mouse_event(2, 0, 0, 0, [UIntPtr]::Zero)
  [Win]::mouse_event(4, 0, 0, 0, [UIntPtr]::Zero)
  Start-Sleep 2
  if ((Get-Content "$env:T3TUI_HOME\desktop.json" -Raw) -notmatch '"sidebar":false') { Save-Screen "-failed" | Out-Null; throw "The button in the top strip did nothing." }
  $books = "$env:T3TUI_HOME\unsent\*.json"
  $book = (Get-ChildItem $books).FullName
  [Windows.Forms.SendKeys]::SendWait("not sent yet")
  Start-Sleep 3
  if ((Get-Content $book -Raw) -notmatch "not sent yet") { throw "What was written and not sent was not kept." }
  [Windows.Forms.SendKeys]::SendWait("^k")
  Start-Sleep 1
  Save-Screen "-palette" | Out-Null
  [Windows.Forms.SendKeys]::SendWait("{ESC}")
  $app.Refresh()
  $before = $app.TotalProcessorTime
  Start-Sleep 10
  $app.Refresh()
  "Left alone for 10 s, it used $([int]($app.TotalProcessorTime - $before).TotalMilliseconds) ms of a processor"
  # A second window leaves what was not sent alone. Once both have ended, without a word, the next one has it.
  $second = Start-Process $exe -PassThru
  Wait-Books 2 $book "A second window got in the way of the first."
  Stop-Process $app, $second
  $app.WaitForExit()
  $second.WaitForExit()
  $third = Start-Process $exe -PassThru
  Wait-Books 1 $books "The next window did not go on with what was not sent."
  Stop-Process $third
  $third.WaitForExit()
  $env:T3DESK_REMOVE = "1"
  Invoke-Expression $installer
  if ((Test-Path (Split-Path $exe)) -or (Test-Path $link)) { throw "It was left behind." }
  if (-not (Test-Path "$env:T3DESK_INSTALL\mine.txt")) { throw "It took what is not its own." }
  "ok  T3 Desk installs, opens, pairs and goes away"
} finally {
  Stop-Process $files, $demo -ErrorAction SilentlyContinue
}
