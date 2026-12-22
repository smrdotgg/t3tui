# Installs t3tui on Windows:
#   irm https://github.com/smrdotgg/t3tui/releases/latest/download/install.ps1 | iex
#
# $env:T3TUI_VERSION         a version to install, such as 0.1.0 (default: the newest)
# $env:T3TUI_INSTALL         the folder to install to (default: %LOCALAPPDATA%\Programs\t3tui)
# $env:T3TUI_NO_MODIFY_PATH  set to 1 to leave your PATH alone
# $env:T3TUI_NO_APP          set to 1 to not add T3TUI to the Start menu
& {
  $ErrorActionPreference = "Stop"
  $ProgressPreference = "SilentlyContinue"
  [Net.ServicePointManager]::SecurityProtocol = [Net.ServicePointManager]::SecurityProtocol -bor [Net.SecurityProtocolType]::Tls12

  if (-not [Environment]::Is64BitOperatingSystem) { throw "t3tui needs 64-bit Windows." }

  $repo = "https://github.com/smrdotgg/t3tui/releases"
  $base = if ($env:T3TUI_VERSION) { "$repo/download/v$($env:T3TUI_VERSION.TrimStart('v'))" } else { "$repo/latest/download" }
  # For trying out a release before it is published.
  if ($env:T3TUI_BASE_URL) { $base = $env:T3TUI_BASE_URL }

  # Windows on ARM runs the x64 build too.
  $name = "t3tui-windows-x64.zip"
  $dir = if ($env:T3TUI_INSTALL) { $env:T3TUI_INSTALL } else { Join-Path $env:LOCALAPPDATA "Programs\t3tui" }
  $work = Join-Path ([IO.Path]::GetTempPath()) ("t3tui-" + [Guid]::NewGuid())
  New-Item -ItemType Directory -Path $work | Out-Null
  try {
    Write-Host "Downloading t3tui for Windows"
    Invoke-WebRequest -UseBasicParsing "$base/$name" -OutFile "$work\$name"
    Invoke-WebRequest -UseBasicParsing "$base/SHA256SUMS" -OutFile "$work\SHA256SUMS"
    $line = Get-Content "$work\SHA256SUMS" | Where-Object { ($_ -split "\s+")[1] -eq $name } | Select-Object -First 1
    if (-not $line) { throw "$name is missing from SHA256SUMS." }
    if ((Get-FileHash "$work\$name" -Algorithm SHA256).Hash -ne ($line -split "\s+")[0]) {
      throw "The download does not match its checksum. Nothing was installed."
    }
    Expand-Archive "$work\$name" -DestinationPath "$work\out"
    New-Item -ItemType Directory -Force -Path $dir | Out-Null
    $exe = Join-Path $dir "t3tui.exe"
    # The folder "window" has what draws the app's own window. Versions before 0.5.0 have none.
    $names = @("t3tui.exe") + @(Get-ChildItem "$work\out\window" -ErrorAction SilentlyContinue | ForEach-Object { "window\$($_.Name)" })
    New-Item -ItemType Directory -Force -Path (Join-Path $dir "window") | Out-Null
    foreach ($name in $names) {
      $to = Join-Path $dir $name
      # Windows will not replace a program that is running, but it will rename it.
      if (Test-Path $to) { Move-Item $to "$to.old-$([Guid]::NewGuid())" }
      Copy-Item "$work\out\$name" $to
      Remove-Item "$to.old-*" -Force -ErrorAction SilentlyContinue
    }
    # As versions before 0.5.0 named them.
    Remove-Item (Join-Path $dir "t3tui.old-*.exe") -Force -ErrorAction SilentlyContinue
  } finally {
    Remove-Item -Recurse -Force $work
  }

  $version = & $exe --version
  if ($LASTEXITCODE -ne 0) { throw "Installed to $exe, but it does not run here." }
  Write-Host "Installed t3tui $version to $exe"

  if ($env:T3TUI_NO_APP -ne "1") {
    # Versions before 0.5.0 do not have it, and say so where nobody needs to hear it.
    $ErrorActionPreference = "Continue"
    & $exe app refresh 2>$null | Write-Host
    $ErrorActionPreference = "Stop"
    $global:LASTEXITCODE = 0
  }

  if ($env:T3TUI_NO_MODIFY_PATH -ne "1") {
    # Read and written unexpanded, so entries such as %USERPROFILE%\bin stay as they are.
    $key = [Microsoft.Win32.Registry]::CurrentUser.CreateSubKey("Environment")
    $path = [string]$key.GetValue("Path", "", [Microsoft.Win32.RegistryValueOptions]::DoNotExpandEnvironmentNames)
    if (($path -split ";") -notcontains $dir) {
      $key.SetValue("Path", (@($path.TrimEnd(";"), $dir) | Where-Object { $_ }) -join ";", [Microsoft.Win32.RegistryValueKind]::ExpandString)
      # Tells Explorer, so new terminals see the change.
      [Environment]::SetEnvironmentVariable("T3TUI_PATH_CHANGED", "1", "User")
      [Environment]::SetEnvironmentVariable("T3TUI_PATH_CHANGED", $null, "User")
    }
    $key.Close()
    if (($env:Path -split ";") -notcontains $dir) { $env:Path = "$env:Path;$dir" }
  }
}
