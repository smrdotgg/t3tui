import { spawn, spawnSync } from "node:child_process"
import { chmodSync, existsSync, mkdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs"
import { homedir } from "node:os"
import { basename, dirname, join } from "node:path"
import { configDir } from "./config.ts"
import { ICONS } from "./icon.ts"
import { hasScreen } from "./open.ts"
import { VERSION } from "./version.ts"
import { windowDefaults, windowFont, windowLaunch } from "./window.ts"

const NAME = "T3TUI"
const ABOUT = "T3 Code in the terminal"

/** A file of the app: text, or an icon. */
interface AppFile {
  path: string
  data: string | Uint8Array
  runs: boolean
}

function icons(sizes: number[]): { size: number; bytes: Buffer }[] {
  return ICONS.filter((icon) => sizes.includes(icon.size)).map((icon) => ({ size: icon.size, bytes: Buffer.from(icon.png, "base64") }))
}

/** A Windows icon: a table of sizes, and then a PNG for each. */
export function ico(): Uint8Array {
  const all = icons([16, 32, 48, 64, 128, 256])
  const head = Buffer.alloc(6 + 16 * all.length)
  head.writeUInt16LE(1, 2)
  head.writeUInt16LE(all.length, 4)
  let at = head.length
  let row = 6
  for (const icon of all) {
    // 0 stands for 256.
    head.writeUInt8(icon.size % 256, row)
    head.writeUInt8(icon.size % 256, row + 1)
    head.writeUInt16LE(1, row + 4)
    head.writeUInt16LE(32, row + 6)
    head.writeUInt32LE(icon.bytes.length, row + 8)
    head.writeUInt32LE(at, row + 12)
    at += icon.bytes.length
    row += 16
  }
  return new Uint8Array(Buffer.concat([head, ...all.map((icon) => icon.bytes)]))
}

const KINDS: { [size: string]: string[] } = { "32": ["ic11"], "64": ["ic12"], "128": ["ic07"], "256": ["ic13", "ic08"], "512": ["ic14", "ic09"] }

/** A Mac icon: PNGs, each after its kind and its length. */
export function icns(): Uint8Array {
  const parts: Buffer[] = []
  let length = 8
  for (const icon of icons([32, 64, 128, 256, 512])) {
    for (const kind of KINDS[String(icon.size)] ?? []) {
      const head = Buffer.alloc(8)
      head.write(kind, 0, "latin1")
      head.writeUInt32BE(icon.bytes.length + 8, 4)
      parts.push(head, icon.bytes)
      length += head.length + icon.bytes.length
    }
  }
  const head = Buffer.alloc(8)
  head.write("icns", 0, "latin1")
  head.writeUInt32BE(length, 4)
  return new Uint8Array(Buffer.concat([head, ...parts]))
}

/** A program as an argument of a desktop entry's Exec, which is quoted once for that and once as a value. */
export function execQuoted(path: string): string {
  return `"${path.replace(/["`$\\]/g, (found) => `\\${found}`).replaceAll("%", "%%")}"`.replaceAll("\\", "\\\\")
}

export function shellQuoted(value: string): string {
  return `'${value.replaceAll("'", "'\\''")}'`
}

/** `alacritty` is where that is installed, or "": then the desktop picks the terminal. */
export function linuxFiles(program: string, data: string, alacritty: string): AppFile[] {
  const image = join(data, "icons", "hicolor", "256x256", "apps", "t3tui.png")
  const entry = [
    "[Desktop Entry]",
    "Type=Application",
    `Name=${NAME}`,
    `Comment=${ABOUT}`,
    alacritty === "" ? `Exec=${execQuoted(program)}` : `Exec=${execQuoted(alacritty)} --class t3tui --title ${NAME} -e ${execQuoted(program)}`,
    `Icon=${image.replaceAll("\\", "\\\\")}`,
    ...(alacritty === "" ? ["Terminal=true"] : ["Terminal=false", "StartupWMClass=t3tui"]),
    "Categories=Development;",
    "Keywords=t3;agents;code;",
    "",
  ].join("\n")
  return [
    { path: join(data, "applications", "t3tui.desktop"), data: entry, runs: true },
    { path: image, data: new Uint8Array(icons([256])[0]?.bytes ?? Buffer.alloc(0)), runs: false },
  ]
}

/**
 * `window` says whether the app has a window of its own. The script then turns into that window, so
 * the Dock has T3TUI and not a terminal. Without one, Terminal opens.
 */
export function macFiles(program: string, app: string, window: boolean, own: string, home: string): AppFile[] {
  const inside = join(app, "Contents")
  const launcher = window
    ? `#!/bin/sh
# Opens t3tui in a window of its own. Made by \`t3tui app\`.
here="$(cd "$(dirname "$0")" && pwd)"
# A login shell, for the PATH and the SSH agent that its startup files set.
exec "$here/alacritty" --config-file "$here/../Resources/launch.toml" -e "\${SHELL:-/bin/zsh}" -ilc "exec "${shellQuoted(shellQuoted(program))}
`
    : `#!/bin/sh
# Opens t3tui in a terminal window. Made by \`t3tui app\`.
here="$(cd "$(dirname "$0")" && pwd)"
exec open -a Terminal "$here/../Resources/T3TUI.command"
`
  const command = `#!/bin/sh
# Terminal starts out too small for the panels.
[ "\${TERM_PROGRAM:-}" = Apple_Terminal ] && printf '\\033[8;44;150t'
clear
${shellQuoted(program)}
code=$?
if [ $code != 0 ]; then
  printf '\\nt3tui ended with %s. Press enter to close.' "$code"
  read -r _
elif [ "\${TERM_PROGRAM:-}" = Apple_Terminal ]; then
  # It would leave the window open, with nothing in it.
  nohup sh -c 'sleep 0.4; osascript "$0" "$1"' "$(cd "$(dirname "$0")" && pwd)/close.applescript" "$(tty)" >/dev/null 2>&1 &
fi
`
  const close = `on run argv
  tell application "Terminal"
    repeat with one in windows
      try
        if (tty of selected tab of one) is (item 1 of argv) then
          close one
          return
        end if
      end try
    end repeat
  end tell
end run
`
  const plist = `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>CFBundleName</key><string>${NAME}</string>
  <key>CFBundleDisplayName</key><string>${NAME}</string>
  <key>CFBundleIdentifier</key><string>io.github.smrdotgg.t3tui</string>
  <key>CFBundleVersion</key><string>${VERSION}</string>
  <key>CFBundleShortVersionString</key><string>${VERSION}</string>
  <key>CFBundlePackageType</key><string>APPL</string>
  <key>CFBundleExecutable</key><string>T3TUI</string>
  <key>CFBundleIconFile</key><string>T3TUI</string>
  <key>LSMinimumSystemVersion</key><string>14.0</string>
  <key>NSHighResolutionCapable</key><true/>
  <key>NSSupportsAutomaticGraphicsSwitching</key><true/>
${window ? "" : "  <key>LSUIElement</key><true/>\n"}  <key>LSArchitecturePriority</key><array><string>arm64</string><string>x86_64</string></array>
</dict>
</plist>
`
  const resources = join(inside, "Resources")
  const files: AppFile[] = [
    { path: join(inside, "Info.plist"), data: plist, runs: false },
    { path: join(inside, "MacOS", "T3TUI"), data: launcher, runs: true },
    { path: join(resources, "T3TUI.icns"), data: icns(), runs: false },
  ]
  if (window) {
    const defaults = join(resources, "defaults.toml")
    return [
      ...files,
      { path: defaults, data: windowDefaults("darwin", ""), runs: false },
      { path: join(resources, "launch.toml"), data: windowLaunch(defaults, own, home, program), runs: false },
    ]
  }
  return [
    ...files,
    { path: join(resources, "T3TUI.command"), data: command, runs: true },
    { path: join(resources, "close.applescript"), data: close, runs: false },
  ]
}

/** What adds a profile to Windows Terminal. It has the icon, and keeps the window when t3tui fails. */
export function windowsProfile(program: string, image: string): string {
  return `${JSON.stringify({ profiles: [{ name: NAME, commandline: `"${program}"`, icon: image, closeOnExit: "graceful" }] }, null, 2)}\n`
}

/** Makes or removes the shortcuts. Only a script can, and it also knows where Windows keeps them. */
const SHORTCUTS = `
$ErrorActionPreference = "Stop"
$ProgressPreference = "SilentlyContinue"
try {
  $shell = New-Object -ComObject WScript.Shell
  $terminal = if (-not $env:T3TUI_WINDOW_EXE) { (Get-Command wt.exe -ErrorAction SilentlyContinue | Select-Object -First 1).Source }
  foreach ($folder in $env:T3TUI_FOLDERS -split ",") {
    $path = Join-Path ([Environment]::GetFolderPath($folder)) "T3TUI.lnk"
    if ($env:T3TUI_REMOVE -eq "1") {
      if (Test-Path $path) { Remove-Item $path }
      continue
    }
    $link = $shell.CreateShortcut($path)
    if ($env:T3TUI_WINDOW_EXE) {
      $link.TargetPath = $env:T3TUI_WINDOW_EXE
      $link.Arguments = '--config-file "' + $env:T3TUI_LAUNCH + '"'
    } elseif ($terminal) {
      $link.TargetPath = $terminal
      $link.Arguments = '-w new new-tab -p T3TUI --title T3TUI "' + $env:T3TUI_PROGRAM.Replace(";", "\\;") + '"'
    } else {
      $link.TargetPath = $env:T3TUI_PROGRAM
    }
    $link.WorkingDirectory = $env:USERPROFILE
    $link.IconLocation = $env:T3TUI_ICON + ",0"
    $link.Description = "${ABOUT}"
    $link.Save()
  }
} catch {
  [Console]::Error.WriteLine($_.Exception.Message)
  exit 1
}
`

/** `window` is the program that draws t3tui's own window, or "" to use the system's terminal. */
function shortcuts(folders: string, program: string, image: string, window: string, remove: boolean): void {
  // Set here and inherited, so no path is ever read as a script.
  process.env.T3TUI_FOLDERS = folders
  process.env.T3TUI_PROGRAM = program
  process.env.T3TUI_ICON = image
  process.env.T3TUI_WINDOW_EXE = window
  process.env.T3TUI_LAUNCH = windowsLaunch(program)
  process.env.T3TUI_REMOVE = remove ? "1" : ""
  const done = spawnSync("powershell", ["-NoProfile", "-ExecutionPolicy", "Bypass", "-EncodedCommand", Buffer.from(SHORTCUTS, "utf16le").toString("base64")], { encoding: "utf8", windowsHide: true })
  if (done.status !== 0) {
    throw new Error(`Windows did not make the shortcut. ${(done.stderr ?? "").split("\n")[0] ?? ""}`.trim())
  }
}

function write(files: AppFile[]): void {
  for (const file of files) {
    mkdirSync(dirname(file.path), { recursive: true })
    writeFileSync(file.path, file.data)
    if (file.runs && process.platform !== "win32") {
      chmodSync(file.path, 0o755)
    }
  }
}

function dataHome(): string {
  const own = process.env.XDG_DATA_HOME ?? ""
  return own !== "" ? own : join(homedir(), ".local", "share")
}

function local(): string {
  return process.env.LOCALAPPDATA ?? join(homedir(), "AppData", "Local")
}

/** The Mac's own Desktop folder, or what Linux calls it. */
function desktop(): string {
  if (process.platform === "linux") {
    const found = (spawnSync("xdg-user-dir", ["DESKTOP"], { encoding: "utf8" }).stdout ?? "").trim()
    if (found !== "" && found !== homedir()) {
      return found
    }
  }
  return join(homedir(), "Desktop")
}

/** What the last `t3tui app` chose: "on" or "off". Kept by itself, since a t3tui that runs writes its config over any change. */
function choiceFile(): string {
  return join(configDir(), "app")
}

function choice(): string {
  return existsSync(choiceFile()) ? readFileSync(choiceFile(), "utf8").trim() : ""
}

function choose(value: string): void {
  mkdirSync(configDir(), { recursive: true, mode: 0o700 })
  writeFileSync(choiceFile(), `${value}\n`)
}

function macApp(): string {
  return join(homedir(), "Applications", `${NAME}.app`)
}

function windowsIcon(program: string): string {
  return join(dirname(program), "t3tui.ico")
}

function windowsFragment(): string {
  return join(local(), "Microsoft", "Windows Terminal", "Fragments", "t3tui", "t3tui.json")
}

/** Where the installer puts the program that draws the window. */
function windowFolder(program: string): string {
  return process.platform === "win32" ? join(dirname(program), "window") : join(dataHome(), "t3tui", "window")
}

function windowsLaunch(program: string): string {
  return join(windowFolder(program), "launch.toml")
}

function ownSettings(): string {
  return join(configDir(), "window.toml")
}

/** Writes the settings of the window on Windows, and opens it out of sight once. Returns its program, or "" where it does not work: it needs OpenGL. */
function windowsWindow(program: string): string {
  const folder = windowFolder(program)
  const window = join(folder, "t3tui-window.exe")
  if (!existsSync(window)) {
    return ""
  }
  const defaults = join(folder, "defaults.toml")
  const launch = windowsLaunch(program)
  write([
    { path: defaults, data: windowDefaults("win32", windowFont()), runs: false },
    { path: launch, data: windowLaunch(defaults, ownSettings(), homedir(), program), runs: false },
  ])
  const tried = spawnSync(window, ["--config-file", launch, "-o", "window.position={x=-32000,y=-32000}", "-e", program, "--version"], { timeout: 20_000, stdio: "ignore", windowsHide: true })
  return tried.status === 0 ? window : ""
}

/** Opens another t3tui in its own window, on Windows. False where that does not work. */
export function openWindow(program: string): boolean {
  const window = windowsWindow(program)
  if (window === "") {
    return false
  }
  const child = spawn(window, ["--config-file", windowsLaunch(program)], { stdio: "ignore", cwd: homedir() })
  child.on("error", () => {})
  child.unref()
  return true
}

/** Adds the app, and returns what it opens in when that is not its own window. */
function add(program: string, onDesktop: boolean): string {
  if (process.platform === "win32") {
    const image = windowsIcon(program)
    const window = windowsWindow(program)
    write([{ path: image, data: ico(), runs: false }])
    if (window === "") {
      write([{ path: windowsFragment(), data: windowsProfile(program, image), runs: false }])
    } else {
      rmSync(dirname(windowsFragment()), { recursive: true, force: true })
    }
    shortcuts(onDesktop ? "Programs,Desktop" : "Programs", program, image, window, false)
    return window === "" ? "Windows' own terminal" : ""
  }
  if (process.platform === "darwin") {
    const window = join(windowFolder(program), "alacritty")
    const has = existsSync(window)
    rmSync(macApp(), { recursive: true, force: true })
    write(macFiles(program, macApp(), has, ownSettings(), homedir()))
    if (has) {
      write([{ path: join(macApp(), "Contents", "MacOS", "alacritty"), data: readFileSync(window), runs: true }])
    }
    const link = join(desktop(), `${NAME}.app`)
    if (onDesktop && !existsSync(link)) {
      symlinkSync(macApp(), link)
    }
    return has ? "" : "Terminal"
  }
  const alacritty = (spawnSync("sh", ["-c", "command -v alacritty"], { encoding: "utf8" }).stdout ?? "").trim()
  const files = linuxFiles(program, dataHome(), alacritty)
  write(files)
  const entry = files[0]
  if (onDesktop && entry) {
    const path = join(desktop(), "t3tui.desktop")
    write([{ path, data: entry.data, runs: true }])
    // GNOME starts an icon on the desktop only once it is trusted.
    spawnSync("gio", ["set", path, "metadata::trusted", "true"], { stdio: "ignore" })
  }
  return alacritty === "" ? "your desktop's terminal" : "Alacritty"
}

function where(): string {
  return process.platform === "win32" ? "the Start menu" : process.platform === "darwin" ? "Applications, in your home folder" : "your applications"
}

/** Adds t3tui to the system's applications. `program` is this t3tui. Returns what to tell the person. */
export function addApp(program: string, onDesktop: boolean): string {
  const opens = add(program, onDesktop)
  choose("on")
  return `Added ${NAME} to ${where()}${onDesktop ? " and to the desktop" : ""}.${opens === "" ? "" : ` It opens in ${opens}.`}`
}

/** After an install or an update: brings the app up to date, or adds it the first time. Leaves a removed one alone. */
export function refreshApp(program: string): string {
  const before = choice()
  if (before === "off" || (before === "" && !hasScreen())) {
    return ""
  }
  if (before === "") {
    return `${addApp(program, false)} Remove it with t3tui app remove.`
  }
  add(program, false)
  return ""
}

/** Removes the app along with t3tui. Installed again, t3tui adds it again, unless the person had removed it before. */
export function forgetApp(program: string): void {
  const before = choice()
  removeApp(program)
  if (before !== "off") {
    rmSync(choiceFile(), { force: true })
  }
}

/** What the installer put there for the app's own window, and what `t3tui app` wrote beside it. */
export function windowFiles(program: string): string[] {
  const folder = windowFolder(program)
  // On Windows it is inside a folder that the person may have picked.
  return process.platform === "win32" ? ["t3tui-window.exe", "conpty.dll", "OpenConsole.exe", "LICENSES.txt", "launch.toml", "defaults.toml"].map((name) => join(folder, name)) : [folder]
}

export function removeApp(program: string): string {
  if (process.platform === "win32") {
    shortcuts("Programs,Desktop", program, "", "", true)
    rmSync(dirname(windowsFragment()), { recursive: true, force: true })
    rmSync(windowsIcon(program), { force: true })
  } else if (process.platform === "darwin") {
    rmSync(join(desktop(), `${NAME}.app`), { force: true })
    rmSync(macApp(), { recursive: true, force: true })
  } else {
    for (const file of linuxFiles(program, dataHome(), "")) {
      rmSync(file.path, { force: true })
    }
    rmSync(join(desktop(), "t3tui.desktop"), { force: true })
  }
  choose("off")
  return `Removed ${NAME} from ${where()}. t3tui itself is still here.`
}

/** Whether `program` is t3tui itself, and not the Node that runs its source. */
export function isInstalled(program: string): boolean {
  return !/^node(\.exe)?$/i.test(basename(program))
}
