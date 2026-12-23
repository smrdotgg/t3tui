import assert from "node:assert/strict"
import { mkdtempSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { test } from "node:test"
import type { Obj } from "../src/json.ts"
import { start, threadRow } from "./demo.ts"

process.env.T3TUI_HOME = mkdtempSync(join(tmpdir(), "t3tui-restart-"))

const threads = () => [threadRow("a", "First"), threadRow("b", "Second"), threadRow("c", "A side chat", { lineage: { sideChat: true, parentThreadId: "a" } })]
/** As a file would give it back. */
const again = (left: Obj | undefined) => JSON.parse(JSON.stringify(left)) as Obj

test("a restart brings back the thread, and what was written and attached in every one", () => {
  const before = start(110, 32, { threads: threads() })
  before.app.openThread("a")
  before.screen.type("for the first")
  before.app.openThread("b")
  before.screen.type("half a tho")
  before.app.attached.set("b", [{ name: "a.png", mime: "image/png", image: true, bytes: Buffer.from([1, 2, 255]) }])
  before.app.restart()
  const left = again(before.log.restarted[0])
  // The new one: its list of threads comes after it was told where to go on.
  const after = start(110, 32, { threads: [] })
  after.app.draft = null
  after.app.resume(left)
  after.session["heard"]({ kind: "snapshot", snapshot: { projects: [], threads: threads() } })
  after.session["events"].changed()
  after.screen.settle()
  assert.equal(after.app.thread?.id, "b")
  assert.equal(after.app.editor.value, "half a tho")
  assert.deepEqual(after.app.files().map((file) => [file.name, file.mime, file.image, [...file.bytes]]), [["a.png", "image/png", true, [1, 2, 255]]])
  after.screen.type("ught")
  assert.equal(after.app.editor.value, "half a thought")
  after.app.openThread("a")
  assert.equal(after.app.editor.value, "for the first")
})

test("a restart brings back a new thread that was not sent, and a terminal", () => {
  const before = start(110, 32, { threads: threads() })
  before.app.newThread("p1")
  before.screen.type("Start with this")
  before.app.restart()
  const after = start(110, 32, { threads: threads() })
  after.app.thread = null
  after.app.resume(again(before.log.restarted[0]))
  after.session["events"].changed()
  assert.equal(after.app.thread, null)
  assert.equal(after.app.draft?.projectId, "p1")
  assert.equal(after.app.editor.value, "Start with this")
  before.app.openThread("b")
  before.app.openTerminal("term-2")
  before.app.restart()
  const last = start(110, 32, { threads: threads() })
  last.app.thread = null
  last.app.resume(again(before.log.restarted[1]))
  last.session["events"].changed()
  assert.deepEqual([last.app.listedId(), last.app.terminal?.id], ["b", "term-2"])
})

test("a thread that is gone opens another, and a message on its way is waited for", () => {
  const t = start(110, 32, { threads: threads() })
  t.app.thread = null
  t.app.resume({ thread: "gone", texts: { a: 5 }, files: "no" })
  t.session["events"].changed()
  assert.equal(t.app.listedId(), "a")
  t.app.sending.push({ threadId: "a", text: "hi", queued: false })
  t.app.restart()
  assert.equal(t.log.restarted.length, 0)
})
