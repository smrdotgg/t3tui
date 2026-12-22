import assert from "node:assert/strict"
import { mkdtempSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { test } from "node:test"
import { addressesIn, fileOf, linkParts } from "../src/links.ts"
import { item, mouse, server, snapshot, start, tick } from "./demo.ts"

process.env.T3TUI_HOME = mkdtempSync(join(tmpdir(), "t3tui-links-"))

type T = ReturnType<typeof start>
const over = { ...server, ssh: "dev@devbox" }

function find(t: T, value: string): [number, number] {
  const lines = t.screen.screen()
  const y = lines.findIndex((line) => line.includes(value))
  assert.ok(y >= 0, `no ${value} in\n${lines.join("\n")}`)
  return [(lines[y] ?? "").indexOf(value), y]
}

async function click(t: T, value: string): Promise<void> {
  const [x, y] = find(t, value)
  mouse(t, 0, x + 1, y)
  mouse(t, 0, x + 1, y, true)
  await tick()
  t.screen.settle()
}

test("finds addresses without the sentence around them", () => {
  assert.deepEqual(addressesIn("See https://a.dev/x, (https://b.dev/y_(z)) and <http://c.dev>."), ["https://b.dev/y_(z)", "https://a.dev/x", "http://c.dev"])
  assert.deepEqual(addressesIn("**https://a.dev/** `https://b.dev/?q=1&r=2#s` https:// http://…"), ["https://b.dev/?q=1&r=2#s", "https://a.dev/"])
})

test("follows an address over rows, and one cut short", () => {
  const url = "https://a.dev/one/two/three"
  assert.deepEqual(linkParts(["go https://a.dev/", "┃ one/two/", "┃ three now"], `go ${url} now`), [
    { row: 0, from: 3, to: 17, url },
    { row: 1, from: 2, to: 10, url },
    { row: 2, from: 2, to: 7, url },
  ])
  assert.deepEqual(linkParts(["https://a.dev/one…", "ne/two"], url), [{ row: 0, from: 0, to: 18, url }])
  // The next row is something else.
  assert.equal(linkParts(["https://a.dev/", "hello"], url).length, 1)
})

test("tells files from other links", () => {
  assert.deepEqual(fileOf("/srv/a%20b.ts:12:3"), { path: "/srv/a b.ts", line: 12, column: 3 })
  assert.deepEqual(fileOf("src/app.ts#L7-L9"), { path: "src/app.ts", line: 7, column: 1 })
  assert.deepEqual(fileOf("file:///srv/x.ts"), { path: "/srv/x.ts", line: 1, column: 1 })
  assert.deepEqual(fileOf("file:///C:/x/y.ts"), { path: "C:/x/y.ts", line: 1, column: 1 })
  assert.deepEqual(fileOf("app.ts:12"), { path: "app.ts", line: 12, column: 1 })
  assert.deepEqual(fileOf("C:\\x\\y.ts:4"), { path: "C:\\x\\y.ts", line: 4, column: 1 })
  assert.equal(fileOf("mailto:a@b.dev"), null)
  assert.equal(fileOf("javascript:alert(1)"), null)
})

test("links in a thread open the browser, or the file in the editor", async () => {
  const t = start(110, 32, { config: { servers: [over], editor: "vscode" } })
  t.stream(
    snapshot("t1", [
      item("user_message", { text: "Look at https://example.com/issue/7.", createdBy: "user" }),
      item("command_execution", { input: "npm run dev", output: "ready on https://example.com/out", exitCode: 0 }),
      item("assistant_message", { text: "See [the docs](https://example.com/docs), https://example.com/bare and [app.ts](src/app.ts:42), or [mail](mailto:a@b.dev)." }),
    ]),
  )
  await click(t, "example.com/issue")
  await click(t, "the docs")
  await click(t, "example.com/bare")
  await click(t, "app.ts")
  assert.deepEqual(t.log.opened, [
    "https://example.com/issue/7",
    "https://example.com/docs",
    "https://example.com/bare",
    "vscode://vscode-remote/ssh-remote+dev%40devbox/home/dev/shop/src/app.ts:42:1",
  ])
  await click(t, "mail")
  assert.deepEqual(t.log.copied, ["mailto:a@b.dev"])
  // Its row still opens the command, and then the address in what it printed opens the browser.
  await click(t, "npm run dev")
  await click(t, "example.com/out")
  assert.equal(t.log.opened.at(-1), "https://example.com/out")
  assert.match(t.text(), /ready on/)
})

test("a link lights up in all its rows, and the mouse becomes a hand", () => {
  for (const colors of ["truecolor", "16"] as const) {
    const t = start(80, 32, { colors, config: { sidebar: false, aside: false } })
    t.screen.input("\x1b]11;rgb:16/17/1b\x1b\\")
    t.stream(snapshot("t1", [item("assistant_message", { text: `Go to https://example.com/${"long/".repeat(24)}end now` })]))
    const [x, y] = find(t, "https://example")
    const [a, b] = find(t, "/end")
    assert.ok(b > y)
    const cells = () => [JSON.stringify(t.screen.cell(x, y)), JSON.stringify(t.screen.cell(a, b))]
    const before = cells()
    mouse(t, 35, x, y)
    t.screen.settle()
    const lit = cells()
    assert.notEqual(lit[0], before[0], colors)
    assert.notEqual(lit[1], before[1], colors)
    assert.equal(t.log.terminal.at(-1), "\x1b]22;pointer\x1b\\")
    mouse(t, 35, 0, 0)
    t.screen.settle()
    assert.deepEqual(cells(), before)
    assert.equal(t.log.terminal.at(-1), "\x1b]22;default\x1b\\")
  }
})

test("an address in a terminal opens on a press, and a drag still selects", async () => {
  const t = start(110, 32, { config: { servers: [server] } })
  t.screen.press("ctrl+t")
  await tick()
  t.screen.settle()
  t.watched("terminal", { type: "snapshot", snapshot: { status: "running", history: "", cols: 40, rows: 20 } })
  t.watched("terminal", { type: "output", data: "漢 Local: http://localhost:5173/\r\nhttps://example.com/a/b/c/d/e/f/g/h/i/j/k/l/m/n\r\n" })
  await click(t, "http://localhost")
  await click(t, "/l/m/n")
  assert.equal(t.log.opened.length, 2, t.text())
  assert.match(t.log.opened[0] ?? "", /^http:\/\/[^/]+:5173\/$/)
  assert.equal(t.log.opened[1], "https://example.com/a/b/c/d/e/f/g/h/i/j/k/l/m/n")
  const [x, y] = find(t, "https://example")
  mouse(t, 0, x, y)
  mouse(t, 32, x + 4, y)
  mouse(t, 0, x + 4, y, true)
  assert.deepEqual(t.log.copied, ["https"])
  assert.equal(t.log.opened.length, 2)
  // A program that takes the mouse gets the press.
  t.watched("terminal", { type: "output", data: "\x1b[?1002h\x1b[?1006h" })
  await click(t, "http://localhost")
  assert.equal(t.log.opened.length, 2)
})
