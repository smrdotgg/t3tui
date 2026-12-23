import assert from "node:assert/strict"
import { spawnSync } from "node:child_process"
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { test } from "node:test"
import { windowDefaults, windowLaunch } from "../src/window.ts"
import { execQuoted, icns, ico, isInstalled, linuxFiles, macFiles, windowsProfile } from "../src/shortcut.ts"

const PNG = "89504e470d0a1a0a"
/** Neither the Mac's files nor Linux's are ever made on Windows, whose paths are written another way. */
const elsewhere = { skip: process.platform === "win32" }
const file = (files: ReturnType<typeof macFiles>, end: string) => String(files.find((item) => item.path.replaceAll("\\", "/").endsWith(end))?.data)

test("the Windows icon lists each picture where it is", () => {
  const icon = Buffer.from(ico())
  const count = icon.readUInt16LE(4)
  assert.equal(count, 6)
  let end = 6 + 16 * count
  for (let row = 0; row < count; row++) {
    const size = icon.readUInt32LE(6 + row * 16 + 8)
    const at = icon.readUInt32LE(6 + row * 16 + 12)
    assert.equal(at, end)
    assert.equal(icon.subarray(at, at + 8).toString("hex"), PNG)
    assert.equal(icon.readUInt32BE(at + 16) % 256, icon.readUInt8(6 + row * 16))
    end = at + size
  }
  assert.equal(end, icon.length)
})

test("the Mac icon's parts add up", () => {
  const icon = Buffer.from(icns())
  assert.equal(icon.toString("latin1", 0, 4), "icns")
  assert.equal(icon.readUInt32BE(4), icon.length)
  let at = 8
  while (at < icon.length) {
    assert.equal(icon.subarray(at + 8, at + 16).toString("hex"), PNG)
    at += icon.readUInt32BE(at + 4)
  }
  assert.equal(at, icon.length)
})

test("a desktop entry keeps odd paths whole", elsewhere, () => {
  assert.equal(execQuoted("/home/me/bin/t3tui"), '"/home/me/bin/t3tui"')
  assert.equal(execQuoted("/a b/$x%/t3tui"), '"/a b/\\\\$x%%/t3tui"')
  const entry = String(linuxFiles("/a b/t3tui", "/data", "")[0]?.data)
  assert.match(entry, /^Terminal=true$/m)
  assert.match(entry, /^Icon=\/data\/icons\/hicolor\/256x256\/apps\/t3tui\.png$/m)
  const fast = String(linuxFiles("/a b/t3tui", "/data", "/usr/bin/alacritty")[0]?.data)
  assert.match(fast, /^Exec="\/usr\/bin\/alacritty" --class t3tui --title T3TUI -e "\/a b\/t3tui"$/m)
  assert.match(fast, /^Terminal=false$/m)
})

test("the Mac's app has its own window, or Terminal's without one", elsewhere, () => {
  const own = macFiles("/x/t3tui", "/Apps/T3TUI.app", true, "/c/window.toml", "/home/me")
  assert.match(file(own, "MacOS/T3TUI"), /exec "\$here\/alacritty"/)
  assert.ok(!file(own, "Info.plist").includes("LSUIElement"))
  assert.match(file(own, "launch.toml"), /^import = \["\/Apps\/T3TUI\.app\/Contents\/Resources\/defaults\.toml", "\/c\/window\.toml"\]$/m)
  const plain = macFiles("/x/t3tui", "/Apps/T3TUI.app", false, "", "")
  assert.match(file(plain, "MacOS/T3TUI"), /exec open -a Terminal/)
  assert.match(file(plain, "Info.plist"), /LSUIElement/)
})

test("the Mac's scripts are valid shell, and run what they should", elsewhere, () => {
  const folder = mkdtempSync(join(tmpdir(), "t3tui-app-it's "))
  // In a folder of its own: to a Mac, t3tui and T3TUI are one file.
  mkdirSync(join(folder, "bin"))
  const program = join(folder, "bin", "t3tui")
  writeFileSync(program, "#!/bin/sh\necho it ran\nexit 3\n", { mode: 0o755 })
  const plain = macFiles(program, "/Apps/T3TUI.app", false, "", "")
  const path = join(folder, "T3TUI.command")
  writeFileSync(path, file(plain, "T3TUI.command"), { mode: 0o755 })
  const ran = spawnSync(path, [], { input: "\n", encoding: "utf8", timeout: 30_000, env: { ...process.env, TERM: "xterm" } })
  assert.match(ran.stdout, /it ran\n\nt3tui ended with 3/)

  // A window that only runs what it is told to, after -e.
  writeFileSync(join(folder, "alacritty"), '#!/bin/sh\necho "$1"\nshift 3\nexec "$@"\n', { mode: 0o755 })
  const launcher = join(folder, "T3TUI")
  writeFileSync(launcher, file(macFiles(program, "/Apps/T3TUI.app", true, "", ""), "MacOS/T3TUI"), { mode: 0o755 })
  const shown = spawnSync(launcher, [], { encoding: "utf8", timeout: 30_000, env: { ...process.env, SHELL: "/bin/bash" } })
  assert.match(shown.stdout, /^--config-file\n(.*\n)*it ran\n$/)
  assert.equal(shown.status, 3)
})

test("the window's settings keep Windows paths whole, and Windows' keys to itself", () => {
  const launch = windowLaunch("C:\\a b\\defaults.toml", "C:\\c\\window.toml", "C:\\me", "C:\\a b\\t3tui.exe")
  assert.match(launch, /^program = "C:\\\\a b\\\\t3tui\.exe"$/m)
  assert.match(launch, /^import = \["C:\\\\a b\\\\defaults\.toml", "C:\\\\c\\\\window\.toml"\]$/m)
  assert.match(windowDefaults("win32", "Cascadia Mono"), /^normal = \{ family = "Cascadia Mono" \}$/m)
  assert.match(windowDefaults("win32", ""), /chars = "\\u001b\\r"/)
  assert.ok(!windowDefaults("darwin", "").includes("powershell"))
})

test("the Windows Terminal profile starts t3tui with its icon", () => {
  const profile = JSON.parse(windowsProfile("C:\\a b\\t3tui.exe", "C:\\a b\\t3tui.ico")).profiles[0]
  assert.deepEqual(profile, { name: "T3TUI", commandline: '"C:\\a b\\t3tui.exe"', icon: "C:\\a b\\t3tui.ico", closeOnExit: "graceful" })
})

test("source run by Node is no app", () => {
  assert.equal(isInstalled("/usr/bin/node"), false)
  assert.equal(isInstalled("/usr/bin/t3tui"), true)
})
