# Installs a release that is not out yet, and uninstalls it. It needs `node scripts/serve.mjs <folder> 8123`.
$ErrorActionPreference = "Stop"
$env:T3TUI_BASE_URL = "http://127.0.0.1:8123"
$env:T3TUI_NO_MODIFY_PATH = $null
$env:T3TUI_NO_APP = $null
$env:T3TUI_HOME = Join-Path $env:RUNNER_TEMP "gone-home"
$dir = Join-Path $env:RUNNER_TEMP "gone"
$env:T3TUI_INSTALL = $dir
$link = Join-Path ([Environment]::GetFolderPath("Programs")) "T3TUI.lnk"
$fragment = "$env:LOCALAPPDATA\Microsoft\Windows Terminal\Fragments\t3tui"
function Get-Path { (Get-Item HKCU:\Environment).GetValue("Path", "", "DoNotExpandEnvironmentNames").TrimEnd(";") }
function Wait-Until([string]$what, [scriptblock]$check) {
  for ($try = 0; -not (& $check); $try++) {
    if ($try -gt 100) { Get-ChildItem $dir -Recurse -Force | Format-Table FullName | Out-String; throw "$what did not happen." }
    Start-Sleep -Milliseconds 200
  }
}
function Install {
  Invoke-RestMethod http://127.0.0.1:8123/install.ps1 | Invoke-Expression
  if (-not (Test-Path $link)) { throw "The app is missing." }
  if ((Get-Path) -notlike "*$dir*") { throw "The PATH was not changed." }
}
$before = Get-Path
New-Item -ItemType Directory -Force $env:T3TUI_HOME | Out-Null
$config = "$env:T3TUI_HOME\config.json"
Set-Content $config '{"servers":[{"id":"a","name":"box","base":"http://127.0.0.1:1","token":"made-up"}]}'

"--- All of it, but for the servers"
Install
& "$dir\t3tui.exe" uninstall
if ($LASTEXITCODE -ne 0) { throw "It failed." }
Wait-Until "Removing $dir" { -not (Test-Path $dir) }
if ((Get-Path) -ne $before) { throw "PATH is not what it was: $(Get-Path)" }
if ((Get-Item HKCU:\Environment).GetValueNames() -contains "T3TUI_PATH_CHANGED") { throw "The marker was left behind." }
if ((Test-Path $link) -or (Test-Path $fragment)) { throw "The app was left behind." }
if ((Get-ChildItem $env:T3TUI_HOME).Name -ne "config.json") { throw "The servers did not stay by themselves." }

"--- The servers too, beside a program of someone else's"
Install
Set-Content "$dir\other.txt" "mine"
& "$dir\t3tui.exe" uninstall --all
if ($LASTEXITCODE -ne 0) { throw "It failed." }
Wait-Until "Removing t3tui" { (Get-ChildItem $dir -Force).Name -eq "other.txt" -and @(Get-ChildItem $dir -Force).Count -eq 1 }
if ((Get-Path) -notlike "*$dir*") { throw "The other program lost its PATH." }
if (Test-Path $env:T3TUI_HOME) { throw "The servers were left behind." }
if (Test-Path $link) { throw "The app was left behind." }
"ok  uninstalls"
exit 0
