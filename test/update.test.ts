import assert from "node:assert/strict"
import { test } from "node:test"
import { hasUpdate, isNewer, versionIn } from "../src/update.ts"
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
