# Makes the program from what scripts/emit.sh wrote, on Windows:
#   scripts/link.ps1 <folder> <program> [<resources.res>]
# With resources, as T3 Desk has them, it is a program with a window and not one of a terminal.
param([string]$Folder, [string]$Program, [string]$Resources)
$ErrorActionPreference = "Stop"
$temp = if ($env:RUNNER_TEMP) { $env:RUNNER_TEMP } else { [IO.Path]::GetTempPath() }
$manifest = Get-Content "$Folder\MANIFEST.txt"
$objects = New-Item -ItemType Directory (Join-Path $temp "t3-objects-$([Guid]::NewGuid())")
$sources = @($manifest | ForEach-Object { if ($_ -match "^(\d{4}-\S+\.ll) \d") { $Matches[1] } })
$flags = ($manifest | Where-Object { $_ -like "cflags: *" }).Substring(8).Trim() -split "\s+"
$sources | ForEach-Object -ThrottleLimit ([Environment]::ProcessorCount) -Parallel {
  & clang -c @using:flags "$using:Folder\$_" -o "$using:objects\$_.obj"
  if ($LASTEXITCODE -ne 0) { throw "$_ did not compile." }
}
# The C of the packages, each with the flags that are named before it.
$native = @()
$manifest | ForEach-Object {
  if ($_ -match "^native-cflags: (.*)") {
    $native = $Matches[1].Trim() -split "\s+"
  } elseif ($_ -match "^native-src: (\S+) \d") {
    & clang -c @native "$Folder\$($Matches[1])" -o "$objects\native-$($Matches[1] -replace '/', '-').obj"
    if ($LASTEXITCODE -ne 0) { throw "$_ did not compile." }
  }
}
$list = "$objects\objects.rsp"
Get-ChildItem $objects -Filter *.obj | ForEach-Object { '"' + $_.FullName.Replace("\", "/") + '"' } | Set-Content $list
# The part of the C library that Windows does not have is in the program, so there is nothing to install first.
$libraries = "libcmt", "libvcruntime", "ucrt", "kernel32", "synchronization", "bcrypt", "ws2_32", "legacy_stdio_definitions", "user32", "gdi32"
$more = @()
if ($Resources) {
  $libraries += "d3d12", "dxgi", "dwrite", "dcomp", "dwmapi", "imm32", "ole32", "oleaut32", "dxguid"
  $more = "-Wl,/SUBSYSTEM:WINDOWS", "-Wl,/ENTRY:mainCRTStartup", $Resources
}
& clang --target=x86_64-pc-windows-msvc -fuse-ld=lld -nostdlib "-Wl,/Brepro" "-Wl,/STACK:8388608" "-Wl,/OPT:REF" "-Wl,/OPT:SAFEICF" "-Wl,/DEBUG:NONE" "-Wl,/NODEFAULTLIB:libucrt" "-Wl,/NODEFAULTLIB:msvcrt" @more -o $Program "@$list" @($libraries | ForEach-Object { "-l$_" })
if ($LASTEXITCODE -ne 0) { throw "The program did not link." }
Remove-Item -Recurse -Force $objects
