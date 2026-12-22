import assert from "node:assert/strict"
import { mkdtempSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { test } from "node:test"
import type { Obj } from "../src/json.ts"
import { at, item, snapshot, start, threadRow } from "./demo.ts"

process.env.T3TUI_HOME = mkdtempSync(join(tmpdir(), "t3tui-background-"))

type Started = ReturnType<typeof start>

/** The rows under Background, with their marks. */
function rows(t: Started): string[] {
  const all = t.app.aside.rows()
  const from = all.findIndex((row) => row.kind === "heading" && row.label === "Background")
  const rest = from < 0 ? [] : all.slice(from + 1)
  const to = rest.findIndex((row) => row.kind !== "row")
  return rest.slice(0, to < 0 ? rest.length : to).map((row) => [row.spins ? "~" : row.mark, row.label, row.detail, row.end].filter((part) => part !== "").join(" | "))
}

function press(t: Started, label: string, other = false): void {
  const row = t.app.aside.rows().find((entry) => entry.label.startsWith(label))
  assert.ok(other ? row?.other : row?.run, `nothing happens on "${label}"`)
  if (row && other) {
    row.other?.run()
  } else if (row) {
    t.app.pressAside(row)
  }
  t.screen.frame.redraw()
  t.screen.settle()
}

const command = (id: string, input: string, more: Obj = {}) => item("command_execution", { id, input, runId: "r1", status: "completed", startedAt: at(4), completedAt: at(4), ...more })
const said = (text: string) => item("assistant_message", { text })
const going = [{ id: "r1", status: "completed", startedAt: at(9), completedAt: at(5) }, { id: "r2", status: "running", startedAt: at(1) }]
const deploy = { taskId: "b1", kind: "command", description: "Deploy to staging", command: "npm run deploy", itemId: "i1", sourceThreadId: "t1", awaited: true }
const dev = { taskId: "b2", kind: "command", command: "npm run dev", nativeItemId: "tool-2" }

function open(items: Obj[], more: Obj = {}, columns = 160): Started {
  const t = start(columns, 44)
  t.stream(snapshot("t1", items, more))
  return t
}

test("lists what the agent waits for, what needs a person, and what was left running", () => {
  const t = open([command("i1", "npm run deploy"), command("i2", "npm run dev", { nativeItemRef: { driver: "x", nativeId: "tool-2" }, startedAt: at(12) }), said("Deploying.")])
  assert.deepEqual(rows(t), [])
  assert.doesNotMatch(t.text(), /Background/)
  const login = { taskId: "b3", kind: "command", description: "Sign in to the registry", awaited: true, needsUserAction: true }
  t.patch("t1", { pendingBackgroundTasks: [dev, deploy, login, { taskId: "m", kind: "monitor" }, { taskId: "a", kind: "subagent", description: "An agent" }] })
  assert.deepEqual(rows(t), ["! | Sign in to the registry | needs you", "~ | Deploy to staging | npm run deploy | awaited 4m", "● | npm run dev | 12m", "● | Monitor"])
  assert.match(t.text(), /Background +4 running/)
  // They end one by one.
  t.patch("t1", { pendingBackgroundTasks: [dev] })
  assert.deepEqual(rows(t), ["● | npm run dev | 12m"])
  t.patch("t1", { pendingBackgroundTasks: [] })
  assert.deepEqual(rows(t), [])
})

test("keeps them during a turn, when the server's list of threads has none", () => {
  const foreground = command("i5", "npm test", { runId: "r2", status: "running", nativeItemRef: { driver: "x", nativeId: "n5" }, completedAt: null })
  const left = command("i6", "tail -f log", { status: "running", nativeItemRef: { driver: "x", nativeId: "n6" }, startedAt: at(7), completedAt: null })
  const undone = command("i7", "sleep 9", { runId: "r0", status: "running", completedAt: null })
  const runs = [{ id: "r0", status: "rolled_back" }, ...going]
  const provider = (tasks: Obj[]) => ({ id: "pt", pendingBackgroundTasks: tasks })
  const t = open([command("i1", "npm run deploy"), left, undone, said("On it."), foreground], { runs, providerThreads: [provider([deploy, { taskId: "n5", kind: "command", description: "The step of the moment" }]), { id: "old", pendingBackgroundTasks: [dev] }], thread: threadRow("t1", "Deploy", { activeProviderThreadId: "pt" }) })
  assert.deepEqual(rows(t), ["~ | Deploy to staging | npm run deploy | awaited 4m", "● | tail -f log | 7m"])
  // The step of the moment is in the thread itself, and not here.
  assert.match(t.text(), /npm test/)
  t.event("provider-thread.updated", provider([deploy, { ...dev, description: "Dev server" }]))
  assert.deepEqual(rows(t).map((row) => row.split(" | ")[1]), ["Deploy to staging", "Dev server", "tail -f log"])
  t.event("provider-thread.updated", provider([]))
  assert.deepEqual(rows(t), ["● | tail -f log | 7m"])
})

test("a row goes to its command in the thread, also out of a folded batch, and x copies it", () => {
  const talk = Array.from({ length: 40 }, (_none, index) => said(`Line ${index}`))
  const t = open([command("i0", "ls"), command("i1", "npm run deploy", { output: "uploading 3 files" }), command("i3", "pwd"), ...talk])
  t.patch("t1", { pendingBackgroundTasks: [deploy, { taskId: "gone", kind: "command", description: "Started long ago" }, { taskId: "far", kind: "command", description: "Of an agent", sourceThreadId: "t2" }] })
  assert.doesNotMatch(t.text(), /uploading 3 files/)
  press(t, "Deploy to staging", true)
  assert.deepEqual(t.log.copied, ["npm run deploy"])
  press(t, "Deploy to staging")
  assert.match(t.text(), /uploading 3 files/)
  press(t, "Started long ago")
  assert.match(t.text(), /The thread has no row for it/)
  press(t, "Of an agent")
  assert.equal(t.app.thread?.id, "t2")
})

test("a watched pull request opens its page", () => {
  const link = { host: "github.com", repository: "Dev/Shop", number: 12, url: "https://github.com/dev/shop/pull/12", source: "agent", watch: { checksPending: true }, snapshot: { title: "Read the port", state: "open" } }
  const thread = threadRow("t1", "Watch", { pullRequests: [link] })
  const t = open([said("Watching.")], { thread, runs: going })
  assert.deepEqual(rows(t), ["~ | Watching pull request #12 | awaited"])
  press(t, "Watching pull request")
  assert.deepEqual(t.log.opened, [link.url])
  const idle = open([said("Watching.")], { thread })
  idle.patch("t1", { pendingBackgroundTasks: [{ taskId: "pull-request-watch:github.com/dev/shop#12", kind: "monitor", description: "Watching pull request #12" }] })
  press(idle, "Watching pull request")
  assert.deepEqual(idle.log.opened, [link.url])
})

test("a window without the panel says it above the thread", () => {
  const t = open([command("i1", "npm run deploy"), said("Deploying.")], {}, 110)
  assert.doesNotMatch(t.text(), /in background/)
  t.patch("t1", { pendingBackgroundTasks: [deploy, dev] })
  const place = t.screen.find("2 in background")
  assert.ok(place)
  t.screen.click(place.x, place.y)
  assert.match(t.text(), /Deploy to staging/)
})

test("many are cut short until asked for", () => {
  const t = open([said("Busy.")])
  t.patch("t1", { pendingBackgroundTasks: Array.from({ length: 7 }, (_none, index) => ({ taskId: `b${index}`, kind: "command", description: `Job ${index}` })) })
  assert.equal(rows(t).at(-1), "3 more")
  press(t, "3 more")
  assert.equal(rows(t).length, 7)
})
