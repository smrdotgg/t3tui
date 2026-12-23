import assert from "node:assert/strict"
import { spawn, spawnSync } from "node:child_process"
import { createHash } from "node:crypto"
import { chmodSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, utimesSync, writeFileSync } from "node:fs"
import { createServer } from "node:http"
import type { AddressInfo } from "node:net"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { after, before, test } from "node:test"

/** install.sh with a made-up release. The real ones are installed when they are built, on every system. */
const skip = process.platform === "win32"
const work = mkdtempSync(join(tmpdir(), "t3tui-install-"))
const release = join(work, "release")
let downloads = 0
const server = createServer((request, response) => {
  if (request.url === "/latest") {
    response.writeHead(302, { location: "/tag/v99.0.0" })
    response.end()
    return
  }
  const file = join(release, (request.url ?? "").slice(1).replace(/^t3tui-.*\.gz$/, "t3tui.tar.gz"))
  downloads += file.endsWith(".gz") ? 1 : 0
  response.writeHead(existsSync(file) ? 200 : 404)
  response.end(existsSync(file) ? readFileSync(file) : "")
})

function program(folder: string, version: string): void {
  writeFileSync(join(folder, "t3tui"), `#!/bin/sh\n[ "$1" != --version ] || echo ${version}\n`)
  chmodSync(join(folder, "t3tui"), 0o755)
}

before(async () => {
  if (skip) {
    return
  }
  mkdirSync(release)
  program(release, "2.10.0")
  assert.equal(spawnSync("tar", ["-czf", join(release, "t3tui.tar.gz"), "-C", release, "t3tui"]).status, 0)
  const sum = createHash("sha256").update(readFileSync(join(release, "t3tui.tar.gz"))).digest("hex")
  const names = ["linux-x64", "linux-arm64", "macos-x64", "macos-arm64"]
  writeFileSync(join(release, "SHA256SUMS"), names.map((name) => `${sum}  t3tui-${name}.tar.gz\n`).join(""))
  copyFileSync(join(import.meta.dirname, "..", "install.sh"), join(release, "install.sh"))
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done))
})
after(() => {
  server.close()
  rmSync(work, { recursive: true, force: true })
})

let count = 0
function folder(version: string): string {
  const dir = join(work, `it's bin ${count++}`)
  mkdirSync(dir)
  if (version !== "") {
    program(dir, version)
  }
  return dir
}
function install(dir: string, more: { [name: string]: string } = {}): Promise<{ code: number | null; said: string }> {
  return new Promise((done) => {
    const env = { ...process.env, HOME: work, T3TUI_BASE_URL: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, T3TUI_INSTALL: dir, T3TUI_NO_MODIFY_PATH: "1", T3TUI_NO_APP: "1", ...more }
    const child = spawn("sh", [join(import.meta.dirname, "..", "install.sh")], { env })
    let said = ""
    child.stdout.on("data", (chunk) => (said += String(chunk)))
    child.stderr.on("data", (chunk) => (said += String(chunk)))
    child.on("close", (code) => done({ code, said }))
  })
}
const versionIn = (dir: string) => spawnSync(join(dir, "t3tui"), ["--version"], { encoding: "utf8" }).stdout.trim()
const auto = { T3TUI_AUTO: "1" }

test("many that update by themselves at once leave one whole program, and nothing else", { skip }, async () => {
  const dir = folder("2.9.0")
  const all = await Promise.all(Array.from({ length: 6 }, () => install(dir, auto)))
  assert.deepEqual(all.map((one) => one.code), [0, 0, 0, 0, 0, 0], all.map((one) => one.said).join("\n"))
  assert.equal(versionIn(dir), "2.10.0")
  assert.deepEqual(readdirSync(dir), ["t3tui"])
})

test("it does not put an older version over a newer one, unless a person does", { skip }, async () => {
  const dir = folder("2.11.0")
  assert.equal((await install(dir, auto)).code, 0)
  assert.equal(versionIn(dir), "2.11.0")
  assert.equal((await install(dir)).code, 0)
  assert.equal(versionIn(dir), "2.10.0")
  // Nor where t3tui was uninstalled, and then without a download.
  const none = folder("")
  const had = downloads
  assert.notEqual((await install(none, auto)).code, 0)
  assert.equal(downloads, had)
  assert.deepEqual(readdirSync(none), [])
})

test("it waits for its turn, and not for one that crashed", { skip }, async () => {
  const dir = folder("2.9.0")
  const lock = join(dir, ".t3tui.lock")
  mkdirSync(lock)
  let done = false
  const waits = install(dir, auto).then((one) => {
    done = true
    return one
  })
  await new Promise((resolve) => setTimeout(resolve, 1500))
  assert.equal(done, false)
  assert.equal(versionIn(dir), "2.9.0")
  rmSync(lock, { recursive: true })
  assert.equal((await waits).code, 0)
  assert.equal(versionIn(dir), "2.10.0")
  program(dir, "2.9.0")
  mkdirSync(lock)
  const old = Date.now() / 1000 - 300
  utimesSync(lock, old, old)
  assert.equal((await install(dir)).code, 0)
  assert.equal(versionIn(dir), "2.10.0")
  assert.deepEqual(readdirSync(dir), ["t3tui"])
})

test("t3tui installs a newer version by itself, and then only wants to be started again", { skip }, async () => {
  const dir = folder("0.0.1")
  const real = { ...process.env }
  Object.assign(process.env, { T3TUI_BASE_URL: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, T3TUI_NO_APP: "1", HOME: work })
  const { Updates } = await import("../src/update.ts")
  let alone = false
  const updates = new Updates(join(dir, "t3tui"), () => alone, () => {})
  await updates.ask()
  assert.equal(updates.state, "update")
  assert.equal(versionIn(dir), "0.0.1")
  alone = true
  const waits = updates.install()
  assert.equal(updates.state, "")
  await waits
  assert.equal(versionIn(dir), "2.10.0")
  assert.equal(updates.state, "restart")
  // Where it cannot, a person has to.
  const locked = folder("0.0.1")
  chmodSync(locked, 0o555)
  const other = new Updates(join(locked, "t3tui"), () => true, () => {})
  const had = downloads
  await other.ask()
  assert.equal(other.state, process.getuid?.() === 0 ? "restart" : "update")
  assert.equal(downloads, process.getuid?.() === 0 ? had + 1 : had)
  chmodSync(locked, 0o755)
  for (const name of ["T3TUI_BASE_URL", "T3TUI_NO_APP"]) {
    delete process.env[name]
  }
  process.env.HOME = real.HOME
})
