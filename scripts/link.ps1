# Makes the program from what scripts/emit.sh wrote, on Windows: scripts/link.ps1 <folder> <program>
param([string]$Folder, [string]$Program)
$ErrorActionPreference = "Stop"
$manifest = Get-Content "$Folder\MANIFEST.txt"
function Get-Flags($name) { ($manifest | Where-Object { $_ -like "${name}: *" } | Select-Object -First 1).Substring($name.Length + 2).Trim() -split "\s+" }
$objects = New-Item -ItemType Directory "$env:RUNNER_TEMP\objects" -Force
$sources = @($manifest | ForEach-Object { if ($_ -match "^(\d{4}-\S+\.ll) \d") { $Matches[1] } })
$flags = Get-Flags "cflags"
$sources | ForEach-Object -ThrottleLimit ([Environment]::ProcessorCount) -Parallel {
  & clang -c @using:flags "$using:Folder\$_" -o "$using:objects\$_.obj"
  if ($LASTEXITCODE -ne 0) { throw "$_ did not compile." }
}
$native = Get-Flags "native-cflags"
$manifest | ForEach-Object {
  if ($_ -match "^native-src: (\S+) \d") {
    & clang -c @native "$Folder\$($Matches[1])" -o "$objects\native-$([IO.Path]::GetFileName($Matches[1])).obj"
    if ($LASTEXITCODE -ne 0) { throw "$_ did not compile." }
  }
}
$list = "$env:RUNNER_TEMP\objects.rsp"
Get-ChildItem $objects -Filter *.obj | ForEach-Object { '"' + $_.FullName.Replace("\", "/") + '"' } | Set-Content $list
# The part of the C library that Windows does not have is in the program, so there is nothing to install first.
$libraries = "libcmt", "libvcruntime", "ucrt", "kernel32", "synchronization", "bcrypt", "ws2_32", "legacy_stdio_definitions", "user32", "gdi32"
& clang --target=x86_64-pc-windows-msvc -fuse-ld=lld -nostdlib "-Wl,/Brepro" "-Wl,/STACK:8388608" "-Wl,/OPT:REF" "-Wl,/OPT:SAFEICF" "-Wl,/DEBUG:NONE" "-Wl,/NODEFAULTLIB:libucrt" "-Wl,/NODEFAULTLIB:msvcrt" -o $Program "@$list" @($libraries | ForEach-Object { "-l$_" })
if ($LASTEXITCODE -ne 0) { throw "The program did not link." }
