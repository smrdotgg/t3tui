import assert from "node:assert/strict"
import { mkdtempSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { test } from "node:test"
import { TIP_MS } from "../src/app.ts"
import { loadConfig } from "../src/config.ts"
import { type Obj, str } from "../src/json.ts"
import { snoozes, wakesIn } from "../src/snooze.ts"
import { at, mouse, start, threadRow, tick } from "./demo.ts"

process.env.T3TUI_HOME = mkdtempSync(join(tmpdir(), "t3tui-sidebar-"))

type T = ReturnType<typeof start>
const TITLE = "A title of many letters, here"
const threads = (more: Obj = {}) => [threadRow("a", "First", { latestUserMessageAt: at(1) }), threadRow("b", TITLE, { latestUserMessageAt: at(60), ...more }), threadRow("c", "Third", { latestUserMessageAt: at(200) })]

function find(t: T, value: string): [number, number] {
  const lines = t.screen.screen()
  const y = lines.findIndex((line) => line.includes(value))
  assert.ok(y >= 0, `no ${value} in\n${lines.join("\n")}`)
  return [(lines[y] ?? "").indexOf(value), y]
}
const move = (t: T, x: number, y: number) => {
  mouse(t, 35, x, y)
  t.screen.settle()
}
const click = (t: T, x: number, y: number, button = 0) => {
  mouse(t, button, x, y)
  mouse(t, button, x, y, true)
  t.screen.settle()
}
const press = (t: T, value: string, button = 0) => {
  const [x, y] = find(t, value)
  click(t, x + 1, y, button)
}
const side = (t: T, y: number, columns = 33) => (t.screen.screen()[y] ?? "").slice(0, columns)
const divider = (t: T) => (t.screen.screen()[20] ?? "").indexOf("│")

test("a title has its whole row, and its age is on the next one", () => {
  const t = start(110, 32, { threads: threads() })
  const [x, y] = find(t, TITLE)
  assert.equal(x, 3)
  assert.match(side(t, y + 1), /^ {3}shop · main +1h $/)
})

test("the mouse on a thread brings its buttons, and changes nothing else", async () => {
  const t = start(110, 32, { threads: threads() })
  const [x, y] = find(t, TITLE)
  move(t, x, y)
  assert.match(side(t, y), /^ {3}A title of many .*… {1,2}zz {2}✓ $/)
  const below = side(t, y + 1)
  assert.match(below, / 1h $/)
  assert.doesNotMatch(side(t, y - 3), /✓/)
  const [snooze] = find(t, "zz")
  const [settle] = find(t, "✓")
  move(t, snooze, y)
  assert.equal(side(t, y + 1), below)
  move(t, settle, y)
  assert.equal(side(t, y + 1), below)
  // From the row below it, too.
  move(t, x, y + 1)
  assert.match(side(t, y), /✓/)
  click(t, settle, y)
  await tick()
  assert.deepEqual(t.session.sent("thread.settle").map((sent) => str(sent, "threadId")), ["b"])
  assert.equal(t.app.thread?.id, "a")
  move(t, 80, 10)
  assert.match(side(t, y), new RegExp(TITLE))
})

test("a thread is snoozed from its button, and woken from its row", async () => {
  const t = start(110, 32, { threads: threads() })
  const [x, y] = find(t, TITLE)
  move(t, x, y)
  press(t, "zz")
  assert.match(t.text(), /In 1 hour +(\w{3} )?\d\d:\d\d/)
  assert.match(t.text(), /Until I wake it/)
  press(t, "In 1 hour")
  await tick()
  const sent = t.session.sent("thread.snooze")[0]
  assert.equal(str(sent, "threadId"), "b")
  const until = Date.parse(str(sent, "snoozedUntil"))
  assert.ok(Math.abs(until - Date.now() - 3_600_000) < 5_000)
  t.patch("b", { snoozedUntil: new Date(until).toISOString() })
  t.app.openSections.add("snoozed")
  t.screen.frame.redraw()
  t.screen.settle()
  const [, row] = find(t, "A title of")
  assert.match(side(t, row), /(1h|60m) $/)
  move(t, 5, row)
  press(t, "Wake")
  await tick()
  assert.equal(str(t.session.sent("thread.unsnooze")[0], "threadId"), "b")
})

test("one that needs an answer cannot be snoozed", () => {
  const t = start(110, 32, { threads: threads({ pendingRuntimeRequest: { kind: "command" } }) })
  const [x, y] = find(t, "A title of")
  move(t, x, y)
  assert.match(side(t, y), /✓/)
  assert.doesNotMatch(side(t, y), /zz/)
  click(t, x, y, 2)
  assert.match(t.text(), /Settle/)
  assert.doesNotMatch(t.text(), /Snooze/)
})

test("the right button offers what can be done with a thread, also from its buttons", async () => {
  const t = start(110, 32, { threads: threads({ latestRunCompletedAt: at(70), lastVisitedAt: at(65) }) })
  const [x, y] = find(t, TITLE)
  click(t, x, y, 2)
  for (const label of ["Open", "Settle", "Snooze…", "Pin", "Mark unread", "Rename…", "New thread in shop", "Archive"]) {
    assert.ok(t.text().includes(label), label)
  }
  assert.equal(t.app.thread?.id, "a")
  press(t, "Rename…")
  t.screen.type("Better")
  t.screen.press("enter")
  await tick()
  assert.deepEqual(t.session.sent("thread.metadata.update").map((sent) => [str(sent, "threadId"), str(sent, "title")]), [["b", "Better"]])
  click(t, x, y, 2)
  press(t, "Snooze…")
  assert.match(t.text(), /In 3 hours/)
  t.screen.press("escape")
  move(t, x, y)
  press(t, "✓", 2)
  press(t, "Pin")
  await tick()
  assert.equal(str(t.session.sent("thread.pin")[0], "threadId"), "b")
  // The one that is open has nothing to open or to mark.
  press(t, "First", 2)
  assert.doesNotMatch(t.text(), /Mark unread/)
})

test("z snoozes from the keys", async () => {
  const t = start(110, 32, { threads: threads() })
  t.screen.press("tab")
  t.screen.press("down")
  t.screen.press("z")
  assert.match(t.text(), /In 1 hour/)
  t.screen.press("enter")
  await tick()
  assert.equal(str(t.session.sent("thread.snooze")[0], "threadId"), "b")
})

test("the divider moves with the mouse, and stays there the next time", () => {
  const t = start(140, 32, { threads: threads() })
  assert.equal(divider(t), 33)
  mouse(t, 0, 33, 20)
  mouse(t, 32, 45, 20)
  mouse(t, 32, 50, 21)
  t.screen.settle()
  assert.equal(divider(t), 50)
  mouse(t, 0, 50, 21, true)
  assert.equal(loadConfig().sidebarColumns, 51)
  const [, y] = find(t, TITLE)
  assert.match(side(t, y + 1, 50), / 1h $/)
  // Not so far that the thread has no room, nor so near that a title has none.
  mouse(t, 0, 50, 20)
  mouse(t, 32, 130, 20)
  t.screen.settle()
  assert.equal(divider(t), 79)
  mouse(t, 32, 15, 20)
  t.screen.settle()
  assert.equal(divider(t), 23)
  mouse(t, 0, 15, 20, true)
  // In a smaller window it gives way, and it is as it was in a larger one.
  const small = start(100, 32, { threads: threads(), config: { sidebarColumns: 70 } })
  assert.equal(divider(small), 39)
})

test("dragged to the edge the sidebar hides, and comes back as wide as it was", () => {
  const t = start(140, 32, { threads: threads(), config: { sidebarColumns: 40 } })
  mouse(t, 0, 39, 20)
  mouse(t, 32, 4, 20)
  t.screen.settle()
  assert.ok(!t.text().includes("Threads"))
  mouse(t, 0, 4, 20, true)
  t.screen.settle()
  assert.equal(loadConfig().sidebar, false)
  press(t, "»")
  assert.equal(divider(t), 39)
  press(t, "«")
  assert.ok(!t.text().includes("Threads"))
  t.screen.press("ctrl+b")
  assert.equal(divider(t), 39)
})

test("two clicks on the divider put it back", () => {
  const t = start(140, 32, { threads: threads(), config: { sidebarColumns: 60 } })
  click(t, 59, 20)
  click(t, 59, 20)
  assert.equal(divider(t), 33)
})

test("times to snooze to are T3 Code's own, or those set in it", () => {
  const wednesday = new Date(2026, 11, 23, 14, 30)
  assert.deepEqual(snoozes({}, wednesday).map((to) => `${to.label} ${to.detail}`), ["In 1 hour 15:30", "In 3 hours 17:30", "Today 18:00", "Tomorrow 09:00", "Monday 09:00", "Until I wake it "])
  const evening = new Date(2026, 11, 23, 23, 0)
  assert.deepEqual(snoozes({}, evening).map((to) => `${to.label} ${to.detail}`).slice(0, 3), ["In 1 hour Thu 00:00", "In 3 hours Thu 02:00", "Tomorrow 09:00"])
  const own = snoozes({ snoozePresets: [{ kind: "after", minutes: 2880 }, { kind: "at", day: "wednesday", time: "08:15" }, { kind: "later" }, { kind: "after", minutes: 45 }] }, wednesday)
  assert.deepEqual(own.map((to) => to.label), ["In 45 minutes", "In 2 days", "Wednesday", "Until I wake it"])
  assert.equal(own[2]?.until, new Date(2026, 11, 30, 8, 15).getTime())
  assert.deepEqual([90_000, 3_600_000, 90_000_000, Date.UTC(9999, 11, 31, 23, 59, 59)].map((ms) => wakesIn(ms, 0)), ["2m", "1h", "2d", "∞"])
})

test("models of the same name say whose they are", () => {
  const t = start(110, 32)
  const model = (slug: string, name: string, subProvider?: string) => ({ slug, name, capabilities: {}, ...(subProvider === undefined ? {} : { subProvider }) })
  const provider = (instanceId: string, displayName: string, models: Obj[]) => ({ instanceId, displayName, enabled: true, installed: true, models })
  t.session["config"]({
    type: "providerStatuses",
    payload: { providers: [provider("opencode", "OpenCode", [model("opencode/deep", "Deep 4", "OpenCode Zen"), model("opencode-go/deep", "Deep 4", "OpenCode Go"), model("x/other", "Other", "Xco")]), provider("claude", "Claude", [model("opus", "Opus")])] },
  })
  t.patch("t1", { modelSelection: { instanceId: "opencode", model: "opencode-go/deep" } })
  assert.match(t.text(), /Deep 4 \(OpenCode Go\) ·/)
  t.screen.press("ctrl+l")
  assert.match(t.text(), /Deep 4 {2}OpenCode Zen/)
  assert.match(t.text(), /Deep 4 {2}OpenCode Go/)
  assert.match(t.text(), /Other {2}OpenCode · Xco/)
  assert.match(t.text(), /Opus {2}Claude/)
  t.screen.type("deep go")
  t.screen.press("enter")
  assert.equal(t.session.sent("thread.model-selection.set").length, 0)
  t.patch("t1", { modelSelection: { instanceId: "opencode", model: "x/other" } })
  assert.match(t.text(), /Other ·/)
})

test("the panel at the right has a button too, which leaves the keys with the message", () => {
  const t = start(160, 32, { threads: threads() })
  assert.ok(t.text().includes("New side chat"))
  press(t, "»")
  assert.ok(!t.text().includes("New side chat"))
  assert.equal(loadConfig().aside, false)
  // The other « is the sidebar's.
  const [top = ""] = t.screen.screen()
  assert.ok(top.lastIndexOf("«") > 150)
  click(t, top.lastIndexOf("«"), 0)
  assert.ok(t.text().includes("New side chat"))
  t.screen.type("hello")
  t.screen.settle()
  assert.equal(t.app.text(), "hello")
  // Where it does not fit beside the thread it opens over it, and has the keys.
  const small = start(100, 32, { threads: threads() })
  const [line = ""] = small.screen.screen()
  click(small, line.lastIndexOf("«"), 0)
  assert.ok(small.app.aside.focus && small.text().includes("New side chat"))
  click(small, 45, 20)
  assert.ok(!small.app.aside.focus && !small.text().includes("New side chat"))
})

test("a button says what it does and its shortcut once the mouse rests on it", (context) => {
  context.mock.timers.enable({ apis: ["setTimeout"] })
  const t = start(110, 32, { threads: threads() })
  const [x, y] = find(t, "«")
  const rest = (ms: number) => {
    context.mock.timers.tick(ms)
    t.screen.settle()
  }
  move(t, x, y)
  rest(TIP_MS - 1)
  assert.doesNotMatch(t.text(), /Hide the sidebar/)
  rest(1)
  assert.match(t.text(), /│ Hide the sidebar {3}ctrl\+b │/)
  // It stays while the mouse is on the button, and goes with it.
  move(t, x + 1, y)
  assert.match(t.text(), /Hide the sidebar/)
  move(t, x - 20, y + 9)
  assert.doesNotMatch(t.text(), /Hide the sidebar/)
  // A key sends it away, until the mouse comes back.
  move(t, x, y)
  rest(TIP_MS)
  t.screen.type("a")
  t.screen.settle()
  assert.doesNotMatch(t.text(), /Hide the sidebar/)
  move(t, x + 1, y)
  rest(TIP_MS)
  assert.doesNotMatch(t.text(), /Hide the sidebar/)
  // A press before its time is up leaves none behind.
  move(t, x - 20, y + 9)
  move(t, x, y)
  click(t, x, y)
  rest(TIP_MS)
  assert.doesNotMatch(t.text(), /the sidebar/)
  assert.equal(t.app.sidebarShown, false)
})

test("buttons keep quiet when their descriptions are turned off", (context) => {
  context.mock.timers.enable({ apis: ["setTimeout"] })
  const t = start(110, 32, { threads: threads(), config: { tips: false } })
  const [x, y] = find(t, "«")
  move(t, x, y)
  context.mock.timers.tick(TIP_MS)
  t.screen.settle()
  assert.doesNotMatch(t.text(), /Hide the sidebar/)
})
