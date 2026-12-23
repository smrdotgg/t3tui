import assert from "node:assert/strict"
import { mkdtempSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { test } from "node:test"
import { loadConfig } from "../src/config.ts"
import { seamsOf, wordAt } from "../src/pick.ts"
import { at, item, mouse, snapshot, start, tick } from "./demo.ts"

process.env.T3TUI_HOME = mkdtempSync(join(tmpdir(), "t3tui-messages-"))

type T = ReturnType<typeof start>
const LONG = "The server always listens on 3000. Read the port from the environment, and keep 3000 as the default for everyone who has not set one."

function find(t: T, value: string): [number, number] {
  const lines = t.screen.screen()
  const y = lines.findIndex((line) => line.includes(value))
  assert.ok(y >= 0, `no ${value} in\n${lines.join("\n")}`)
  return [(lines[y] ?? "").indexOf(value), y]
}
function drag(t: T, from: [number, number], to: [number, number]): void {
  mouse(t, 0, ...from)
  mouse(t, 32, ...to)
  mouse(t, 0, ...to, true)
  t.screen.settle()
}
function click(t: T, x: number, y: number, button = 0): void {
  mouse(t, button, x, y)
  mouse(t, button, x, y, true)
  t.screen.settle()
}
const press = (t: T, value: string, button = 0) => {
  const [x, y] = find(t, value)
  click(t, x + 1, y, button)
}
const inverse = (t: T, x: number, y: number) => JSON.stringify(t.screen.cell(x, y)).includes('"inverse":true')

function open(columns = 90, rows = 32): T {
  const t = start(columns, rows, { config: { sidebar: false, aside: false } })
  t.stream(
    snapshot("t1", [
      item("user_message", { text: LONG, createdBy: "user" }),
      item("command_execution", { input: "npm test", output: "12 passed", exitCode: 0 }),
      item("assistant_message", { text: "It reads **PORT** now, see https://example.com/docs for 漢字 more:\n\n```ts\nconst port = 1\n  listen(port)\n```\n\n- one thing" }),
    ]),
  )
  return t
}

test("finds where the window broke a line, and where the text did", () => {
  assert.deepEqual(seamsOf(["one two", "three", "four", "", "a", "b"], ["one two three", "four", "", "a", "b"]), [" ", null, null, null, null, null])
  assert.deepEqual(seamsOf(["• a long", "  item", "│ quoted", "│ text", "abcd", "ef"], ["• a long item", "│ quoted  text", "abcdef"]), [" ", null, "  ", null, "", null])
  assert.deepEqual(wordAt("one two,three x", 5), { from: 4, to: 13 })
})

test("a drag chooses part of a sent message, and ctrl+c copies it", () => {
  const t = open()
  const from = find(t, "always")
  const to = find(t, "listens")
  drag(t, from, [to[0] + 6, to[1]])
  assert.ok(inverse(t, ...from) && inverse(t, to[0] + 6, to[1]))
  assert.ok(!inverse(t, from[0] - 1, from[1]) && !inverse(t, to[0] + 7, to[1]))
  assert.match(t.text(), /ctrl\+c copies/)
  t.screen.press("ctrl+c")
  t.screen.settle()
  assert.deepEqual(t.log.copied, ["always listens"])
  assert.ok(!inverse(t, ...from))
  // Backwards is the same, and escape lets go.
  drag(t, [to[0] + 6, to[1]], from)
  assert.equal(t.app.pickedText(), "always listens")
  t.screen.press("escape")
  assert.equal(t.app.pickedText(), "")
  assert.equal(t.log.quit, 0)
})

test("lines the window broke are whole again, and what is drawn around them stays out", () => {
  const t = open(60)
  const from = find(t, "The server")
  const to = find(t, "set one.")
  assert.ok(to[1] > from[1] + 1)
  // From the bar at the left, and past the end.
  drag(t, [from[0] - 2, from[1]], [58, to[1]])
  assert.equal(t.app.pickedText(), LONG)
  const code = find(t, "const port")
  const list = find(t, "one thing")
  drag(t, [code[0] - 2, code[1]], [list[0] + 8, list[1]])
  assert.equal(t.app.pickedText(), "const port = 1\n  listen(port)\n\n• one thing")
})

test("a choice goes over messages, takes wide characters whole, and stays with its text", () => {
  const t = open()
  const wide = find(t, "漢")
  const x = [...(t.screen.screen()[wide[1]] ?? "").slice(0, wide[0])].length
  drag(t, [x, wide[1]], [x + 2, wide[1]])
  assert.equal(t.app.pickedText(), "漢字")
  drag(t, find(t, "not set one"), [find(t, "reads")[0] + 4, find(t, "reads")[1]])
  assert.equal(t.app.pickedText(), "not set one.\n\nIt reads")
  t.event("turn-item.updated", item("assistant_message", { text: "And one more.\n\nWith a line." }))
  assert.equal(t.app.pickedText(), "not set one.\n\nIt reads")
})

test("two clicks choose a word, and three the whole line", () => {
  const t = open(60)
  const [x, y] = find(t, "always")
  click(t, x + 2, y)
  assert.equal(t.app.pickedText(), "")
  click(t, x + 2, y)
  assert.equal(t.app.pickedText(), "always")
  click(t, x + 2, y)
  assert.equal(t.app.pickedText(), LONG)
  click(t, x + 9, y)
  assert.equal(t.app.pickedText(), "")
})

test("a click still opens work and links, and a drag from them does not", () => {
  const t = open()
  const [x, y] = find(t, "npm test")
  drag(t, [x, y], [x + 7, y])
  assert.equal(t.app.pickedText(), "npm test")
  assert.doesNotMatch(t.text(), /12 passed/)
  press(t, "npm test")
  assert.match(t.text(), /12 passed/)
  press(t, "example.com")
  assert.deepEqual(t.log.opened, ["https://example.com/docs"])
})

test("each sent message has its actions below it", () => {
  const t = open()
  const [, y] = find(t, "copy")
  assert.match(t.screen.screen()[y] ?? "", /^ +copy {2}quote {2}reuse {2}fork$/)
  assert.equal(t.text().split("quote").length, 2)
  press(t, "copy")
  assert.deepEqual(t.log.copied, [LONG])
  t.screen.type("Wait.")
  press(t, "quote")
  assert.equal(t.app.text(), `Wait.\n\n> ${LONG}\n\n`)
  t.app.setText("")
  press(t, "reuse")
  assert.equal(t.app.text(), LONG)
  // Without the mouse there is nothing to press them with.
  t.app.toggleMouse()
  t.app.setText("")
  t.screen.settle()
  assert.doesNotMatch(t.text(), /copy {2}quote/)
})

test("the right button opens a menu of what fits the place", async () => {
  const t = open()
  press(t, "always", 2)
  assert.match(t.text(), /Copy message[\s\S]*Quote in your message[\s\S]*Use again in your message/)
  assert.match(t.text(), /Fork from here, with this as your draft/)
  press(t, "Copy message")
  assert.deepEqual(t.log.copied, [LONG])
  assert.equal(t.app.menu, null)

  press(t, "npm test", 2)
  press(t, "Copy output")
  assert.equal(t.log.copied.at(-1), "12 passed")

  press(t, "example.com", 2)
  assert.match(t.text(), /Open link[\s\S]*Copy link[\s\S]*Copy message/)
  t.screen.press("down")
  t.screen.press("down")
  t.screen.press("enter")
  assert.equal(t.log.copied.at(-1), "https://example.com/docs")

  const from = find(t, "from the environment,")
  drag(t, from, [from[0] + 19, from[1]])
  press(t, "from the environment,", 2)
  press(t, "Quote selection")
  assert.equal(t.app.text(), "> from the environment\n\n")

  press(t, "reads", 2)
  press(t, "Fork the thread")
  await tick()
  const [sent] = t.session.sent("thread.fork")
  assert.deepEqual([sent?.["sourceThreadId"], sent?.["sourcePoint"], sent?.["sideChat"]], ["t1", { type: "run", runId: "r1" }, undefined])
  assert.equal(t.app.thread?.id, sent?.["targetThreadId"])
})

test("the menu closes on a key, a click beside it, and stays inside the window", () => {
  const t = open(90, 20)
  press(t, "one thing", 2)
  assert.match(t.text(), /Copy message/)
  t.screen.press("escape")
  assert.doesNotMatch(t.text(), /Copy message/)
  const [, y] = find(t, "one thing")
  click(t, 86, y, 2)
  assert.match(t.text(), /Fork the thread from here/)
  const before = t.log.copied.length
  click(t, 2, 1)
  assert.equal(t.app.menu, null)
  assert.equal(t.log.copied.length, before)
})

/** Messages with work between them: one step, and a batch of two. */
function worked(): T {
  const t = start(90, 40, { config: { sidebar: false, aside: false } })
  t.stream(
    snapshot("t1", [
      item("assistant_message", { text: "First I look." }),
      item("command_execution", { input: "npm test", output: "12 passed", exitCode: 0 }),
      item("sent_message", { text: "Halfway there." }),
      item("command_execution", { input: "git status", output: "clean tree", exitCode: 0 }),
      item("command_execution", { input: "git log", output: "one commit", exitCode: 0 }),
      item("assistant_message", { text: "All done." }),
    ]),
  )
  return t
}
const ALL = "First I look.\n\nHalfway there.\n\nAll done."
const end = (t: T, value: string): [number, number] => {
  const [x, y] = find(t, value)
  return [x + value.length - 1, y]
}

test("a drag that begins in a message passes over the work, either way, and lights up what it takes", () => {
  const t = worked()
  drag(t, find(t, "First"), end(t, "All done."))
  assert.equal(t.app.pickedText(), ALL)
  assert.ok(inverse(t, ...find(t, "Halfway")))
  assert.ok(!inverse(t, ...find(t, "npm test")) && !inverse(t, ...find(t, "Ran 2 commands")))
  drag(t, end(t, "All done."), find(t, "First"))
  assert.equal(t.app.pickedText(), ALL)
  // Also over work that is open, and to an end that is in it.
  press(t, "npm test")
  press(t, "Ran 2 commands")
  assert.match(t.text(), /12 passed/)
  drag(t, find(t, "First"), end(t, "All done."))
  assert.equal(t.app.pickedText(), ALL)
  drag(t, find(t, "First"), end(t, "12 passed"))
  assert.equal(t.app.pickedText(), "First I look.")
  // From the margin before the text.
  const [x, y] = find(t, "First")
  drag(t, [x - 2, y], end(t, "All done."))
  assert.equal(t.app.pickedText(), ALL)
})

test("a drag that begins in work takes it where that is open, and leaves it out where it is not", () => {
  const t = worked()
  drag(t, find(t, "npm test"), end(t, "All done."))
  assert.equal(t.app.pickedText(), "Halfway there.\n\nAll done.")
  drag(t, find(t, "Ran 2 commands"), end(t, "All done."))
  assert.equal(t.app.pickedText(), "All done.")
  press(t, "npm test")
  drag(t, find(t, "12 passed"), end(t, "12 passed"))
  assert.equal(t.app.pickedText(), "12 passed")
  drag(t, find(t, "12 passed"), end(t, "Halfway there."))
  assert.equal(t.app.pickedText(), "12 passed\n\nHalfway there.")
  press(t, "Ran 2 commands")
  drag(t, find(t, "git status"), end(t, "git log"))
  assert.match(t.app.pickedText(), /git status\n.*git log/)
})

test("held past an edge, the view moves and the choice with it", async () => {
  const t = start(90, 20, { config: { sidebar: false, aside: false } })
  const lines = Array.from({ length: 60 }, (_, index) => `line ${index + 1}`)
  t.stream(snapshot("t1", [item("user_message", { text: lines.join("\n"), createdBy: "user" })]))
  const [x, y] = find(t, "line 60")
  mouse(t, 0, x + 6, y)
  mouse(t, 32, x, 0)
  for (let step = 0; step < 14; step++) {
    await tick(55)
    t.screen.settle()
  }
  mouse(t, 0, x, 0, true)
  t.screen.settle()
  const text = t.app.pickedText().split("\n")
  assert.ok(text.length > 20, String(text.length))
  assert.equal(text.at(-1), "line 60")
  await tick(120)
  assert.equal(t.app.pickedText().split("\n").length, text.length)
})

test("while the agent writes, a choice holds the view until it is let go", () => {
  const t = start(90, 20, { config: { sidebar: false, aside: false } })
  const lines = Array.from({ length: 40 }, (_, index) => `line ${index + 1}`)
  t.stream(snapshot("t1", [item("user_message", { text: lines.join("\n"), createdBy: "user" })], { runs: [{ id: "r1", status: "running", startedAt: at(1) }] }))
  const [x, y] = find(t, "line 38")
  drag(t, [x, y], [x + 6, y])
  t.event("turn-item.updated", item("assistant_message", { text: "a\n\nb\n\nc" }))
  assert.equal(find(t, "line 38")[1], y)
  assert.doesNotMatch(t.text(), / Fork /)
  t.screen.press("ctrl+c")
  t.screen.settle()
  assert.deepEqual(t.log.copied, ["line 38"])
  assert.ok(find(t, "line 40")[1] < 14)
  assert.equal(t.app.anchor, null)
})

test("the agent's text is chosen the same way, also while it is written, and code keeps only its own spaces", () => {
  for (const streaming of [false, true]) {
    const t = start(90, 32, { config: { sidebar: false, aside: false } })
    t.stream(snapshot("t1", [item("assistant_message", { streaming, text: "It reads **PORT** now:\n\n```ts\nif (port) {\n  listen(port)\n}\n```\n\n`PORT` alone" })]))
    const [x, y] = find(t, "reads")
    drag(t, [x, y], [x + 9, y])
    assert.equal(t.app.pickedText(), "reads PORT")
    const code = find(t, "if (port)")
    const end = find(t, "alone")
    drag(t, [code[0] - 2, code[1]], [end[0] + 4, end[1]])
    assert.equal(t.app.pickedText(), "if (port) {\n  listen(port)\n}\n\nPORT alone")
  }
})

test("chosen text has buttons above it, which quote and copy it", () => {
  const t = open()
  const choose = () => {
    const [x, y] = find(t, "reads PORT")
    mouse(t, 0, x, y)
    mouse(t, 32, x + 9, y)
    t.screen.settle()
    return [x, y] as const
  }
  const [x, y] = choose()
  const above = () => (t.screen.screen()[y - 1] ?? "").slice(x).trimEnd()
  // Not in the way of the drag.
  assert.equal(above(), "")
  mouse(t, 0, x + 9, y, true)
  t.screen.settle()
  assert.equal(above(), " quote  copy")
  click(t, x + 9, y - 1)
  assert.deepEqual(t.log.copied, ["reads PORT"])
  assert.equal(above(), "")
  choose()
  mouse(t, 0, x + 9, y, true)
  t.screen.settle()
  click(t, x + 2, y - 1)
  assert.match(t.app.text(), /^> reads PORT\n/)
  assert.equal(t.app.pickedText(), "")
})

test("the settings turn the buttons above chosen text off, and stay open", () => {
  const t = open()
  t.app.pickSettings()
  t.screen.settle()
  assert.match(t.text(), /Quote and copy buttons above selected text +On/)
  t.screen.press("enter")
  t.screen.settle()
  assert.match(t.text(), /Quote and copy buttons above selected text +Off/)
  assert.equal(loadConfig().popup, false)
  t.screen.press("escape")
  t.screen.settle()
  const [x, y] = find(t, "reads PORT")
  drag(t, [x, y], [x + 9, y])
  assert.equal(t.app.pickedText(), "reads PORT")
  assert.equal((t.screen.screen()[y - 1] ?? "").trim(), "")
})

test("the menu copies what is selected when it is clicked", () => {
  const t = open()
  const [x, y] = find(t, "reads PORT")
  drag(t, [x, y], [x + 9, y])
  click(t, x + 2, y, 2)
  press(t, "Copy selection")
  assert.deepEqual(t.log.copied, ["reads PORT"])
})
