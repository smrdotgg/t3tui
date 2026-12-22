import assert from "node:assert/strict"
import { mkdtempSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { test } from "node:test"
import { loadConfig } from "../src/config.ts"
import { sentence, tally } from "../src/fold.ts"
import type { Obj } from "../src/json.ts"
import type { Item } from "../src/store.ts"
import { item, mouse, snapshot, start } from "./demo.ts"

process.env.T3TUI_HOME = mkdtempSync(join(tmpdir(), "t3tui-fold-"))

type T = ReturnType<typeof start>
const say = (text: string) => item("assistant_message", { text })
const run = (input: string, more: Obj = {}) => item("command_execution", { input, output: `out of ${input}`, exitCode: 0, ...more })
const runs = (count: number, name: string) => Array.from({ length: count }, (_, index) => run(`${name} ${index}`))
const RUNNING = { runs: [{ id: "r1", status: "running", startedAt: new Date().toISOString() }] }

function open(items: Obj[], more: Obj = {}, rows = 32, config = {}): T {
  const t = start(90, rows, { config: { sidebar: false, aside: false, ...config } })
  t.stream(snapshot("t1", items, more))
  return t
}
function press(t: T, value: string, button = 0): void {
  const lines = t.screen.screen()
  const y = lines.findIndex((line) => line.includes(value))
  assert.ok(y >= 0, `no ${value} in\n${lines.join("\n")}`)
  const x = (lines[y] ?? "").indexOf(value) + 1
  mouse(t, button, x, y)
  mouse(t, button, x, y, true)
  t.screen.settle()
}
/** The lines of the transcript that say something. */
const lines = (t: T) => t.screen.screen().slice(1).map((line) => line.replace(/[│┃█]\s*$/, "").trimEnd()).filter((line) => line.trim() !== "")
const count = (t: T, what: RegExp) => lines(t).filter((line) => what.test(line)).length

const as = (...items: Obj[]) => items.map((raw) => ({ id: String(raw["id"]), type: String(raw["type"]), status: String(raw["status"]), raw }) as unknown as Item)

test("says what a batch did", () => {
  const edit = (fileName: string) => item("file_change", { fileName, additions: 2, deletions: 1 })
  const tool = (toolName: string, input: Obj = {}) => item("dynamic_tool", { toolName, input })
  assert.deepEqual(tally(as(run("a"), run("b", { exitCode: 2 }), edit("a.ts"), edit("a.ts"), edit("b.ts"), item("reasoning", { text: "hm" }))), {
    parts: [
      { text: "ran 2 commands", steps: 2 },
      { text: "changed 2 files", steps: 3 },
    ],
    added: 6,
    removed: 3,
    failed: 1,
  })
  const of = (...items: Obj[]) => sentence(tally(as(...items)).parts, 200)
  assert.equal(of(tool("Read", { file_path: "a" }), tool("Read", { file_path: "a" }), tool("Grep"), item("web_search"), tool("mcp__db__read"), item("subagent")), "Started 1 agent, read 1 file, searched code 1 time, searched the web 1 time and used 1 tool")
  assert.equal(of(item("reasoning", { text: "a" }), item("reasoning", { text: "b" })), "Thought 2 times")
  const parts = tally(as(run("a"), edit("a.ts"), tool("Grep"), tool("Grep"))).parts
  assert.equal(sentence(parts, 60), "Ran 1 command, changed 1 file and searched code 2 times")
  assert.equal(sentence(parts, 50), "Ran 1 command, changed 1 file and 2 more steps")
  assert.equal(sentence(parts, 10), "Ran 1 command and 3 more steps")
})

test("ten tool calls and twenty are two lines, which open and close", () => {
  const t = open([say("First."), ...runs(10, "ten"), say("Second."), ...runs(20, "twenty"), say("Third.")], {}, 60)
  const text = lines(t).slice(0, 5).map((line) => line.trim())
  assert.deepEqual(text, ["First.", "▸ Ran 10 commands", "Second.", "▸ Ran 20 commands", "Third."])
  press(t, "Ran 10 commands")
  assert.match(t.text(), /▾ Ran 10 commands/)
  assert.match(t.text(), /▸ Ran 20 commands/)
  assert.equal(count(t, /^ {4,}✓ \$ ten \d/), 10)
  // A step in it opens as it does alone, and goes away with its batch.
  press(t, "$ ten 3")
  assert.match(t.text(), /│ out of ten 3/)
  press(t, "Ran 10 commands")
  assert.equal(count(t, /ten \d/), 0)
  press(t, "Ran 10 commands")
  assert.equal(count(t, /out of ten/), 0)
  assert.equal(count(t, /ten \d/), 10)
})

test("one call alone is shown as it is, and what draws nothing does not part a batch", () => {
  const t = open([say("First."), run("npm test"), say("Second."), run("a"), item("reasoning", { text: "" }), say(""), run("b"), say("Third.")])
  assert.match(t.text(), /✓ \$ npm test/)
  assert.equal(count(t, /▸ Ran 2 commands/), 1)
})

test("while the agent works, the line says what it does now", () => {
  const steps = [run("one"), run("two"), run("three", { status: "running", exitCode: null })]
  const t = open([say("First."), ...steps], RUNNING)
  assert.match(t.text(), /[^▸ ] \$ three {2}3 steps/)
  assert.equal(count(t, /\$ (one|two)/), 0)
  // Between two calls it still is the last one, and not a sum that comes and goes.
  t.event("turn-item.updated", { ...steps[2], status: "completed", exitCode: 0 })
  assert.match(t.text(), /▸ \$ three {2}3 steps/)
  t.event("turn-item.updated", run("four", { status: "running" }))
  assert.match(t.text(), /\$ four {2}4 steps/)
  // Open, it takes in what comes after.
  press(t, "4 steps")
  t.event("turn-item.updated", run("five", { status: "running" }))
  assert.equal(count(t, /\$ (one|two|three|four|five)$/), 5)
  press(t, "Ran 5 commands")
  t.event("turn-item.updated", say("Done."))
  t.event("run.updated", { id: "r1", status: "completed" })
  t.event("turn-item.updated", run("six"))
  t.event("turn-item.updated", { ...run("seven"), runId: "r1" })
  assert.match(t.text(), /▸ Ran 2 commands/)
})

test("ctrl+o opens every batch with its output, and one can be put away", () => {
  const t = open([say("First."), ...runs(3, "a"), say("Second."), ...runs(2, "b"), say("Third.")], {}, 60)
  t.screen.press("ctrl+o")
  assert.equal(count(t, /out of [ab] \d/), 5)
  press(t, "Ran 3 commands")
  assert.equal(count(t, /out of a/), 0)
  assert.equal(count(t, /out of b/), 2)
  press(t, "Ran 3 commands")
  assert.equal(count(t, /out of a/), 3)
  t.screen.press("ctrl+o")
  assert.equal(count(t, /▸ Ran/), 2)
  assert.equal(count(t, /out of/), 0)
})

test("opening one longer than the view keeps its line in sight, and closing it goes back to the end", () => {
  const t = open([say("First."), ...runs(50, "x"), say("Last words.")], {}, 24)
  press(t, "Ran 50 commands")
  assert.match(t.text(), /▾ Ran 50 commands/)
  assert.match(t.text(), /↓ Latest/)
  press(t, "Ran 50 commands")
  assert.match(t.text(), /Last words/)
  assert.equal(t.app.anchor, null)
})

test("a place in a batch is kept when it closes, and when older steps join it", () => {
  const t = open([...Array.from({ length: 30 }, (_, index) => say(`above ${index}`)), ...runs(30, "x"), ...Array.from({ length: 30 }, (_, index) => say(`below ${index}`))], {}, 24)
  const inside = t.app.thread?.items[45]?.id ?? ""
  press(t, "below 29")
  t.app.toggleFolding()
  t.app.anchor = { id: inside, row: 0 }
  t.screen.settle()
  assert.match(lines(t)[0] ?? "", /x 15/)
  t.app.toggleFolding()
  t.screen.settle()
  assert.match(lines(t)[0] ?? "", /Ran 30 commands/)
  t.app.scrollTo(t.app.layout.top)
  t.event("turn-item.updated", { ...run("older"), ordinal: Number(t.app.thread?.items[30]?.raw["ordinal"]) - 0.5 })
  assert.match(lines(t)[0] ?? "", /Ran 31 commands/)
})

test("the menu of the right button opens it, and can turn folding off for good", () => {
  const t = open([say("First."), ...runs(3, "a"), say("Second.")])
  press(t, "Ran 3 commands", 2)
  assert.match(t.text(), /Show 3 steps/)
  press(t, "Show 3 steps")
  assert.equal(count(t, /\$ a \d/), 3)
  press(t, "Ran 3 commands", 2)
  assert.match(t.text(), /Hide steps/)
  press(t, "Always show every step")
  assert.equal(count(t, /^ *✓ \$ a \d/), 3)
  assert.equal(count(t, /Ran 3/), 0)
  assert.equal(loadConfig().fold, false)
})

test("showing an agent opens the batch it was started in", () => {
  const t = open([say("First."), run("a"), item("subagent", { title: "Look around", subagentId: "s1", result: "Found it" }), run("b"), say("Second.")])
  assert.equal(count(t, /Look around/), 0)
  t.app.reveal("s1")
  t.screen.frame.redraw()
  t.screen.settle()
  assert.match(t.text(), /Look around/)
  assert.match(t.text(), /│ Found it/)
})
