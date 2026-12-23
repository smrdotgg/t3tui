import assert from "node:assert/strict"
import { mkdtempSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { test } from "node:test"
import { type Obj, str } from "../src/json.ts"
import { placeAt, placeBetween, rearranged, spread } from "../src/order.ts"
import { at, mouse, start, threadRow, tick } from "./demo.ts"

process.env.T3TUI_HOME = mkdtempSync(join(tmpdir(), "t3tui-arrange-"))

type T = ReturnType<typeof start>
const NAMES = ["Apple", "Birch", "Cedar", "Daisy"]
const idle = () => NAMES.map((name, index) => threadRow(name, name, { latestUserMessageAt: at(10 + index * 10), latestRunCompletedAt: at(5 + index * 10) }))
const working = () => ["Elm", "Fir", "Gorse"].map((name, index) => threadRow(name, name, { status: "running", latestUserMessageAt: at(1 + index) }))
const rowOf = (t: T, name: string) => {
  const y = t.screen.screen().findIndex((line) => line.slice(3, 33).startsWith(name))
  assert.ok(y >= 0, `no ${name} in\n${t.text()}`)
  return y
}
const order = (t: T, names: string[]) => [...names].sort((left, right) => rowOf(t, left) - rowOf(t, right)).join(" ")
const sides = (t: T) => t.screen.screen().map((line) => line.slice(0, 33)).join("\n")
const drag = (t: T, from: string, to: number) => {
  const y = rowOf(t, from)
  mouse(t, 0, 5, y)
  for (let row = y; row !== to; row += Math.sign(to - row)) {
    mouse(t, 32, 5, row + Math.sign(to - row))
    t.screen.settle()
  }
}
const drop = (t: T, y: number) => {
  mouse(t, 0, 5, y, true)
  t.screen.settle()
}
const twoClicks = (t: T, name: string) => {
  const y = rowOf(t, name)
  for (let count = 0; count < 2; count++) {
    mouse(t, 0, 5, y)
    mouse(t, 0, 5, y, true)
    t.screen.settle()
  }
}
const titles = (t: T) => t.session.sent("thread.metadata.update").map((sent) => `${str(sent, "threadId")}: ${str(sent, "title")}`)

test("places sort by time, and leave room between any two", () => {
  // As T3 Code's own function gives it.
  assert.match(placeAt(1_790_000_000_000), /^0[a-z]{10}n$/)
  assert.ok(placeAt(2000) < placeAt(1000))
  let above = placeAt(2000)
  const below = placeAt(1999)
  for (let count = 0; count < 200; count++) {
    const between = placeBetween(above, below)
    assert.ok(between > above && between < below, `${above} ${between} ${below}`)
    above = between
  }
  let first = "n"
  for (let count = 0; count < 200; count++) {
    const next = placeBetween("", first)
    assert.ok(next !== "" && next < first)
    first = next
  }
  assert.ok(placeBetween(placeAt(5), "") > placeAt(5))
  assert.ok(placeBetween("zz", "") > "zz")
  assert.equal(placeBetween("b", "b"), "")
  assert.equal(placeBetween("c", "b"), "")
  assert.equal(placeBetween("", "ba"), "")
  for (const count of [1, 3, 400]) {
    const places = spread(count)
    assert.deepEqual([...places].sort(), places)
    assert.equal(new Set(places).size, count)
  }
})

test("a move saves one place, or everybody's where there is no room", () => {
  assert.deepEqual(rearranged([{ id: "a", place: "b" }, { id: "x", place: "z" }, { id: "c", place: "h" }], "x", ""), [{ id: "x", place: "e" }])
  const all = rearranged([{ id: "a", place: "" }, { id: "x", place: "z" }, { id: "c", place: "" }], "x", "")
  assert.deepEqual(all.map((item) => item.id), ["a", "x", "c"])
  assert.deepEqual(all.map((item) => item.place).sort(), all.map((item) => item.place))
  assert.deepEqual(rearranged([], "x", ""), [])
})

test("a thread is dragged to another place among the idle ones, and stays there until something new", async () => {
  const t = start(110, 32, { threads: idle() })
  assert.equal(order(t, NAMES), "Apple Birch Cedar Daisy")
  const open = t.app.thread?.id
  const to = rowOf(t, "Birch")
  drag(t, "Daisy", to)
  // It is shown where it would go before it is let go.
  assert.equal(order(t, NAMES), "Apple Daisy Birch Cedar")
  assert.equal(t.session.sent("thread.active.reorder").length, 0)
  drop(t, to)
  await tick()
  assert.equal(order(t, NAMES), "Apple Daisy Birch Cedar")
  const sent = t.session.sent("thread.active.reorder")
  assert.deepEqual(sent.map((item) => str(item, "threadId")), ["Daisy"])
  // A drag opens nothing.
  assert.equal(t.app.thread?.id, open)
  t.patch("Daisy", { activeOrderKey: str(sent[0], "orderKey"), activeOrderAt: new Date().toISOString() })
  assert.equal(order(t, NAMES), "Apple Daisy Birch Cedar")
  // To both ends.
  drag(t, "Apple", 31)
  drop(t, 31)
  assert.equal(order(t, NAMES), "Daisy Birch Cedar Apple")
  drag(t, "Cedar", 0)
  drop(t, 0)
  assert.equal(order(t, NAMES), "Cedar Daisy Birch Apple")
  assert.equal(t.session.sent("thread.active.reorder").length, 3)
  // What finishes later comes to the top, as it always did.
  t.patch("Birch", { latestRunCompletedAt: at(-2) })
  assert.equal(order(t, NAMES), "Birch Cedar Daisy Apple")
})

test("working threads are arranged too, and only among themselves", async () => {
  const t = start(110, 40, { threads: [...idle(), ...working()], config: { open: ["working"] } })
  const names = ["Elm", "Fir", "Gorse"]
  assert.equal(order(t, names), "Elm Fir Gorse")
  // Far above its own section it is only the first there.
  drag(t, "Gorse", 3)
  drop(t, 3)
  await tick()
  assert.equal(order(t, names), "Gorse Elm Fir")
  assert.equal(order(t, NAMES), "Apple Birch Cedar Daisy")
  assert.deepEqual(t.session.sent("thread.active.reorder").map((item) => str(item, "threadId")), ["Gorse"])
  // Its agent goes on, and it stays.
  t.patch("Gorse", { latestRunRequestedAt: at(-1), updatedAt: at(-1) })
  assert.equal(order(t, names), "Gorse Elm Fir")
})

test("pinned threads all get a place with the first move", async () => {
  const pins = NAMES.slice(0, 3).map((name, index) => threadRow(name, name, { pinnedAt: at(5), createdAt: at(100 + index) }))
  const t = start(110, 32, { threads: [...pins, threadRow("Daisy", "Daisy")] })
  const names = NAMES.slice(0, 3)
  assert.equal(order(t, names), "Apple Birch Cedar")
  drag(t, "Cedar", rowOf(t, "Apple"))
  drop(t, rowOf(t, "Apple"))
  await tick()
  assert.equal(order(t, names), "Cedar Apple Birch")
  assert.equal(t.session.sent("thread.pin.reorder").length, 3)
  assert.equal(t.session.sent("thread.active.reorder").length, 0)
  drag(t, "Birch", rowOf(t, "Apple"))
  drop(t, rowOf(t, "Apple"))
  assert.equal(order(t, names), "Cedar Birch Apple")
  assert.equal(t.session.sent("thread.pin.reorder").length, 4)
  // A new one goes on top.
  t.app.togglePinned("Daisy")
  const place = str(t.session.sent("thread.pin")[0], "orderKey")
  assert.ok(place !== "" && place < str(t.session.shell.threads.get("Cedar")?.raw, "pinOrderKey"))
})

test("escape lets go of a dragged thread, and a refusal puts it back", async () => {
  const t = start(110, 32, { threads: idle() })
  const to = rowOf(t, "Apple")
  drag(t, "Cedar", to)
  assert.equal(order(t, NAMES), "Cedar Apple Birch Daisy")
  t.screen.press("escape")
  await tick(60)
  t.screen.settle()
  assert.equal(order(t, NAMES), "Apple Birch Cedar Daisy")
  mouse(t, 32, 5, to + 1)
  drop(t, to)
  assert.equal(order(t, NAMES), "Apple Birch Cedar Daisy")
  assert.equal(t.session.sent("thread.active.reorder").length, 0)
  t.session.refuse = "Too old for that"
  drag(t, "Cedar", to)
  drop(t, to)
  await tick()
  t.screen.frame.redraw()
  t.screen.settle()
  assert.equal(order(t, NAMES), "Apple Birch Cedar Daisy")
  assert.match(t.text(), /Too old for that/)
})

test("shift and the arrows move the thread the keys are on", async () => {
  const t = start(110, 32, { threads: idle() })
  t.app.focusSidebar(true)
  t.app.sidebarAt = "Birch"
  t.screen.press("shift+down")
  assert.equal(order(t, NAMES), "Apple Cedar Birch Daisy")
  t.screen.press("shift+down")
  t.screen.press("shift+down")
  assert.equal(order(t, NAMES), "Apple Cedar Daisy Birch")
  t.screen.press("shift+up")
  assert.equal(order(t, NAMES), "Apple Cedar Birch Daisy")
  assert.equal(t.app.sidebarAt, "Birch")
  assert.equal(t.session.sent("thread.active.reorder").length, 3)
})

test("two clicks on a thread change its name where it is", async () => {
  const t = start(110, 32, { threads: idle() })
  twoClicks(t, "Birch")
  assert.equal(t.app.thread?.id, "Birch")
  assert.equal(t.app.renaming?.id, "Birch")
  assert.equal(t.app.picker, null)
  // The old name is chosen: what is typed takes its place.
  t.screen.type("Willow")
  assert.match(sides(t), /Willow/)
  assert.equal(t.app.editor.value, "")
  t.screen.press("enter")
  await tick()
  assert.deepEqual(titles(t), ["Birch: Willow"])
  assert.match(sides(t), /Willow/)
  assert.equal(t.app.renaming, null)
  // Its keys are the message's again.
  t.screen.type("hi")
  assert.equal(t.app.editor.value, "hi")
})

test("a name can be changed in part, and left as it was", async () => {
  const t = start(110, 32, { threads: idle() })
  twoClicks(t, "Birch")
  t.screen.press("end")
  t.screen.type(" tree")
  // A press anywhere else keeps it.
  mouse(t, 0, 70, 10)
  mouse(t, 0, 70, 10, true)
  t.screen.settle()
  await tick()
  assert.deepEqual(titles(t), ["Birch: Birch tree"])
  twoClicks(t, "Cedar")
  t.screen.type("Nothing")
  t.screen.press("escape")
  await tick(60)
  assert.equal(t.app.renaming, null)
  twoClicks(t, "Daisy")
  t.screen.press("enter")
  await tick()
  assert.equal(titles(t).length, 1)
  assert.match(sides(t), /Cedar/)
})

test("ctrl+c clears the name, and then leaves it, in the sidebar and without one", async () => {
  const t = start(110, 32, { threads: idle() })
  twoClicks(t, "Birch")
  t.screen.press("ctrl+c")
  assert.equal(t.app.renaming?.editor.value, "")
  t.screen.press("ctrl+c")
  assert.equal(t.app.renaming, null)
  assert.match(sides(t), /Birch/)
  t.screen.press("ctrl+b")
  t.app.rename()
  t.screen.frame.redraw()
  t.screen.settle()
  // It begins with the old name, to change or to type over.
  assert.match(t.text(), /│ {2}Birch/)
  t.screen.press("ctrl+c")
  assert.equal(t.app.picker?.editor?.value, "")
  t.screen.type("Hazel")
  t.screen.press("enter")
  await tick()
  assert.deepEqual(titles(t), ["Birch: Hazel"])
  t.app.rename()
  t.screen.press("ctrl+c")
  t.screen.press("ctrl+c")
  assert.equal(t.app.picker, null)
  // The same in a list that is searched.
  t.screen.press("ctrl+k")
  t.screen.type("zzz")
  t.screen.press("ctrl+c")
  assert.equal(t.app.picker === null ? null : (t.app.picker as { query: string }).query, "")
  t.screen.press("ctrl+c")
  assert.equal(t.app.picker, null)
  assert.equal(t.log.quit, 0)
})

test("a name that is refused goes back", async () => {
  const t = start(110, 32, { threads: idle() })
  t.session.refuse = "No"
  twoClicks(t, "Birch")
  t.screen.type("Willow")
  t.screen.press("enter")
  await tick()
  t.screen.frame.redraw()
  t.screen.settle()
  assert.match(sides(t), /Birch/)
  assert.doesNotMatch(sides(t), /Willow/)
})

test("a message that begins with ! is a command for the shell", async () => {
  const t = start(110, 32, { threads: idle() })
  const typed = () => t.session.calls.filter((call) => call.tag === "terminal.write").map((call) => (call.payload as Obj)["data"])
  t.app.openThread("Apple")
  t.screen.type("!git status @src")
  assert.match(t.text(), /Shell command[^]*› !git status @src/)
  assert.equal(t.app.completions.length, 0)
  t.screen.press("enter")
  assert.equal(t.app.terminal?.threadId, "Apple")
  assert.equal(t.app.editor.value, "")
  t.watched("terminal", { type: "snapshot", snapshot: { status: "running", history: "$ ", cols: 80, rows: 24 } })
  await tick()
  assert.deepEqual(typed(), ["git status @src\r"])
  assert.equal(t.session.sent("message.dispatch").length, 0)
  t.screen.press("ctrl+t")
  // These are messages.
  for (const text of ["![a](b.png)", " !important"]) {
    t.app.setText(text)
    assert.equal(t.app.shelling(), false)
  }
  t.app.setText("!")
  t.screen.press("enter")
  assert.equal(t.app.terminal, null)
  t.app.newThread("")
  t.screen.type("!ls")
  t.screen.press("enter")
  assert.equal(t.app.editor.value, "!ls")
  assert.match(t.text(), /Start the thread first/)
})
