import { spawnSync } from "node:child_process"
import { existsSync, readdirSync, readFileSync, realpathSync, renameSync, rmdirSync, rmSync, writeFileSync } from "node:fs"
import { homedir } from "node:os"
import { dirname, join } from "node:path"
import { configDir } from "./config.ts"
import { forgetApp, windowFiles } from "./shortcut.ts"

/** A startup file without the lines that install.sh put in it for a folder that `is` the one. */
export function withoutPath(text: string, is: (dir: string) => boolean): string {
  return text.replace(/(^|\n)(\n?)# t3tui\n(?:export PATH="([^"\n]*):\$PATH"|set -gx PATH "([^"\n]*)" \$PATH)\n/g, (all: string, before: string, _blank: string, posix: string | undefined, fish: string | undefined) =>
    is(posix ?? fish ?? "") ? before : all,
  )
}

function real(path: string): string {
  return existsSync(path) ? realpathSync(path) : path
}

/** The startup files install.sh picks from. */
function profiles(): string[] {
  const home = homedir()
  return [
    join(process.env.ZDOTDIR || home, ".zshrc"),
    join(home, ".bash_profile"),
    join(home, ".bashrc"),
    join(home, ".profile"),
    join(process.env.XDG_CONFIG_HOME || join(home, ".config"), "fish", "conf.d", "t3tui.fish"),
  ]
}

/** `dir` is where t3tui really is, and the lines may name a link to it. */
function leavePath(dir: string): void {
  for (const file of profiles()) {
    if (!existsSync(file)) {
      continue
    }
    const before = readFileSync(file, "utf8")
    const after = withoutPath(before, (found) => real(found) === real(dir))
    if (after === before) {
      continue
    }
    if (after.trim() === "" && file.endsWith("t3tui.fish")) {
      rmSync(file)
    } else {
      writeFileSync(file, after)
    }
  }
}

/** What is in a folder, without what a Mac puts in every one. */
function inside(dir: string): string[] {
  return existsSync(dir) ? readdirSync(dir).filter((name) => name !== ".DS_Store") : []
}

function dropEmpty(dir: string): void {
  if (existsSync(dir) && readdirSync(dir).length === 0) {
    rmdirSync(dir)
  }
}

/**
 * Takes the folder off the PATH, and leaves the rest to a second script, which outlives this t3tui:
 * Windows does not delete a program that runs.
 */
const FINISH = `
$ErrorActionPreference = "Stop"
$ProgressPreference = "SilentlyContinue"
try {
  $dir = $env:T3TUI_DIR
  if ($env:T3TUI_OFF_PATH -eq "1") {
    # Read and written unexpanded, so entries such as %USERPROFILE%\\bin stay as they are.
    $key = [Microsoft.Win32.Registry]::CurrentUser.CreateSubKey("Environment")
    $path = [string]$key.GetValue("Path", "", [Microsoft.Win32.RegistryValueOptions]::DoNotExpandEnvironmentNames)
    $left = @($path -split ";" | Where-Object { $_.TrimEnd("\\") -ne $dir }) -join ";"
    if ($left -ne $path) {
      $key.SetValue("Path", $left, [Microsoft.Win32.RegistryValueKind]::ExpandString)
      # Tells Explorer, so new terminals see the change.
      [Environment]::SetEnvironmentVariable("T3TUI_PATH_CHANGED", "1", "User")
      [Environment]::SetEnvironmentVariable("T3TUI_PATH_CHANGED", $null, "User")
    }
    $key.Close()
  }
  $last = {
    for ($try = 0; $try -lt 120; $try++) {
      Remove-Item (Join-Path $env:T3TUI_DIR "*.old-*"), (Join-Path $env:T3TUI_DIR "window\\*.old-*") -Force -ErrorAction SilentlyContinue
      if (-not (Get-ChildItem $env:T3TUI_DIR -Recurse -Filter "*.old-*" -ErrorAction SilentlyContinue)) { break }
      Start-Sleep -Milliseconds 500
    }
    foreach ($folder in (Join-Path $env:T3TUI_DIR "window"), $env:T3TUI_DIR) {
      if ((Test-Path $folder) -and -not (Get-ChildItem $folder -Force)) { Remove-Item $folder -Force -ErrorAction SilentlyContinue }
    }
  }
  $code = [Convert]::ToBase64String([Text.Encoding]::Unicode.GetBytes($last.ToString()))
  Start-Process powershell -WindowStyle Hidden -WorkingDirectory $env:SystemRoot -ArgumentList "-NoProfile", "-ExecutionPolicy", "Bypass", "-EncodedCommand", $code
} catch {
  [Console]::Error.WriteLine($_.Exception.Message)
  exit 1
}
`

function removeOnWindows(program: string): boolean {
  const dir = dirname(program)
  const id = `${Date.now()}-${process.pid}`
  for (const file of [program, ...windowFiles(program)]) {
    // Another t3tui may be open, and its files too. Windows lets those be renamed.
    if (existsSync(file)) {
      renameSync(file, `${file}.old-${id}`)
    }
  }
  const old = (name: string) => name.includes(".old-")
  const window = join(dir, "window")
  const alone = inside(window).every(old) && inside(dir).every((name) => old(name) || name === "window")
  process.env.T3TUI_DIR = dir
  process.env.T3TUI_OFF_PATH = alone ? "1" : ""
  const done = spawnSync("powershell", ["-NoProfile", "-ExecutionPolicy", "Bypass", "-EncodedCommand", Buffer.from(FINISH, "utf16le").toString("base64")], { encoding: "utf8", windowsHide: true })
  if (done.status !== 0) {
    throw new Error(`Windows did not remove all of it. ${(done.stderr ?? "").split("\n")[0] ?? ""}`.trim())
  }
  return alone
}

/** Removes t3tui from this computer. `program` is this t3tui. With `all`, its servers and settings go too. Returns what to tell the person. */
export function uninstall(program: string, all: boolean): string {
  const dir = dirname(program)
  const settings = configDir()
  const known = existsSync(join(settings, "config.json"))
  forgetApp(program)
  // An installation that crashed can leave it.
  rmSync(join(dir, ".t3tui.lock"), { recursive: true, force: true })
  let alone = true
  if (process.platform === "win32") {
    alone = removeOnWindows(program)
  } else {
    for (const file of windowFiles(program)) {
      rmSync(file, { recursive: true, force: true })
      dropEmpty(dirname(file))
    }
    rmSync(program)
    // What else is in there may count on the PATH that t3tui made.
    alone = inside(dir).length === 0
    if (alone) {
      leavePath(dir)
    }
  }
  if (all && existsSync(settings)) {
    for (const name of readdirSync(settings)) {
      if (name === "app" || name === "window.toml" || /^resume-[\d-]+\.json$/.test(name) || /^config\.json(\.\d+\.tmp)?$/.test(name)) {
        rmSync(join(settings, name))
      }
    }
  }
  dropEmpty(settings)
  const said = [`Removed t3tui from ${dir}.`]
  if (!alone) {
    said.push("That folder has other files in it, so it stays, and so does its place on your PATH.")
  }
  if (known && all) {
    said.push("Your servers and settings are gone too. To revoke this computer's access, use T3 Code's connection settings.")
  } else if (known) {
    said.push(`Your servers and settings are still in ${settings}. Delete that folder if you do not want them back.`)
  }
  return said.join("\n")
}
