# Makes T3 Desk for Windows and its package, from what scripts/emit.sh wrote:
#   scripts/desk-pack.ps1 <folder that emit.sh wrote> <folder for the package>
param([string]$Emitted, [string]$To)
$ErrorActionPreference = "Stop"
$version = [regex]::Match((Get-Content core/version.blood -Raw), 'VERSION: str = "(.*?)"').Groups[1].Value
$work = New-Item -ItemType Directory (Join-Path $env:RUNNER_TEMP "t3desk-pack") -Force
$inside = New-Item -ItemType Directory "$work\t3desk" -Force

# Its icon, its manifest, and what Explorer says of it.
Copy-Item desktop/pack/icons/t3desk.ico, desktop/pack/windows/t3desk.manifest $work
$numbers = ($version -replace "[-+].*") -replace "\.", ","
(Get-Content desktop/pack/windows/t3desk.rc) -replace "@VERSION@", $version -replace "@NUMBERS@", "$numbers,0" | Set-Content "$work\t3desk.rc"
$tools = Split-Path (Get-Command clang).Source
Push-Location $work
& "$tools\llvm-rc.exe" -no-preprocess -FO t3desk.res t3desk.rc
if ($LASTEXITCODE -ne 0) { throw "The resources did not compile." }
Pop-Location

scripts/link.ps1 $Emitted "$inside\t3desk.exe" "$work\t3desk.res"
Copy-Item -Recurse desktop/fonts "$inside\fonts"
# The system has emoji of its own.
Remove-Item "$inside\fonts\NotoEmoji*"
New-Item -ItemType Directory "$inside\licenses" -Force | Out-Null
Copy-Item desktop/pack/licenses/blood.txt "$inside\licenses"
Copy-Item LICENSE "$inside\licenses\t3desk.txt"
New-Item -ItemType Directory $To -Force | Out-Null
Compress-Archive -Force $inside "$To\t3desk-windows-x64.zip"
Get-ChildItem $To
