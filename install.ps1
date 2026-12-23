# Installs t3tui on Windows:
#   irm https://github.com/smrdotgg/t3tui/releases/latest/download/install.ps1 | iex
#
# $env:T3TUI_VERSION         a version to install, such as 0.1.0 (default: the newest)
# $env:T3TUI_INSTALL         the folder to install to (default: %LOCALAPPDATA%\Programs\t3tui)
# $env:T3TUI_NO_MODIFY_PATH  set to 1 to leave your PATH alone
# $env:T3TUI_NO_APP          set to 1 to not add T3TUI to the Start menu
# $env:T3TUI_AUTO            set to 1 by a t3tui that updates by itself: only over an older one
& {
  $ErrorActionPreference = "Stop"
  $ProgressPreference = "SilentlyContinue"
  [Net.ServicePointManager]::SecurityProtocol = [Net.ServicePointManager]::SecurityProtocol -bor [Net.SecurityProtocolType]::Tls12

  if (-not [Environment]::Is64BitOperatingSystem) { throw "t3tui needs 64-bit Windows." }

  # Whether this is a terminal that a bar can be drawn in, and with what. This file is plain ASCII,
  # since `irm` reads it as something else than UTF-8.
  $columns = 0
  try { if (-not [Console]::IsOutputRedirected) { $columns = [Console]::WindowWidth } } catch {}
  $fancy = $columns -ge 50 -and $Host.UI.SupportsVirtualTerminal
  $cells = [Math]::Min(32, $columns - 44)
  $esc = [string][char]27
  # The older console has a font with few characters.
  if ($env:WT_SESSION) {
    $full = [string][char]0x2501; $half = [string][char]0x2578; $rest = [string][char]0x2501; $yes = [string][char]0x2713
    $spin = 0x280B, 0x2819, 0x2839, 0x2838, 0x283C, 0x2834, 0x2826, 0x2827, 0x2807, 0x280F | ForEach-Object { [string][char]$_ }
  } else {
    $full = [string][char]0x2588; $half = [string][char]0x258C; $rest = [string][char]0x2591; $yes = [string][char]0x221A
    $spin = "|", "/", "-", "\"
  }
  $off = "$esc[0m"; $bold = "$esc[1m"; $dim = "$esc[90m"; $good = "$esc[32m"; $pink = "$esc[35m"
  # From blue to the pink of the icon.
  $shades = "$esc[38;5;75m", "$esc[38;5;111m", "$esc[38;5;141m", "$esc[38;5;176m"
  if ($env:NO_COLOR) {
    $off = $bold = $dim = $good = $pink = ""
    $shades = "", "", "", ""
    if ($env:WT_SESSION) { $rest = [string][char]0x2500 }
  }

  # Draws one moment of the download: how much of it is there.
  function Draw([int]$tick, [long]$have, [long]$total) {
    $mb = { param($bytes) ($bytes / 1MB).ToString("0.0", [Globalization.CultureInfo]::InvariantCulture) }
    if ($total -gt 0) {
      $from = 0
      $to = [Math]::Floor($have * $cells * 2 / $total)
      $said = "{0,3}%  {1} / {2} MB" -f [Math]::Floor($have * 100 / $total), (& $mb $have), (& $mb $total)
    } else {
      # Its size is not known, so a piece goes along instead.
      $from = (($tick % ($cells + 8)) - 8) * 2
      $to = $from + 16
      $said = if ($have -gt 0) { "$(& $mb $have) MB" } else { "" }
    }
    $line = New-Object Text.StringBuilder
    for ($at = 0; $at -lt $cells; $at++) {
      if ($at * 2 -lt $from -or $at * 2 -ge $to) { $part = "$dim$rest" }
      else { $part = $shades[[Math]::Floor($at * 4 / $cells)] + $(if ($at * 2 + 1 -lt $to) { $full } else { $half }) }
      [void]$line.Append($part)
    }
    $Host.UI.Write("`r  $pink$($spin[$tick % $spin.Count])$off Downloading  $line$off  $said$esc[K")
  }

  # Says what is done: the first two in a terminal, and else the last.
  function Step([string]$what, [string]$more, [string]$plain) {
    if ($fancy) { Write-Host "  $good$yes$off $($what.PadRight(11)) $dim$more$off" } elseif ($plain) { Write-Host $plain }
  }

  # A path as a person knows it.
  function Short([string]$path) {
    if ($path.StartsWith("$env:USERPROFILE\", "OrdinalIgnoreCase")) { "~" + $path.Substring($env:USERPROFILE.Length) } else { $path }
  }

  # Why a download failed, without what is wrapped around it.
  function Get-Reason($problem) {
    $inner = $problem.Exception
    while ($inner.InnerException) { $inner = $inner.InnerException }
    $inner.Message
  }

  $repo = "https://github.com/smrdotgg/t3tui/releases"
  $base = if ($env:T3TUI_VERSION) { "$repo/download/v$($env:T3TUI_VERSION.TrimStart('v'))" } else { "$repo/latest/download" }
  # For trying out a release before it is published.
  if ($env:T3TUI_BASE_URL) { $base = $env:T3TUI_BASE_URL }

  # Windows on ARM runs the x64 build too.
  $name = "t3tui-windows-x64.zip"
  $dir = if ($env:T3TUI_INSTALL) { $env:T3TUI_INSTALL } else { Join-Path $env:LOCALAPPDATA "Programs\t3tui" }
  $auto = $env:T3TUI_AUTO -eq "1"
  # Before it downloads anything. One that was uninstalled in the meantime stays so.
  if ($auto -and -not (Test-Path (Join-Path $dir "t3tui.exe"))) { throw "There is no t3tui in $dir to update." }
  $lock = $null
  $work = Join-Path ([IO.Path]::GetTempPath()) ("t3tui-" + [Guid]::NewGuid())
  New-Item -ItemType Directory -Path $work | Out-Null
  try {
    if ($fancy) {
      $verb = if (Test-Path (Join-Path $dir "t3tui.exe")) { "Updating" } else { "Installing" }
    } else {
      Write-Host "Downloading t3tui for Windows"
    }
    # .NET downloads both files at once, from start to end in threads of its own. This one only looks
    # at how far they are while it waits, and goes on the moment they are there.
    $file = "$work\$name"
    $client = New-Object Net.WebClient
    $other = New-Object Net.WebClient
    $from = "$base/$name"
    try {
      $archive = $client.DownloadFileTaskAsync($from, $file)
      $sums = $other.DownloadStringTaskAsync("$base/SHA256SUMS")
      if ($fancy) { $Host.UI.Write("`n  $bold$verb t3tui$off`n`n$esc[?25l") }
      $tick = 0
      foreach ($task in $archive, $sums) {
        while (-not $task.Wait(60)) {
          if ($fancy) {
            $have = if ([IO.File]::Exists($file)) { (New-Object IO.FileInfo $file).Length } else { 0 }
            $total = if ($client.ResponseHeaders) { [long]$client.ResponseHeaders["Content-Length"] } else { 0 }
            Draw $tick $have $total
          }
          $tick++
        }
        $from = "$base/SHA256SUMS"
      }
    } catch {
      throw "Could not download $from`: $(Get-Reason $_)"
    } finally {
      $client.Dispose()
      $other.Dispose()
      if ($fancy) { $Host.UI.Write("`r$esc[K$esc[?25h") }
    }
    $size = (New-Object IO.FileInfo $file).Length
    Step "Downloaded" (($size / 1MB).ToString("0.0", [Globalization.CultureInfo]::InvariantCulture) + " MB for Windows")
    $line = $sums.Result -split "`n" | Where-Object { ($_.Trim() -split "\s+")[1] -eq $name } | Select-Object -First 1
    if (-not $line) { throw "$name is missing from SHA256SUMS." }
    # Not with Get-FileHash, which Windows PowerShell does not find when PowerShell 7 started t3tui.
    $stream = [IO.File]::OpenRead($file)
    try { $hash = [BitConverter]::ToString([Security.Cryptography.SHA256]::Create().ComputeHash($stream)) -replace "-" } finally { $stream.Dispose() }
    if ($hash -ne ($line -split "\s+")[0]) {
      throw "The download does not match its checksum. Nothing was installed."
    }
    Step "Checked" "it matches its checksum"
    # Expand-Archive has a bar of its own, which is not to be turned off from here.
    Add-Type -AssemblyName System.IO.Compression.FileSystem
    [IO.Compression.ZipFile]::ExtractToDirectory($file, "$work\out")
    New-Item -ItemType Directory -Force -Path $dir | Out-Null
    $exe = Join-Path $dir "t3tui.exe"
    # Has the folder to itself from here on, among all that install to it at the same time. Everything
    # is downloaded by then, so this never waits for a network. Windows lets go of it after a crash.
    $held = Join-Path $dir ".t3tui.lock"
    for ($tries = 0; -not $lock; $tries++) {
      try { $lock = [IO.File]::Open($held, "OpenOrCreate", "ReadWrite", "None") } catch {
        # One that may not write there at all does not have to wait for it.
        $most = if ($_.Exception.InnerException -is [UnauthorizedAccessException]) { 25 } else { 600 }
        if ($tries -ge $most) { throw "$dir is in use by another installation, or not yours to write to." }
        Start-Sleep -Milliseconds 200
      }
    }
    if ($auto) {
      # Another one may have done all this while this one downloaded.
      $next = [Version](& "$work\out\t3tui.exe" --version)
      $there = try { [Version](& $exe --version) } catch { $null }
      if ($there -and $there -ge $next) { return }
    }
    $before = if ($fancy -and (Test-Path $exe)) { try { & $exe --version } catch {} }
    # The folder "window" has what draws the app's own window. Versions before 0.5.0 have none.
    $names = @("t3tui.exe") + @(Get-ChildItem "$work\out\window" -ErrorAction SilentlyContinue | ForEach-Object { "window\$($_.Name)" })
    New-Item -ItemType Directory -Force -Path (Join-Path $dir "window") | Out-Null
    foreach ($name in $names) {
      $to = Join-Path $dir $name
      # Windows will not replace a program that is running, but it will rename it.
      # The new one is there whole before the old one goes, and the old one comes back if it has to.
      $new = "$to.new-$([Guid]::NewGuid())"
      $old = "$to.old-$([Guid]::NewGuid())"
      Copy-Item "$work\out\$name" $new
      if (Test-Path $to) { Move-Item $to $old }
      try { Move-Item $new $to } catch {
        if (Test-Path $old) { Move-Item $old $to }
        Remove-Item $new -Force -ErrorAction SilentlyContinue
        throw
      }
      Remove-Item "$to.old-*" -Force -ErrorAction SilentlyContinue
    }
    # As versions before 0.5.0 named them.
    Remove-Item (Join-Path $dir "t3tui.old-*.exe") -Force -ErrorAction SilentlyContinue
  } finally {
    Remove-Item -Recurse -Force $work
    if ($lock) {
      $lock.Dispose()
      # Where another one waits, that has it by now, and Windows leaves it.
      Remove-Item $held -Force -ErrorAction SilentlyContinue
    }
  }

  $version = & $exe --version
  if ($LASTEXITCODE -ne 0) { throw "Installed to $exe, but it does not run here." }
  if ($before -and $before -ne $version) {
    Step "Updated" "$before to $version, in $(Short $dir)"
  } else {
    Step "Installed" "$version, in $(Short $dir)" "Installed t3tui $version to $exe"
  }

  if ($env:T3TUI_NO_APP -ne "1") {
    # Versions before 0.5.0 do not have it, and say so where nobody needs to hear it.
    $ErrorActionPreference = "Continue"
    $said = (& $exe app refresh 2>$null) -join "`n"
    if ($said) { Step "In Start" "as T3TUI" $said }
    $ErrorActionPreference = "Stop"
    $global:LASTEXITCODE = 0
  }

  if ($auto) { return }
  if ($env:T3TUI_NO_MODIFY_PATH -ne "1") {
    # Read and written unexpanded, so entries such as %USERPROFILE%\bin stay as they are.
    $key = [Microsoft.Win32.Registry]::CurrentUser.CreateSubKey("Environment")
    $path = [string]$key.GetValue("Path", "", [Microsoft.Win32.RegistryValueOptions]::DoNotExpandEnvironmentNames)
    if (($path -split ";") -notcontains $dir) {
      $key.SetValue("Path", (@($path.TrimEnd(";"), $dir) | Where-Object { $_ }) -join ";", [Microsoft.Win32.RegistryValueKind]::ExpandString)
      # Tells Explorer, so new terminals see the change.
      [Environment]::SetEnvironmentVariable("T3TUI_PATH_CHANGED", "1", "User")
      [Environment]::SetEnvironmentVariable("T3TUI_PATH_CHANGED", $null, "User")
      Step "On PATH" "in new terminals"
    }
    $key.Close()
    if (($env:Path -split ";") -notcontains $dir) { $env:Path = "$env:Path;$dir" }
  }

  if ($fancy) {
    Write-Host ""
    Write-Host $(if ($before) { "  A t3tui that is open goes on as it was until you start it again." } else { "  Run ${bold}t3tui$off to start." })
    Write-Host ""
  }
}
