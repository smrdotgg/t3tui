import assert from "node:assert/strict"
import { spawnSync } from "node:child_process"
import { mkdtempSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { test } from "node:test"
import { execQuoted, icns, ico, isInstalled, linuxFiles, macFiles, macTerminal, windowsProfile } from "../src/shortcut.ts"

const PNG = "89504e470d0a1a0a"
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

test("a desktop entry keeps odd paths whole", () => {
  assert.equal(execQuoted("/home/me/bin/t3tui"), '"/home/me/bin/t3tui"')
  assert.equal(execQuoted("/a b/$x%/t3tui"), '"/a b/\\\\$x%%/t3tui"')
  const entry = String(linuxFiles("/a b/t3tui", "/data")[0]?.data)
  assert.match(entry, /^Terminal=true$/m)
  assert.match(entry, /^Icon=\/data\/icons\/hicolor\/256x256\/apps\/t3tui\.png$/m)
})

test("a Mac opens the terminal it was added from", () => {
  assert.equal(macTerminal({ TERM_PROGRAM: "ghostty", TERM: "xterm-ghostty" }), "ghostty")
  assert.equal(macTerminal({ TERM_PROGRAM: "iTerm.app" }), "iterm")
  assert.equal(macTerminal({ TERM_PROGRAM: "WezTerm" }), "wezterm")
  assert.equal(macTerminal({ TERM: "xterm-kitty" }), "kitty")
  assert.equal(macTerminal({ TERM_PROGRAM: "Apple_Terminal", TERM: "xterm-256color" }), "terminal")
  assert.equal(macTerminal({ TERM_PROGRAM: "tmux" }), "terminal")
  const own = macFiles("/x/t3tui", "/Apps/T3TUI.app", "ghostty")
  assert.match(file(own, "MacOS/T3TUI"), /open -na "\$app" --args -e/)
  assert.match(file(own, "MacOS/T3TUI"), /exec open -a Terminal/)
})

test("the Mac's scripts are valid shell, and run what they should", { skip: process.platform === "win32" }, () => {
  const folder = mkdtempSync(join(tmpdir(), "t3tui-app-it's "))
  const program = join(folder, "t3tui")
  writeFileSync(program, "#!/bin/sh\necho it ran\nexit 3\n", { mode: 0o755 })
  for (const terminal of ["terminal", "ghostty", "iterm"]) {
    for (const end of ["MacOS/T3TUI", "T3TUI.command"]) {
      const script = file(macFiles(program, "/Apps/T3TUI.app", terminal), end)
      const checked = spawnSync("sh", ["-n"], { input: script, encoding: "utf8" })
      assert.equal(checked.status, 0, checked.stderr)
    }
  }
  const path = join(folder, "T3TUI.command")
  writeFileSync(path, file(macFiles(program, "/Apps/T3TUI.app", "terminal"), "T3TUI.command"), { mode: 0o755 })
  const ran = spawnSync(path, [], { input: "\n", encoding: "utf8", env: { ...process.env, TERM: "xterm" } })
  assert.match(ran.stdout, /it ran\n\nt3tui ended with 3/)
})

test("the Windows Terminal profile starts t3tui with its icon", () => {
  const profile = JSON.parse(windowsProfile("C:\\a b\\t3tui.exe", "C:\\a b\\t3tui.ico")).profiles[0]
  assert.deepEqual(profile, { name: "T3TUI", commandline: '"C:\\a b\\t3tui.exe"', icon: "C:\\a b\\t3tui.ico", closeOnExit: "graceful" })
})

test("source run by Node is no app", () => {
  assert.equal(isInstalled("/usr/bin/node"), false)
  assert.equal(isInstalled("/usr/bin/t3tui"), true)
})
