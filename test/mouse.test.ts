import assert from "node:assert/strict"
import { mkdtempSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { test } from "node:test"
import { Unheard } from "../src/mouse.ts"
import { mouse, start } from "./demo.ts"

process.env.T3TUI_HOME = mkdtempSync(join(tmpdir(), "t3tui-mouse-"))

const place = (x: number, y: number) => x + y * 65536
const SAID = /The mouse does not work in this terminal/

test("a mouse that moves over the window unheard is noticed", () => {
  const unheard = new Unheard()
  const said = [100, 200, 300, 400, 500, 600].map((x) => unheard.at(place(x, 300)))
  assert.deepEqual(said, [false, false, false, false, false, true])
})

test("one that rests, trembles or is elsewhere is not", () => {
  const unheard = new Unheard()
  for (let turn = 0; turn < 50; turn++) {
    assert.equal(unheard.at(place(100 + (turn % 2) * 20, 300)), false)
  }
  for (let turn = 0; turn < 50; turn++) {
    // In and out of the window, at another place each time.
    assert.equal(unheard.at(turn % 2 === 0 ? 0 : place(turn * 100, 300)), false)
  }
})

test("the notice names what works, and goes at the first word of the mouse", () => {
  const t = start()
  assert.doesNotMatch(t.text(), SAID)
  t.app.noMouse = "terminal"
  t.app.redraw()
  t.screen.settle()
  assert.match(t.text(), SAID)
  assert.match(t.text(), /Windows Terminal/)
  // No window of its own here, so none is offered.
  assert.doesNotMatch(t.text(), /alt\+m/)
  mouse(t, 35, 50, 10)
  t.screen.settle()
  assert.doesNotMatch(t.text(), SAID)
})

test("esc hides the notice for good, and leaves what is written", () => {
  const t = start()
  t.app.noMouse = "tmux"
  t.screen.input("half a thought")
  t.screen.settle()
  assert.match(t.text(), /tmux set -g mouse on/)
  t.screen.press("escape")
  t.screen.settle()
  assert.doesNotMatch(t.text(), SAID)
  assert.match(t.text(), /half a thought/)
  assert.equal(t.app.config.mouseNotice, false)
})

test("where the background is not known, the divider lights up without lines across it", () => {
  const t = start()
  const y = 12
  const x = t.screen.screen()[y]?.indexOf("│") ?? -1
  assert.ok(x > 0)
  mouse(t, 35, x, y)
  t.screen.settle()
  const { cells, styles } = t.screen.frame
  const id = cells.styles[y * cells.columns + x] ?? 0
  assert.equal(styles.foregrounds[id], 5)
  assert.equal((styles.attributes[id] ?? 0) & 8, 0)
})
