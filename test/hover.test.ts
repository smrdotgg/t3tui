import assert from "node:assert/strict"
import { mkdtempSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { test } from "node:test"
import { item, limited, mouse, snapshot, start, threadRow, tick, usageOf } from "./demo.ts"

process.env.T3TUI_HOME = mkdtempSync(join(tmpdir(), "t3tui-hover-"))

const MOVE = 35
type T = ReturnType<typeof start>
const dark = (t: T) => t.screen.input("\x1b]11;rgb:16/17/1b\x1b\\")
const move = (t: T, x: number, y: number) => {
  mouse(t, MOVE, x, y)
  t.screen.settle()
}
/** Where some text is on screen. */
function find(t: T, value: string): [number, number] {
  const lines = t.screen.screen()
  const y = lines.findIndex((line) => line.includes(value))
  assert.ok(y >= 0, `no ${value}`)
  return [(lines[y] ?? "").indexOf(value), y]
}
const look = (t: T, x: number, y: number) => JSON.stringify(t.screen.cell(x, y))

test("everything that can be pressed lights up under the mouse, and goes back after", () => {
  for (const colors of ["truecolor", "16"] as const) {
    const t = start(150, 44, { colors, threads: [threadRow("t1", "Read the port"), threadRow("t2", "Dark mode")] })
    dark(t)
    t.stream(snapshot("t1", [item("user_message", { text: "Use PORT", createdBy: "user" }), item("command_execution", { input: "npm test", output: "ok", exitCode: 0 })]))
    const seen = new Set<string>()
    for (const place of [...t.app.hits]) {
      if (!place.shows) {
        continue
      }
      // Any cell with something in it: an empty one cannot be underlined.
      const row = t.screen.screen()[place.y] ?? ""
      let x = place.x
      while (x < place.x + place.columns && (row[x] ?? " ") === " ") {
        x++
      }
      const top = t.app.hitAt(x, place.y)
      if (x === place.x + place.columns || top === null || top.x !== place.x || top.columns !== place.columns) {
        continue
      }
      const before = look(t, x, place.y)
      move(t, x, place.y)
      assert.notEqual(look(t, x, place.y), before, `${colors}: ${row.slice(place.x, place.x + place.columns)}`)
      move(t, 149, 43)
      t.screen.settle()
      seen.add(row.slice(place.x, place.x + place.columns).trim())
      if (!t.app.overAt(149, 43)) {
        assert.equal(look(t, x, place.y), before)
      }
    }
    assert.ok(seen.size > 8, [...seen].join("|"))
  }
})

test("both rows of a thread light up together, and text does not", () => {
  const t = start(110, 32, { colors: "truecolor", threads: [threadRow("t1", "Read the port"), threadRow("t2", "Dark mode")] })
  dark(t)
  t.stream(snapshot("t1", [item("user_message", { text: "Use PORT", createdBy: "user" }), item("assistant_message", { text: "It reads it now." })]))
  const [x, y] = find(t, "Dark mode")
  const plain = t.screen.cell(x, y + 1).bg
  move(t, x, y)
  assert.notEqual(t.screen.cell(x, y + 1).bg, plain)
  assert.equal(t.screen.cell(x, y).bg, t.screen.cell(x, y + 1).bg)
  const [a, b] = find(t, "It reads it now.")
  const said = look(t, a, b)
  move(t, a, b)
  assert.equal(look(t, a, b), said)
  assert.equal(t.screen.cell(x, y + 1).bg, plain)
})

test("a list over the thread lights up its rows, not what is behind it", () => {
  const t = start(110, 32, { colors: "truecolor" })
  dark(t)
  t.screen.press("ctrl+k")
  const [x, y] = find(t, "Change permissions")
  move(t, x, y)
  assert.match(t.app.over, /./)
  move(t, 2, 0)
  assert.equal(t.app.over, "")
})

test("a drag, a terminal without the mouse, and a window out of focus show nothing", () => {
  const t = start(110, 32, { colors: "truecolor", threads: [threadRow("t1", "Read the port"), threadRow("t2", "Dark mode")] })
  dark(t)
  const [x, y] = find(t, "Dark mode")
  move(t, x, y)
  assert.equal(t.app.over, "side:t2")
  t.app.setFocused(false)
  t.screen.press("shift+f12")
  move(t, x + 1, y)
  t.app.setFocused(true)
  t.app.mouse = false
  move(t, x, y)
  assert.equal(t.app.over, "")
})

test("the chart says what is under the mouse, and a press keeps it", async () => {
  const t = start(124, 36, { colors: "truecolor" })
  dark(t)
  t.session["config"]({ type: "providerStatuses", payload: { providers: limited() } })
  t.session.answer = (tag, payload) => (tag === "server.getUsageSummary" ? usageOf(payload) : {})
  t.screen.press("alt+s")
  await tick()
  t.screen.settle()
  assert.match(t.text(), /Cost by day {2}\$/)
  const place = t.app.hits.find((hit) => hit.group === "column:3")
  assert.ok(place)
  move(t, place.x, place.y + 2)
  assert.doesNotMatch(t.text(), /Cost by day {2}\$/)
  assert.equal(t.app.usage.at, -1)
  mouse(t, 0, place.x, place.y + 2)
  t.screen.settle()
  assert.equal(t.app.usage.at, 3)
  move(t, 1, 35)
  assert.doesNotMatch(t.text(), /Cost by day {2}\$/)
})
