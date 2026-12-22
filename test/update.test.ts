import assert from "node:assert/strict"
import { test } from "node:test"
import { during, hasUpdate, installer, isNewer, versionIn } from "../src/update.ts"
import { VERSION } from "../src/version.ts"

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
