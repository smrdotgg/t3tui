# Installs T3 Desk, the app in a window, on Windows:
#   irm https://github.com/smrdotgg/t3tui/releases/latest/download/install-desk.ps1 | iex
# and takes it away again:
#   $env:T3DESK_REMOVE = 1; irm https://github.com/smrdotgg/t3tui/releases/latest/download/install-desk.ps1 | iex
# Installing it again updates it. Your servers are kept either way.
#
# $env:T3DESK_VERSION  a version to install, such as 0.9.0 (default: the newest)
# $env:T3DESK_INSTALL  the folder its own folder, t3desk, comes in (default: %LOCALAPPDATA%\Programs)
& {
  $ErrorActionPreference = "Stop"
  $ProgressPreference = "SilentlyContinue"
  [Net.ServicePointManager]::SecurityProtocol = [Net.ServicePointManager]::SecurityProtocol -bor [Net.SecurityProtocolType]::Tls12

  if (-not [Environment]::Is64BitOperatingSystem) { throw "T3 Desk needs 64-bit Windows." }
  # What is asked for holds for this one time, and not for all that this PowerShell does later.
  $remove = $env:T3DESK_REMOVE
  Remove-Item Env:T3DESK_REMOVE -ErrorAction SilentlyContinue
  $parent = if ($env:T3DESK_INSTALL) { $ExecutionContext.SessionState.Path.GetUnresolvedProviderPathFromPSPath($env:T3DESK_INSTALL) } else { Join-Path $env:LOCALAPPDATA "Programs" }
  # A folder of its own, whatever the one that was named holds.
  $dir = Join-Path $parent "t3desk"
  $exe = Join-Path $dir "t3desk.exe"
  $link = Join-Path ([Environment]::GetFolderPath("Programs")) "T3 Desk.lnk"
  $there = Test-Path -LiteralPath $exe

  if ($remove) {
    if (-not $there) { throw "There is no T3 Desk in $parent." }
    if (Get-Process t3desk -ErrorAction SilentlyContinue | Where-Object { $_.Path -eq $exe }) { throw "T3 Desk is open. Close it first." }
    if ((Test-Path -LiteralPath $link) -and (New-Object -ComObject WScript.Shell).CreateShortcut($link).TargetPath -eq $exe) { Remove-Item -LiteralPath $link -Force }
    Remove-Item -LiteralPath $dir -Recurse -Force
    Write-Host "Removed T3 Desk. Your servers are still there for t3tui and for another time."
    return
  }
  if (-not $there -and (Test-Path -LiteralPath $dir) -and (Get-ChildItem -LiteralPath $dir -Force)) {
    throw "$dir is something else. `$env:T3DESK_INSTALL names another folder to install to."
  }

  $repo = "https://github.com/smrdotgg/t3tui/releases"
  $base = if ($env:T3DESK_VERSION) { "$repo/download/v$($env:T3DESK_VERSION.TrimStart('v'))" } else { "$repo/latest/download" }
  # For trying out a release before it is published.
  if ($env:T3DESK_BASE_URL) { $base = $env:T3DESK_BASE_URL }
  # Windows on ARM runs the x64 build too.
  $name = "t3desk-windows-x64.zip"
  $work = Join-Path ([IO.Path]::GetTempPath()) ("t3desk-" + [Guid]::NewGuid())
  New-Item -ItemType Directory -Path $work | Out-Null
  try {
    Write-Host "Downloading T3 Desk for Windows"
    $client = New-Object Net.WebClient
    try {
      foreach ($file in "SHA256SUMS", $name) {
        try { $client.DownloadFile("$base/$file", "$work\$file") } catch { throw "Could not download $base/$file`: $($_.Exception.GetBaseException().Message)" }
      }
    } finally { $client.Dispose() }
    $line = Get-Content "$work\SHA256SUMS" | Where-Object { ($_.Trim() -split "\s+")[1] -eq $name } | Select-Object -First 1
    if (-not $line) { throw "$name is missing from SHA256SUMS." }
    $sum = {
      $stream = [IO.File]::OpenRead($args[0])
      try { [BitConverter]::ToString([Security.Cryptography.SHA256]::Create().ComputeHash($stream)) -replace "-" } finally { $stream.Dispose() }
    }
    if ((& $sum "$work\$name") -ne ($line -split "\s+")[0]) { throw "The download does not match its checksum. Nothing was installed." }
    Add-Type -AssemblyName System.IO.Compression.FileSystem
    [IO.Compression.ZipFile]::ExtractToDirectory("$work\$name", "$work\out")
    $asked = Start-Process "$work\out\t3desk\t3desk.exe" -ArgumentList "--version" -Wait -PassThru -WindowStyle Hidden -RedirectStandardOutput "$work\version"
    if ($asked.ExitCode -ne 0) { throw "It does not run on this computer. Nothing was installed." }
    $version = "$(Get-Content "$work\version")".Trim()
    New-Item -ItemType Directory -Force -Path $dir | Out-Null
    # What an update renamed that was still open then.
    Get-ChildItem -LiteralPath $dir -Recurse -Force | Where-Object { $_.Name -match "^\.new-|\.old-" } | Remove-Item -Recurse -Force -ErrorAction SilentlyContinue
    # First all of it beside its place, so that a full disk changes nothing.
    $new = Join-Path $dir ".new-$([Guid]::NewGuid())"
    $done = @()
    try {
      Copy-Item -LiteralPath "$work\out\t3desk" $new -Recurse
      foreach ($file in Get-ChildItem -LiteralPath $new -Recurse -File) {
        $to = Join-Path $dir $file.FullName.Substring($new.Length + 1)
        $old = $null
        if (Test-Path -LiteralPath $to) {
          # The fonts hardly ever change, and an open T3 Desk has them open.
          if ((& $sum $to) -eq (& $sum $file.FullName)) { continue }
          # Windows will not replace a program that is running, but it will rename it.
          $old = "$to.old-$([Guid]::NewGuid())"
          Move-Item -LiteralPath $to $old
        }
        $done = @(@{ to = $to; old = $old }) + $done
        New-Item -ItemType Directory -Force -Path (Split-Path $to) | Out-Null
        Move-Item -LiteralPath $file.FullName $to
      }
    } catch {
      foreach ($each in $done) {
        Remove-Item -LiteralPath $each.to -Force -ErrorAction SilentlyContinue
        if ($each.old) { Move-Item -LiteralPath $each.old $each.to -Force }
      }
      throw
    } finally {
      Remove-Item -LiteralPath $new -Recurse -Force -ErrorAction SilentlyContinue
    }
    foreach ($each in $done) { if ($each.old) { Remove-Item -LiteralPath $each.old -Force -ErrorAction SilentlyContinue } }
  } finally {
    # What just ran from there can still be held by a virus scanner. It is only a temporary folder.
    Remove-Item -LiteralPath $work -Recurse -Force -ErrorAction SilentlyContinue
  }
  $shortcut = (New-Object -ComObject WScript.Shell).CreateShortcut($link)
  $shortcut.TargetPath = $exe
  $shortcut.WorkingDirectory = $env:USERPROFILE
  $shortcut.Description = "Work with your T3 Code server"
  $shortcut.Save()
  Write-Host "Installed T3 Desk $version to $dir. It is in the Start menu."
}
