import assert from "node:assert/strict"
import { mkdtempSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { test } from "node:test"
import type { Key } from "tui"
import { keyBytes, readTerminal } from "../src/terminal.ts"
import { Vt } from "../src/vt.ts"
import { mouse, start, tick } from "./demo.ts"

process.env.T3TUI_HOME = mkdtempSync(join(tmpdir(), "t3tui-terminal-"))

function shown(vt: Vt): string[] {
  return vt.screen.map((row) => row.text.join("").trimEnd())
}

function made(data: string, columns = 10, rows = 4): Vt {
  const vt = new Vt(columns, rows)
  vt.write(data)
  return vt
}

// The emulator

test("writes, wraps, and scrolls lines into the history", () => {
  const vt = made("one\r\ntwo\r\n0123456789ab\r\nend")
  assert.deepEqual(shown(vt), ["two", "0123456789", "ab", "end"])
  assert.equal(vt.history.map((row) => row.text.join("").trimEnd()).join(), "one")
  assert.deepEqual([vt.x, vt.y], [3, 3])
  // A line that was only wrapped is copied as one.
  assert.equal(vt.textBetween({ row: 2, column: 8 }, { row: 3, column: 2 }), "89ab")
})

test("reads escapes and characters that arrive in pieces", () => {
  const vt = made("")
  for (const piece of ["\x1b", "[3", "1mre", "d\x1b[0", "m \x1b]0;a ti", "tle\x07ok"]) {
    vt.write(piece)
  }
  assert.equal(shown(vt)[0], "red ok")
  assert.equal(vt.styles[vt.screen[0]?.style[0] ?? 0]?.fg !== undefined, true)
  assert.equal(vt.screen[0]?.style[4], 0)
})

test("a full-screen program gets its own screen, and leaves the old one as it was", () => {
  const vt = made("before\r\n")
  vt.write("\x1b[?1049h\x1b[2J\x1b[H\x1b[?1h\x1b[?25l\x1b[?1002h\x1b[?1006h\x1b[2;3Hinside")
  assert.deepEqual(shown(vt), ["", "  inside", "", ""])
  assert.deepEqual([vt.alternate, vt.appCursor, vt.cursorShown, vt.mouse, vt.mouseSgr], [true, true, false, 1002, true])
  vt.write("\x1b[?1002l\x1b[?1l\x1b[?25h\x1b[?1049l")
  assert.deepEqual(shown(vt), ["before", "", "", ""])
  assert.deepEqual([vt.alternate, vt.appCursor, vt.cursorShown, vt.mouse, vt.y], [false, false, true, 0, 1])
})

test("scrolls inside a region, and inserts and deletes lines and characters", () => {
  assert.deepEqual(shown(made("a\r\nb\r\nc\r\nd\x1b[2;3r\x1b[3;1H\nx")), ["a", "c", "x", "d"])
  assert.deepEqual(shown(made("a\r\nb\r\nc\x1b[1;1H\x1b[L")), ["", "a", "b", "c"])
  assert.equal(made("\x1b[38:5mx\x1b[48:2:1mx").styles[0]?.fg, undefined)
  assert.deepEqual(shown(made("abcdef\x1b[1;2H\x1b[2P\x1b[@")), ["a def", "", "", ""])
})

test("keeps wide characters whole", () => {
  const vt = made("漢字")
  assert.deepEqual([vt.x, vt.screen[0]?.text.slice(0, 4)], [4, ["漢", "", "字", ""]])
  vt.write("\x1b[1;2Hx")
  assert.equal(shown(vt)[0], " x字")
})

test("answers a program that asks where the cursor is", () => {
  const said: string[] = []
  const vt = new Vt(10, 4, (data) => said.push(data))
  vt.write("ab\x1b[6n")
  assert.deepEqual(said, ["\x1b[1;3R"])
})

test("survives any size and any bytes", () => {
  const vt = made("")
  let seed = 7
  const next = (most: number) => (seed = (seed * 1103515245 + 12345) % 2147483648) % most
  const parts = ["\x1b[", "\x1b", "H", "J", "K", "m", "38;5;", "9999999", ";", "r", "L", "M", "P", "@", "S", "T", "漢", "é", "\n", "\r", "\b", "\t", "?1049h", "?1049l", "x", "X", "b", "A", "\x9b", "\x00"]
  for (let round = 0; round < 4000; round++) {
    vt.write(parts[next(parts.length)] ?? "")
    if (round % 50 === 0) {
      vt.resize(1 + next(30), 1 + next(12))
    }
    assert.ok(vt.x >= 0 && vt.x <= vt.columns && vt.y >= 0 && vt.y < vt.rows)
  }
  assert.ok(vt.screen.length === vt.rows)
})

// Keys

test("keys become what a terminal sends", () => {
  const vt = made("")
  const key = (name: string, more: Partial<Key> = {}) => keyBytes({ name, text: "", base: "", shift: false, alt: false, ctrl: false, ...more } as Key, vt)
  assert.equal(key("char", { text: "é" }), "é")
  assert.equal(key("char", { text: "c", base: "c", ctrl: true }), "\x03")
  assert.equal(key("char", { text: "b", base: "b", alt: true }), "\x1bb")
  assert.equal(key("enter"), "\r")
  assert.equal(key("escape"), "\x1b")
  assert.equal(key("up"), "\x1b[A")
  assert.equal(key("right", { ctrl: true }), "\x1b[1;5C")
  assert.equal(key("delete"), "\x1b[3~")
  assert.equal(key("paste", { text: "a\nb" }), "a\rb")
  vt.write("\x1b[?1h\x1b[?2004h")
  assert.equal(key("up"), "\x1bOA")
  assert.equal(key("paste", { text: "a\x1b[201~b" }), "\x1b[200~ab\x1b[201~")
})

test("names a terminal by what runs in it", () => {
  assert.equal(readTerminal({ threadId: "t", terminalId: "term-2", label: "term-2" }).label, "Terminal 2")
  assert.equal(readTerminal({ threadId: "t", terminalId: "term-2", label: "vim" }).label, "vim")
})

// In the app

const row = (terminalId: string, more = {}) => ({ threadId: "t1", terminalId, label: terminalId, hasRunningSubprocess: false, status: "running", ...more })
const calls = (t: ReturnType<typeof start>, tag: string) => t.session.calls.filter((call) => call.tag === tag).map((call) => call.payload)

function opened(columns = 110, rows = 32) {
  const t = start(columns, rows)
  t.watched("terminals", { type: "snapshot", terminals: [row("term-1"), row("term-2", { label: "vim", hasRunningSubprocess: true })] })
  t.screen.press("ctrl+t")
  t.screen.settle()
  t.watched("terminal", { type: "snapshot", snapshot: { status: "running", history: "$ ", cols: 60, rows: 20 } })
  return t
}

test("ctrl+t opens the thread's terminal, sends it every key, and goes back", async () => {
  const t = opened()
  const asked = t.session["watches"].get("terminal")
  assert.equal(asked?.tag, "terminal.attach")
  assert.equal((asked?.payload as { cwd: string }).cwd, "/home/dev/shop")
  t.screen.type("ls")
  t.screen.press("enter")
  t.screen.press("ctrl+c")
  t.screen.press("ctrl+k")
  t.screen.press("escape")
  await tick()
  assert.equal(calls(t, "terminal.write").map((call) => call["data"]).join(""), "ls\r\x03\x0b\x1b")
  assert.equal(t.log.quit, 0)
  t.watched("terminal", { type: "output", data: "ls\r\n\x1b[34mREADME.md\x1b[0m\r\n" })
  assert.match(t.text(), /README\.md/)
  t.screen.press("ctrl+t")
  assert.equal(t.app.terminal, null)
  assert.doesNotMatch(t.text(), /README\.md/)
  t.screen.type("hi")
  assert.equal(t.app.text(), "hi")
})

test("the terminal takes the size it is drawn at, and follows the window", async () => {
  const t = opened()
  await tick(90)
  const first = calls(t, "terminal.resize").at(-1)
  assert.deepEqual([first?.["cols"], first?.["rows"]], [t.app.room.columns, t.app.room.rows])
  t.screen.resize(140, 40)
  t.screen.settle()
  await tick(90)
  assert.equal(calls(t, "terminal.resize").at(-1)?.["rows"], t.app.room.rows)
  // The server says which size it took: another screen may show the same terminal, and be smaller.
  t.watched("terminal", { type: "activity", hasRunningSubprocess: false, label: "", cols: 70, rows: 18 })
  await tick(90)
  assert.deepEqual([t.app.terminal?.vt.columns, t.app.terminal?.vt.rows], [70, 18])
  const asked = calls(t, "terminal.resize").length
  t.screen.press("shift+pageup")
  await tick(90)
  assert.equal(calls(t, "terminal.resize").length, asked)
})

test("a lost connection does not start an ended terminal again, and enter does", () => {
  const t = opened()
  const payload = () => t.session["watches"].get("terminal")?.payload as { resume: boolean; restartIfNotRunning: boolean }
  // The first time, unanswered, it may still have to start the shell.
  t.screen.press("ctrl+pagedown")
  assert.equal(payload().resume, false)
  t.watched("terminal", { type: "snapshot", snapshot: { status: "running", history: "$ " } })
  assert.equal(payload().resume, true)
  t.watched("terminal", { type: "exited", exitCode: 1 })
  t.watched("terminals", { type: "upsert", terminal: row("term-2", { status: "exited", exitCode: 1 }) })
  t.screen.press("ctrl+t")
  t.screen.press("ctrl+t")
  assert.equal(t.app.terminal?.id, "term-2")
  assert.equal(payload().resume, true)
  t.watched("terminal", { type: "snapshot", snapshot: { status: "exited", exitCode: 1, history: "it broke" } })
  assert.match(t.text(), /it broke/)
  t.screen.press("enter")
  assert.equal(payload().resume, false)
})

test("a long paste is cut between characters", async () => {
  const t = opened()
  t.app.terminal?.send(`${"a".repeat(59_999)}🚀b`)
  await tick()
  const parts = calls(t, "terminal.write").map((call) => String(call["data"]))
  assert.deepEqual(parts.map((part) => part.length), [59_999, 3])
})

test("moves between terminals, opens new ones, and asks before it stops a program", async () => {
  const t = opened()
  t.screen.press("ctrl+pagedown")
  assert.equal(t.app.terminal?.id, "term-2")
  t.screen.press("alt+n")
  assert.equal(t.app.terminal?.id, "term-3")
  t.app.closeTerminal("term-2")
  t.screen.settle()
  assert.match(t.text(), /vim is still running/)
  assert.equal(calls(t, "terminal.close").length, 0)
  t.screen.press("enter")
  assert.equal(calls(t, "terminal.close")[0]?.["terminalId"], "term-2")
})

test("a shell that is left closes, and one that failed stays until it is told", () => {
  const t = opened()
  t.watched("terminal", { type: "exited", exitCode: 2 })
  assert.match(t.text(), /Ended with 2/)
  t.screen.press("enter")
  assert.equal(t.app.terminal?.ended, false)
  t.watched("terminal", { type: "snapshot", snapshot: { status: "running", history: "$ " } })
  t.watched("terminal", { type: "exited", exitCode: 0 })
  assert.deepEqual(calls(t, "terminal.close").map((call) => call["terminalId"]), ["term-1"])
  assert.equal(t.app.terminal?.id, "term-2")
})

test("a script runs in a terminal that is free, or in a new one", async () => {
  const t = start()
  t.watched("terminals", { type: "snapshot", terminals: [row("term-1", { hasRunningSubprocess: true })] })
  t.app.runScript("npm run dev")
  t.screen.settle()
  assert.equal(t.app.terminal?.id, "term-2")
  assert.equal(calls(t, "terminal.write").length, 0)
  t.watched("terminal", { type: "snapshot", snapshot: { status: "running", history: "" } })
  await tick()
  assert.deepEqual(calls(t, "terminal.write").map((call) => [call["terminalId"], call["data"]]), [["term-2", " npm run dev\r"]])
  // Shown again, it does not run again.
  t.watched("terminal", { type: "snapshot", snapshot: { status: "running", history: "" } })
  await tick()
  assert.equal(calls(t, "terminal.write").length, 1)
})

test("looks back through what scrolled away, and holds its place there", () => {
  const t = opened()
  t.watched("terminal", { type: "output", data: Array.from({ length: 200 }, (_, index) => `line ${index}\r\n`).join("") })
  assert.match(t.text(), /line 199/)
  t.screen.press("shift+pageup")
  const before = t.text().match(/line \d+/)?.[0]
  assert.doesNotMatch(t.text(), /line 199/)
  t.watched("terminal", { type: "output", data: "more\r\nmore\r\n" })
  assert.equal(t.text().match(/line \d+/)?.[0], before)
  t.screen.type("x")
  assert.match(t.text(), /more/)
})

test("a drag copies, unless the program wants the mouse", async () => {
  const t = opened()
  t.watched("terminal", { type: "output", data: "\x1b[H\x1b[2Jcopy this" })
  const lines = t.screen.screen()
  const y = lines.findIndex((line) => line.includes("copy this"))
  const x = (lines[y] ?? "").indexOf("copy this")
  mouse(t, 0, x, y)
  mouse(t, 32, x + 3, y)
  mouse(t, 0, x + 3, y, true)
  assert.deepEqual(t.log.copied, ["copy"])
  t.watched("terminal", { type: "output", data: "\x1b[?1002h\x1b[?1006h" })
  mouse(t, 0, x, y)
  mouse(t, 0, x, y, true)
  await tick()
  assert.equal(calls(t, "terminal.write").map((call) => call["data"]).join(""), "\x1b[<0;1;1M\x1b[<0;1;1m")
})

test("a terminal fits any window", () => {
  for (const [columns, rows] of [[80, 24], [30, 8], [12, 4], [3, 2], [200, 60]] as const) {
    const t = opened(columns, rows)
    t.watched("terminal", { type: "output", data: "\x1b[7m漢字漢字漢字漢字\x1b[0m\r\n".repeat(80) })
    t.screen.press("ctrl+r")
    t.screen.press("escape")
    assert.equal(t.screen.screen().length, rows)
  }
})
