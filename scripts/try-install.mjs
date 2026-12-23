// Watches the installers in a terminal, as a person sees them: node scripts/try-install.mjs <folder with the release>
// It needs node-pty.
import assert from "node:assert/strict"
import { spawn, spawnSync } from "node:child_process"
import { chmodSync, existsSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs"
import { homedir, tmpdir } from "node:os"
import { join } from "node:path"
import { fileURLToPath } from "node:url"
import xterm from "@xterm/headless"
import pty from "node-pty"

const [folder = "release", only = ""] = process.argv.slice(2)
const PORT = 8126
const windows = process.platform === "win32"
const base = `http://127.0.0.1:${PORT}`
// Slow enough to see something of it.
const server = spawn(process.execPath, [fileURLToPath(new URL("serve.mjs", import.meta.url)), folder, String(PORT), "2"], { stdio: "inherit" })
process.on("exit", () => server.kill())
for (let tries = 0; ; tries++) {
  const there = await fetch(`${base}/SHA256SUMS`).then((response) => response.ok, () => false)
  if (there) {
    break
  }
  assert.ok(tries < 50, "The server did not start.")
  await new Promise((done) => setTimeout(done, 100))
}

const work = mkdtempSync(join(tmpdir(), "t3tui-try-"))
const dir = join(work, "bin")
const program = join(dir, windows ? "t3tui.exe" : "t3tui")
const env = { ...process.env, HOME: homedir(), T3TUI_BASE_URL: base, T3TUI_INSTALL: dir, T3TUI_NO_MODIFY_PATH: "1", T3TUI_NO_APP: "1", TERM: "xterm-256color", LC_ALL: "en_US.UTF-8" }
const NATIVE = /web re(sponse|quest)|response stream|number of bytes|\[o+ |is incomplete/i

/** Runs a command in a terminal, and returns each different screen of it. */
function watch(file, args, more = {}, columns = 100) {
  return new Promise((done) => {
    const terminal = pty.spawn(file, args, { name: "xterm-256color", cols: columns, rows: 30, env: { ...env, ...more }, cwd: process.cwd() })
    const vt = new xterm.Terminal({ cols: columns, rows: 30, scrollback: 0, allowProposedApi: true })
    vt.onData((reply) => terminal.write(reply))
    const screens = []
    let raw = ""
    terminal.onData((data) => {
      raw += data
      vt.write(data, () => {
        const now = Array.from({ length: 30 }, (_, row) => vt.buffer.active.getLine(row)?.translateToString(true) ?? "").join("\n").trimEnd()
        if (now !== screens.at(-1)) {
          screens.push(now)
        }
      })
    })
    const start = Date.now()
    // The last of what it wrote can come after its end.
    terminal.onExit(({ exitCode }) => {
      const spent = Date.now() - start
      setTimeout(() => done({ exitCode, screens, raw, spent }), 500)
    })
  })
}

async function check(name, title, file, args, more) {
  const { exitCode, screens, raw, spent } = await watch(file, args, more)
  const last = screens.at(-1) ?? ""
  const say = () => `${name}\n${last}\n${JSON.stringify(raw.slice(-3000))}`
  const bars = screens.filter((screen) => /Downloading .*%/.test(screen))
  const parts = bars.map((screen) => Number(/(\d+)%/.exec(screen)?.[1]))
  console.log(`--- ${name}: ${spent} ms, ${bars.length} times a bar: ${parts.join(" ")}\n${bars[bars.length >> 1] ?? ""}\n\n${last}`)
  assert.equal(exitCode, 0, say())
  assert.ok(new Set(parts).size > 5, `The bar did not move. ${say()}`)
  assert.ok(parts.every((part, at) => at === 0 || part >= parts[at - 1]), `The bar went back. ${say()}`)
  const from = screens.findIndex((screen) => screen.includes(title))
  assert.ok(from >= 0, `It does not say "${title}". ${say()}`)
  // PowerShell can draw one while it fetches the script itself, before that.
  const native = screens.slice(from).find((screen) => NATIVE.test(screen))
  assert.equal(native, undefined, `PowerShell drew a bar of its own.\n${native}`)
  assert.ok(!last.includes("Downloading ") && !last.includes("Looking for"), `A bar was left behind. ${say()}`)
  for (const word of ["Downloaded", "Checked", "Installed"]) {
    assert.ok(last.includes(word), `It does not say "${word}". ${say()}`)
  }
  assert.ok(raw.lastIndexOf("\x1b[?25h") > raw.lastIndexOf("\x1b[?25l"), `The cursor is still hidden. ${say()}`)
  return spent
}

/** A t3tui that is open puts the newest version in the place of what is installed, without a word. */
async function updatesItself() {
  const whole = readFileSync(program)
  const terminal = pty.spawn(program, [], { name: "xterm-256color", cols: 100, rows: 30, env: { ...env, T3TUI_HOME: join(work, "home") }, cwd: process.cwd() })
  let raw = ""
  terminal.onData((data) => (raw += data))
  let ended = false
  terminal.onExit(() => (ended = true))
  const until = async (what, check, seconds) => {
    const end = Date.now() + seconds * 1000
    while (!check()) {
      if (Date.now() > end) {
        terminal.kill()
        assert.fail(`${what}\n${JSON.stringify(raw.slice(-2000))}`)
      }
      await new Promise((done) => setTimeout(done, 200))
    }
  }
  await new Promise((done) => setTimeout(done, 1500))
  // It is open, and has not heard of a newer version yet. Something else takes its place, as a program that does not run.
  renameSync(program, `${program}.old-try`)
  writeFileSync(program, "nothing\n")
  chmodSync(program, 0o755)
  await until("It did not update by itself.", () => same(whole), 45)
  // The new one is there a moment before the installer is done.
  await until("The installer did not let go of the folder.", () => !existsSync(join(dir, ".t3tui.lock")), 20)
  assert.ok(!/Downloading|install/i.test(raw), raw)
  terminal.write("\x03")
  await new Promise((done) => setTimeout(done, 200))
  terminal.write("\x03")
  await until("It did not quit.", () => ended, 10)
  console.log("ok  t3tui updates by itself")
}

function same(whole) {
  try {
    return readFileSync(program).equals(whole)
  } catch {
    // Windows is still busy with it.
    return false
  }
}

try {
  const shells = windows ? ["powershell.exe", "pwsh.exe"] : ["sh"]
  for (const shell of shells) {
    const command = windows ? ["-NoProfile", "-Command", `irm ${base}/install.ps1 | iex`] : ["-c", `curl -fsSL ${base}/install.sh | sh`]
    const plain = spawnSync(shell, command, { env, encoding: "utf8" })
    console.log(`--- ${shell} with no terminal\n${plain.stdout}${plain.stderr}`)
    assert.equal(plain.status, 0)
    assert.ok(!plain.stdout.includes("%") && !plain.stdout.includes("\x1b"), plain.stdout)
    rmSync(dir, { recursive: true, force: true, maxRetries: 20, retryDelay: 200 })
    // Too narrow for a bar, so this is how long all the rest takes.
    const narrow = await watch(shell, command, {}, 45)
    assert.equal(narrow.exitCode, 0, narrow.raw)
    assert.ok(!narrow.raw.includes("%"), narrow.raw)
    console.log(`--- ${shell} with no room for a bar: ${narrow.spent} ms`)
    rmSync(dir, { recursive: true, force: true, maxRetries: 20, retryDelay: 200 })
    let seen = await check(`a first install in ${shell}`, "Installing t3tui", shell, command, windows && shell === "pwsh.exe" ? { WT_SESSION: "made-up" } : {})
    if (seen >= narrow.spent + 1000) {
      // A busy machine can hold up one of them. A bar that takes time does so again.
      rmSync(dir, { recursive: true, force: true, maxRetries: 20, retryDelay: 200 })
      seen = await check(`a first install in ${shell}, again`, "Installing t3tui", shell, command, {})
    }
    assert.ok(seen < narrow.spent + 1000, `The bar takes time of its own: ${seen} ms with it, and ${narrow.spent} ms without.`)
    if (only === "" && shell === shells[0]) {
      await check("t3tui update", "Updating t3tui", program, ["update"])
      await updatesItself()
    }
    rmSync(dir, { recursive: true, force: true, maxRetries: 20, retryDelay: 200 })
  }
  console.log("ok  the installers show their own bar, and no other")
} finally {
  rmSync(work, { recursive: true, force: true, maxRetries: 20, retryDelay: 200 })
}
process.exit(0)
