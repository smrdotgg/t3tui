import assert from "node:assert/strict"
import { mkdtempSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { mock, test } from "node:test"
import type { Obj } from "../src/json.ts"
import { ThreadRow } from "../src/store.ts"
import { at, item, snapshot, start, threadRow } from "./demo.ts"

process.env.T3TUI_HOME = mkdtempSync(join(tmpdir(), "t3tui-waiting-"))

const rows = () => [threadRow("a", "First", { latestUserMessageAt: at(1) }), threadRow("b", "Second", { status: "running" })]
const bells = (t: ReturnType<typeof start>) => t.log.terminal.filter((sent) => sent === "\x07").length
const agent = { taskId: "x", kind: "subagent" }
const ended = (more: Obj = {}) => ({ status: "completed", latestRunCompletedAt: at(-1), pendingBackgroundTasks: [], ...more })

test("tells waiting from done, as T3 Code does", () => {
  const state = (more: Obj) => new ThreadRow(threadRow("x", "x", { latestRunCompletedAt: at(1), lastVisitedAt: at(5), ...more })).attention()
  assert.equal(state({}), "done")
  assert.equal(state({ pendingBackgroundTasks: [agent] }), "waiting")
  assert.equal(state({ pendingBackgroundTasks: [{ taskId: "x", kind: "background_task" }] }), "waiting")
  assert.equal(state({ pendingBackgroundTasks: [{ taskId: "x", kind: "command", awaited: true }] }), "waiting")
  // A dev server or a watcher that was left running.
  assert.equal(state({ pendingBackgroundTasks: [{ taskId: "x", kind: "command" }, { taskId: "y", kind: "monitor" }] }), "done")
  assert.equal(state({ pendingBackgroundTasks: [{ taskId: "x", kind: "command", awaited: true, needsUserAction: true }] }), "input")
  assert.equal(state({ status: "running", blockedOnThreadWait: true }), "waiting")
  assert.equal(state({ status: "running" }), "working")
  assert.equal(state({ status: "failed", pendingBackgroundTasks: [agent] }), "failed")
  assert.equal(state({ lastVisitedAt: null }), "idle")
  assert.equal(state({ status: "interrupted" }), "idle")
})

test("a waiting thread says so in the sidebar, stays with the working ones, and makes no sound", () => {
  mock.timers.enable({ apis: ["setTimeout"] })
  const t = start(110, 32, { threads: rows(), config: { open: ["working"] } })
  t.patch("b", ended({ pendingBackgroundTasks: [agent, { ...agent, taskId: "y" }] }))
  mock.timers.tick(10_000)
  assert.match(t.text(), /Working 1/)
  assert.match(t.text(), / {3}Waiting for 2 agents/)
  assert.equal(bells(t), 0)
  // The agents end, the thread goes on, and ends for good.
  t.patch("b", { status: "running", pendingBackgroundTasks: [] })
  t.patch("b", ended({ latestRunCompletedAt: at(-2) }))
  assert.equal(bells(t), 0)
  mock.timers.tick(1_000)
  assert.equal(bells(t), 1)
  t.patch("b", { title: "Second, renamed" })
  mock.timers.tick(10_000)
  assert.equal(bells(t), 1)
  mock.timers.reset()
})

test("a run that ends and goes straight on makes no sound", () => {
  mock.timers.enable({ apis: ["setTimeout"] })
  const t = start(110, 32, { threads: rows() })
  t.patch("b", ended())
  mock.timers.tick(500)
  // What it waits for can be listed a moment after the run ends.
  t.patch("b", { pendingBackgroundTasks: [agent] })
  mock.timers.tick(10_000)
  assert.equal(bells(t), 0)
  // Woken by its background work, it often goes on after a moment.
  t.patch("b", ended({ latestRunCompletedAt: at(-3), latestRunBackgroundWake: true }))
  mock.timers.tick(4_000)
  assert.equal(bells(t), 0)
  mock.timers.tick(1_500)
  assert.equal(bells(t), 1)
  mock.timers.reset()
})

test("sounds for what needs a person, once, and never for what they did themselves", () => {
  mock.timers.enable({ apis: ["setTimeout"] })
  const t = start(110, 32, { threads: [...rows(), threadRow("c", "Old news", { latestRunCompletedAt: at(1), lastVisitedAt: at(9) })] })
  mock.timers.tick(10_000)
  assert.equal(bells(t), 0)
  t.patch("b", { pendingRuntimeRequest: { id: "q1", kind: "command" } })
  assert.equal(bells(t), 1)
  t.patch("b", { pendingRuntimeRequest: null })
  t.patch("b", ended({ latestRunStopRequested: true }))
  mock.timers.tick(10_000)
  assert.equal(bells(t), 1)
  // The one on screen.
  t.app.openThread("a")
  t.patch("a", { status: "running" })
  t.patch("a", ended())
  mock.timers.tick(10_000)
  assert.equal(bells(t), 1)
  // One that ended while the connection was down is news too.
  t.shell({ kind: "snapshot", snapshot: { projects: [], threads: [threadRow("a", "First"), threadRow("b", "Second", { latestRunCompletedAt: at(-9), lastVisitedAt: at(1) }), threadRow("d", "Unknown", { latestRunCompletedAt: at(1), lastVisitedAt: at(9) })] } })
  mock.timers.tick(10_000)
  assert.equal(bells(t), 2)
  mock.timers.reset()
})

const child = (id: string, more: Obj = {}, lineage: Obj = {}) => threadRow(id, "Child", { status: "running", activityRunStatus: "running", lineage: { relationshipToParent: "subagent", parentThreadId: "b", ...lineage }, ...more })
const request = (id: string, more: Obj = {}) => ({ pendingRuntimeRequest: { id, kind: "command", createdAt: at(1), ...more } })

test("what an agent asks shows on the thread that started it, and each request sounds", () => {
  const t = start(110, 32, { threads: rows() })
  t.shell({ kind: "thread.updated", thread: child("k") })
  assert.doesNotMatch(t.text(), /Child/)
  t.patch("k", request("q1"))
  assert.match(t.text(), /shop · Needs approval/)
  assert.equal(bells(t), 1)
  t.patch("k", request("q2"))
  assert.equal(bells(t), 2)
  t.patch("k", { pendingRuntimeRequest: null })
  assert.doesNotMatch(t.text(), /Needs approval/)
  // One its provider runs already asks on the parent.
  t.patch("k", { creationSource: "provider", ...request("q3") })
  assert.doesNotMatch(t.text(), /Needs approval/)
  t.patch("k", { creationSource: "web" })
  assert.match(t.text(), /Needs approval/)
  // An archived one asks nothing.
  t.shell({ kind: "thread.updated", location: "archive", thread: child("k", { archivedAt: at(0) }) })
  assert.doesNotMatch(t.text(), /Needs approval/)
  assert.equal(bells(t), 3)
})

test("an agent's question is its parent's to answer, until the parent has stopped", () => {
  const t = start(110, 32, { threads: rows() })
  t.shell({ kind: "thread.updated", thread: child("k", request("q", { kind: "user_input" })) })
  assert.doesNotMatch(t.text(), /Has a question/)
  // Between its runs it is about to be woken for it.
  t.patch("b", { status: "completed", activityRunStatus: null, latestRunRequestedAt: at(5) })
  assert.doesNotMatch(t.text(), /Has a question/)
  assert.equal(bells(t), 0)
  t.patch("b", { latestRunRequestedAt: at(0) })
  assert.match(t.text(), /Has a question/)
  assert.equal(bells(t), 1)
})

test("a side chat's questions show on its thread", () => {
  const t = start(110, 32, { threads: rows() })
  t.shell({ kind: "thread.updated", thread: child("s", request("q", { kind: "user_input" }), { relationshipToParent: "fork", sideChat: true }) })
  assert.match(t.text(), /Has a question/)
  assert.equal(bells(t), 1)
})

test("reads the run that works now, and leaves out what goes on without a person", () => {
  const state = (more: Obj) => new ThreadRow(threadRow("x", "x", more)).attention()
  assert.equal(state({ status: "cancelled", activityRunStatus: "running" }), "working")
  assert.equal(state({ status: "queued", activityRunStatus: "running", blockedOnThreadWait: true }), "waiting")
  assert.equal(state({ status: "running", pendingRuntimeRequest: { id: "a", kind: "auth_refresh" } }), "working")
})

test("a sign-in sounds each time one is needed, and a monitor's thread once the monitor is over", () => {
  mock.timers.enable({ apis: ["setTimeout"] })
  const t = start(110, 32, { threads: rows() })
  const login = (taskId: string, minutes: number) => ({ pendingBackgroundTasks: [{ taskId, kind: "command", awaited: true, needsUserAction: true, needsUserActionAt: at(minutes) }] })
  t.patch("b", ended(login("x", 3)))
  assert.equal(bells(t), 1)
  t.patch("b", login("y", 2))
  assert.equal(bells(t), 2)
  t.patch("b", { status: "running", pendingBackgroundTasks: [] })
  t.patch("b", ended({ latestRunCompletedAt: at(-3), latestRunBackgroundWake: true, pendingBackgroundTasks: [{ taskId: "m", kind: "monitor" }] }))
  mock.timers.tick(10_000)
  assert.equal(bells(t), 2)
  t.patch("b", { pendingBackgroundTasks: [] })
  mock.timers.tick(10_000)
  assert.equal(bells(t), 3)
  mock.timers.reset()
})

test("the spinner of the Working section moves whatever its threads are doing, and an idle screen stays still", () => {
  const open = (doing: Obj) => {
    const t = start(110, 32, { threads: [threadRow("a", "First", { latestUserMessageAt: at(1) }), threadRow("b", "Second", doing)] })
    // The thread on screen has nothing going on itself.
    t.stream(snapshot("a", [item("assistant_message", { text: "Done." })]))
    assert.equal(t.app.thread?.id, "a")
    assert.match(t.text(), /Done\./)
    return t
  }
  assert.equal(open({ status: "completed" }).app.animated(), false)
  for (const doing of [{ status: "running" }, { status: "completed", pendingBackgroundTasks: [agent] }]) {
    const t = open(doing)
    assert.match(t.text(), /Working 1/)
    assert.equal(t.app.animated(), true)
  }
})
