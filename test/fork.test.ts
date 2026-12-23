import assert from "node:assert/strict"
import { mkdtempSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { test } from "node:test"
import type { Obj } from "../src/json.ts"
import { gist } from "../src/fork.ts"
import { at, item, mouse, snapshot, start, threadRow, tick } from "./demo.ts"

process.env.T3TUI_HOME = mkdtempSync(join(tmpdir(), "t3tui-fork-"))

type T = ReturnType<typeof start>
const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64")
const mine = (text: string, runId: string, more: Obj = {}) => item("user_message", { text, runId, createdBy: "user", ...more })
const reply = (text: string, runId: string, more: Obj = {}) => item("assistant_message", { text, runId, ...more })
const run = (id: string, status = "completed") => ({ id, status, startedAt: at(6), completedAt: at(5) })

function talk(items: Obj[], runs: Obj[], extra: Obj = {}, options: Parameters<typeof start>[2] = {}): T {
  const t = start(90, 34, { config: { sidebar: false, aside: false }, ...options })
  t.stream(snapshot("t1", items, { runs }, extra))
  return t
}
const three = () =>
  talk(
    [
      mine("Read the port", "r1"),
      reply("It reads PORT now.", "r1"),
      mine("Add a test", "r2", { attachments: [{ type: "image", id: "a1", name: "shot.png", mimeType: "image/png" }, { type: "file", id: "a2", name: "log.txt", mimeType: "text/plain" }] }),
      reply("Looking at the tests.", "r2"),
      reply("There is one now.", "r2"),
    ],
    [run("r1"), run("r2")],
  )

function menu(t: T, value: string, choice: string): void {
  const go = (what: string, button: number) => {
    const place = t.screen.find(what)
    assert.ok(place, `no ${what} in\n${t.text()}`)
    mouse(t, button, place.x + 1, place.y)
    mouse(t, button, place.x + 1, place.y, true)
    t.screen.settle()
  }
  go(value, 2)
  go(choice, 0)
}
async function settle(t: T): Promise<void> {
  for (let turn = 0; turn < 6; turn++) {
    await tick()
  }
  t.screen.settle()
}
const source = (t: T) => {
  const sent = t.session.sent("thread.fork")
  return sent.map((entry) => [entry["sourceThreadId"], (entry["sourcePoint"] as Obj)["runId"]])
}

test("a fork from one's own message leaves it out, and has it with its files as the draft", async () => {
  const t = three()
  t.session.images = PNG
  t.session.answers.set("assets.createUrl", { relativeUrl: "/api/assets/x/y" })
  t.app.setText("Something else")
  menu(t, "Add a test", "Fork from here, with this")
  await settle(t)
  assert.deepEqual(source(t), [["t1", "r1"]])
  assert.notEqual(t.app.thread?.id, "t1")
  assert.equal(t.app.text(), "Add a test")
  assert.equal(t.app.editor.value, "Add a test")
  assert.deepEqual(t.app.files().map((file) => [file.name, file.mime, file.image, file.bytes.equals(PNG)]), [
    ["shot.png", "image/png", true, true],
    ["log.txt", "text/plain", false, true],
  ])
  const asked = t.session.calls.filter((call) => call.tag === "assets.createUrl").map((call) => (call.payload["resource"] as Obj)["attachmentId"])
  assert.deepEqual([...new Set(asked)], ["a1", "a2"])
  // Nothing was sent, and the thread it came from keeps its own draft.
  assert.equal(t.session.sent("message.dispatch").length, 0)
  t.app.openThread("t1")
  assert.equal(t.app.text(), "Something else")
})

test("a fork goes on without a file that is gone, and says so", async () => {
  const t = three()
  t.session.answers.set("assets.createUrl", { relativeUrl: "/api/assets/x/y" })
  menu(t, "Add a test", "Fork from here, with this")
  await settle(t)
  assert.equal(t.app.text(), "Add a test")
  assert.deepEqual(t.app.files(), [])
  assert.match(t.text(), /no longer has shot\.png, log\.txt/)
})

test("a fork from a reply keeps its whole turn, and says when more came after it", async () => {
  const t = three()
  menu(t, "Looking at", "Fork the thread after this turn")
  await settle(t)
  assert.deepEqual(source(t), [["t1", "r2"]])
  assert.equal(t.app.text(), "")
})

test("the first message starts a new thread like the one it was in", async () => {
  const row = threadRow("t1", "Read the port", { runtimeMode: "approval-required", worktreePath: "/w/t1" })
  const t = start(90, 34, { config: { sidebar: false, aside: false }, threads: [row] })
  t.stream(snapshot("t1", [mine("From the start", "r1"), reply("Done.", "r1")], { thread: row }))
  t.app.drafts.set("", "Unsent")
  menu(t, "From the start", "Fork from here, with this")
  await settle(t)
  assert.deepEqual(source(t), [])
  assert.equal(t.app.thread, null)
  assert.deepEqual([t.app.draft?.projectId, t.app.draft?.worktree, t.app.draft?.runtimeMode, t.app.draft?.model["model"]], ["p1", true, "approval-required", "opus"])
  assert.equal(t.app.text(), "From the start\nUnsent")
  assert.match(t.text(), /Nothing came before that message/)
})

test("what was sent while the agent worked takes along what its turn began with", async () => {
  const t = talk([mine("One", "r1"), reply("Yes.", "r1"), mine("Two", "r2"), reply("Hm.", "r2"), mine("And blue", "r2")], [run("r1"), run("r2", "running")])
  menu(t, "And blue", "Fork from here, with this")
  await settle(t)
  assert.deepEqual(source(t), [["t1", "r1"]])
  assert.equal(t.app.text(), "Two\n\nAnd blue")
  assert.match(t.text(), /from before that turn/)
})

test("what a fork shows of another thread is forked from that one", async () => {
  const t = start(90, 34, { config: { sidebar: false, aside: false } })
  const old = [mine("One", "r1", { threadId: "t0" }), reply("Yes.", "r1", { threadId: "t0" })]
  const own = [item("fork", { runId: null, threadId: "t1" }), mine("Two", "r9", { threadId: "t1" })]
  const all = snapshot("t1", [], { runs: [run("r9")] })
  const rows = [...old, ...own].map((entry, position) => ({ position, visibility: entry["threadId"] === "t0" ? "inherited" : entry["type"] === "fork" ? "synthetic" : "local", item: entry }))
  ;(all["projection"] as Obj)["visibleTurnItems"] = rows
  t.stream(all)
  menu(t, "Two", "Fork from here, with this")
  await settle(t)
  assert.deepEqual(source(t), [["t0", "r1"]])
})

test("/fork lists the messages, the latest first, and forks from the one chosen", async () => {
  const t = three()
  t.screen.type("/fork")
  t.screen.press("enter")
  t.screen.settle()
  const rows = t.app.picked()
  assert.deepEqual(rows.map((row) => [row.label, row.end]), [
    ["There is one now.", "Agent 5m"],
    ["Add a test", "You 5m"],
    ["It reads PORT now.", "Agent 5m"],
    ["Read the port", "You 5m"],
  ])
  t.screen.type("port now")
  t.screen.press("enter")
  await settle(t)
  assert.deepEqual(source(t), [["t1", "r1"]])
  assert.equal(t.app.text(), "")
})

test("the turn before a message is loaded when it is further back", async () => {
  const t = talk([mine("Two", "r2"), reply("Yes.", "r2")], [run("r2")], { historyCursor: "c1", hasMoreHistory: true })
  const model = t.app.thread
  assert.ok(model)
  let pages = 0
  t.session.loadHistory = (of) => {
    pages++
    of.prepend([{ visibility: "local", item: pages === 1 ? item("command_execution", { runId: "r2" }) : reply("Before.", "r1") }])
    of.cursor = pages === 1 ? "c2" : "c3"
    return Promise.resolve()
  }
  t.app.pickFork()
  assert.equal(t.app.picked().at(-1)?.label, "Load earlier messages")
  t.app.picker = null
  t.screen.settle()
  menu(t, "Two", "Fork from here, with this")
  await settle(t)
  assert.deepEqual(source(t), [["t1", "r1"]])
  // A page that does not come is no reason to start from nothing.
  t.app.openThread("t1")
  t.stream(snapshot("t1", [mine("Three", "r2")], { runs: [run("r2")] }, { historyCursor: "c1", hasMoreHistory: true }))
  t.session.loadHistory = (of) => {
    of.error = "HTTP 500"
    of.hasMore = false
    return Promise.resolve()
  }
  menu(t, "Three", "Fork from here, with this")
  await settle(t)
  assert.equal(source(t).length, 1)
  assert.equal(t.app.thread?.id, "t1")
  assert.match(t.text(), /could not be loaded: HTTP 500/)
})

test("a message is listed by its first words, without their marks", () => {
  const of = (text: string, more: Obj = {}) => {
    const t = talk([mine(text, "r1", more)], [run("r1")])
    return gist(t.app.thread?.items[0] ?? assert.fail())
  }
  assert.equal(of("\n## The **port** is `3000`\nmore"), "The port is 3000")
  assert.equal(of("> quoted\n\nyes"), "quoted")
  assert.equal(of("---\n1. one"), "one")
  assert.equal(of("-5 degrees"), "-5 degrees")
  assert.equal(of("", { attachments: [{ type: "image", id: "a", name: "shot.png" }] }), "shot.png")
})

test("a side chat and what another thread sent offer no fork", () => {
  const t = talk([item("user_message", { text: "From elsewhere", createdBy: "agent" }), reply("Working", "r1")], [run("r1", "running")])
  assert.deepEqual(t.app.actions(t.app.thread?.items[0] ?? assert.fail()).map((action) => action.short).includes("fork"), false)
  assert.deepEqual(t.app.actions(t.app.thread?.items[1] ?? assert.fail()).map((action) => action.short).includes("fork"), false)
  t.app.pickFork()
  assert.equal(t.app.picker, null)
})
