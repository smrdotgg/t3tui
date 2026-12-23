import assert from "node:assert/strict"
import { chmodSync, mkdtempSync, renameSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { test } from "node:test"
import { during, hasUpdate, installer, isNewer, Updates, versionIn } from "../src/update.ts"
import { VERSION } from "../src/version.ts"
import { mouse, start } from "./demo.ts"

process.env.T3TUI_HOME = mkdtempSync(join(tmpdir(), "t3tui-update-"))

test("the newest version is told from an older one", () => {
  assert.equal(versionIn("https://github.com/smrdotgg/t3tui/releases/tag/v0.7.10"), "0.7.10")
  assert.equal(versionIn("https://github.com/smrdotgg/t3tui/releases"), "")
  assert.equal(isNewer("0.7.10", "0.7.9"), true)
  assert.equal(isNewer("0.7.9", "0.7.9"), false)
  assert.equal(isNewer("0.7.9", "0.8.0"), false)
})

test("it updates to a newer version only, and leaves a GitHub that does not answer to the installer", async () => {
  const real = globalThis.fetch
  const answers = (url: string) => {
    globalThis.fetch = () => Promise.resolve({ url } as Response)
  }
  answers(`https://github.com/x/y/releases/tag/v${VERSION}`)
  assert.equal(await hasUpdate(), false)
  answers("https://github.com/x/y/releases/tag/v99.0.0")
  assert.equal(await hasUpdate(), true)
  answers("https://github.com/x/y/releases")
  assert.equal(await hasUpdate(), true)
  globalThis.fetch = () => Promise.reject(new Error("no network"))
  assert.equal(await hasUpdate(), true)
  globalThis.fetch = real
})

test("something moves while it waits, and nothing once it has what it waits for", async () => {
  const written: string[] = []
  let give: (value: string) => void = () => {}
  const waits = during("Looking", new Promise<string>((resolve) => (give = resolve)), (text) => written.push(text))
  assert.match(written[0] ?? "", /Looking/)
  await new Promise((resolve) => setTimeout(resolve, 200))
  const before = written.length
  assert.ok(before >= 3)
  give("there")
  assert.equal(await waits, "there")
  assert.equal(written.length, before + 1)
  assert.match(written.at(-1) ?? "", /^\r +\r$/)
  await new Promise((resolve) => setTimeout(resolve, 120))
  assert.equal(written.length, before + 1)
  await assert.rejects(during("Looking", Promise.reject(new Error("no network")), () => {}), /no network/)
})

test("the installer is fetched, and says why when it is not", async () => {
  const real = globalThis.fetch
  const asked: string[] = []
  globalThis.fetch = (url) => {
    asked.push(String(url))
    return Promise.resolve(new Response("#!/bin/sh", { status: asked.length === 1 ? 200 : 404 }))
  }
  assert.equal(await installer("install.sh", "https://x.test/download"), "#!/bin/sh")
  await assert.rejects(installer("install.sh", "https://x.test/download"), /404/)
  assert.equal(asked[0], "https://x.test/download/install.sh")
  globalThis.fetch = real
})

test("it notices a newer release, and that another terminal has installed it already", { skip: process.platform === "win32" }, async () => {
  const folder = mkdtempSync(join(tmpdir(), "t3tui-copy-"))
  const program = join(folder, "t3tui")
  const install = (script: string) => {
    writeFileSync(`${program}.new`, `#!/bin/sh\n${script}\n`)
    chmodSync(`${program}.new`, 0o755)
    renameSync(`${program}.new`, program)
  }
  install(`echo ${VERSION}`)
  let changes = 0
  const updates = new Updates(program, () => false, () => changes++)
  const real = globalThis.fetch
  const release = async (version: string) => {
    globalThis.fetch = () => Promise.resolve({ url: `https://github.com/x/y/releases/tag/v${version}` } as Response)
    await updates.ask()
    globalThis.fetch = real
  }
  await release(VERSION)
  await updates.look()
  assert.deepEqual([updates.state, changes], ["", 0])
  await release("98.0.0")
  assert.equal(updates.state, "update")
  // Half copied, and then whole.
  install("exit 1")
  await updates.look()
  assert.equal(updates.state, "update")
  install("echo 98.0.0")
  await updates.look()
  assert.deepEqual([updates.state, updates.installed], ["restart", "98.0.0"])
  // One that came out since is worth getting before a restart.
  await release("99.0.0")
  assert.equal(updates.state, "update")
  // GitHub does not answer, or the program is gone: nothing changes.
  globalThis.fetch = () => Promise.reject(new Error("no network"))
  await updates.ask()
  globalThis.fetch = real
  rmSync(program)
  await updates.look()
  assert.equal(updates.state, "update")
  rmSync(folder, { recursive: true })
})

test("the corner of the window says so in one line", () => {
  for (const columns of [110, 160]) {
    const t = start(columns, 32)
    const updates = new Updates("", () => false, () => {})
    t.app.updates = updates
    const last = () => {
      t.screen.frame.redraw()
      t.screen.settle()
      return (t.screen.screen().at(-1) ?? "").trimEnd()
    }
    assert.doesNotMatch(last(), /update/)
    updates.released = "99.0.0"
    assert.match(last(), /Update available$/)
    assert.ok(last().length >= columns - 3)
    t.app.pressUpdate()
    assert.deepEqual(t.log.copied, ["t3tui update"])
    t.app.toast = null
    updates.installed = "99.0.0"
    assert.match(last(), /Restart to update$/)
    const y = 31
    mouse(t, 0, columns - 6, y)
    mouse(t, 0, columns - 6, y, true)
    assert.equal(t.log.restarted.length, 1)
  }
})
