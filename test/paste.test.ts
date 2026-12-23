import assert from "node:assert/strict"
import { existsSync, mkdirSync, mkdtempSync, readFileSync, statSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { test } from "node:test"
import { clearShelf, droppedFiles, imageType, localPath, readClip } from "../src/clipboard.ts"
import { list, str } from "../src/json.ts"
import { at, mouse, snapshot, start, threadRow, tick } from "./demo.ts"

const home = mkdtempSync(join(tmpdir(), "t3tui-paste-"))
process.env.T3TUI_HOME = home

/** A PNG of one pixel. */
const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64")
const base64 = (value: string) => Buffer.from(value).toString("base64")
const image = { name: "image.png", mime: "image/png", image: true, bytes: PNG }

test("an empty paste, as Windows Terminal sends for an image, attaches the clipboard's image", async () => {
  const t = start()
  t.log.clip = { files: [image], text: "", problem: "" }
  t.session.answers.set("attachments.createUploadUrl", { attachmentId: "pending-1", relativeUrl: "/api/attachments/upload/x.y" })
  t.screen.type("Look at this")
  t.screen.input("\x1b[200~\x1b[201~")
  await tick()
  t.screen.press("ctrl+v")
  await tick()
  t.screen.settle()
  assert.match(t.text(), / image\.png 1 KB {2}× +(■■■■■ )?image-2\.png 1 KB {2}×/)
  t.screen.press("enter")
  await tick()
  await tick()
  assert.deepEqual(t.session.stored.map((entry) => [entry.path, entry.file.bytes.equals(PNG)]), [
    ["/api/attachments/upload/x.y", true],
    ["/api/attachments/upload/x.y", true],
  ])
  const sent = t.session.sent("message.dispatch")[0]
  assert.equal(str(sent, "text"), "Look at this")
  assert.deepEqual(list(sent, "attachments")[1], { type: "image", name: "image-2.png", mimeType: "image/png", sizeBytes: PNG.length, id: "pending-1" })
  assert.doesNotMatch(t.text(), /image\.png/)
})

test("an image alone can be sent, and comes back with the text when sending fails", async () => {
  const t = start()
  t.log.clip = { files: [image], text: "", problem: "" }
  t.screen.press("alt+v")
  await tick()
  t.session.refuse = "No room"
  t.screen.press("enter")
  await tick()
  await tick()
  t.screen.settle()
  assert.match(t.text(), /No room/)
  assert.match(t.text(), /image\.png 1 KB/)
  t.screen.press("backspace")
  assert.doesNotMatch(t.text(), /image\.png/)
})

test("a click takes a file out, and each thread keeps its own", async () => {
  const t = start(110, 32, { threads: [threadRow("a", "First"), threadRow("b", "Second")] })
  t.app.openThread("a")
  t.log.clip = { files: [image], text: "", problem: "" }
  t.screen.press("ctrl+v")
  // The clipboard answers after the person has moved on.
  t.app.openThread("b")
  await tick()
  t.screen.settle()
  assert.doesNotMatch(t.text(), /image\.png/)
  t.app.openThread("a")
  t.screen.settle()
  // On the image itself it opens, from a file only this person can read.
  const place = t.screen.find("image.png")
  t.screen.click(place?.x ?? 0, place?.y ?? 0)
  await tick()
  assert.match(t.text(), /image\.png/)
  assert.equal(t.log.opened.length, 1)
  const path = t.log.opened[0] ?? ""
  assert.match(path, /t3tui-\w+[\\/][0-9a-f]{8}-image\.png$/)
  assert.ok(readFileSync(path).equals(PNG))
  if (process.platform !== "win32") {
    assert.equal(statSync(path).mode & 0o777, 0o600)
  }
  t.screen.click(place?.x ?? 0, place?.y ?? 0)
  assert.deepEqual(t.log.opened, [path, path])
  clearShelf()
  assert.equal(existsSync(path), false)
  const cross = t.screen.find("×")
  t.screen.click(cross?.x ?? 0, cross?.y ?? 0)
  assert.doesNotMatch(t.text(), /image\.png/)
})

test("pasted text still lands as text, and the clipboard's says why it holds nothing", async () => {
  const t = start()
  t.screen.input("\x1b[200~two\nlines\x1b[201~")
  assert.equal(t.app.text(), "two\nlines")
  t.screen.press("home")
  t.log.clip = { files: [], text: "and ", problem: "" }
  t.screen.press("ctrl+v")
  await tick()
  assert.equal(t.app.text(), "two\nand lines")
  t.log.clip = { files: [], text: "", problem: "Install xclip to paste images." }
  t.screen.press("ctrl+v")
  await tick()
  t.screen.settle()
  assert.match(t.text(), /Install xclip/)
})

/** Files to drop, with names that terminals have to quote. */
function drops(): { folder: string; shot: string; notes: string; plain: string } {
  const folder = join(home, "my folder")
  mkdirSync(folder, { recursive: true })
  const paths = { folder, shot: join(folder, "a shot.png"), notes: join(folder, "it's (new) notes.txt"), plain: join(home, "plain.csv") }
  writeFileSync(paths.shot, PNG)
  writeFileSync(paths.notes, "hi")
  writeFileSync(paths.plain, "a,b")
  return paths
}
const names = (pasted: string) => droppedFiles(pasted)?.files.map((file) => file.name) ?? null
const paste = (text: string) => `\x1b[200~${text}\x1b[201~`

test("files dropped on the terminal are attached, however it writes their paths", () => {
  const { shot, notes, plain } = drops()
  const all = ["a shot.png", "it's (new) notes.txt", "plain.csv"]
  const link = (path: string) => `file://${process.platform === "win32" ? "/" : ""}${encodeURI(path.replaceAll("\\", "/"))}`
  // Alacritty: as they are, one at a time, with a space after.
  assert.deepEqual([shot, notes, plain].map((path) => names(`${path} `)), all.map((name) => [name]))
  // Windows Terminal, and Windows itself.
  assert.deepEqual(names(`"${shot}" "${notes}" ${plain}`), all)
  // Kitty: links, on lines of their own.
  assert.deepEqual(names([shot, notes, plain].map(link).join("\n")), all)
  if (process.platform !== "win32") {
    // Ghostty and the Mac's own.
    const escape = (path: string) => path.replace(/[\\ ()'"]/g, "\\$&")
    assert.deepEqual(names([shot, notes, plain].map(escape).join(" ")), all)
    assert.deepEqual(names(`${escape(notes)}\n${escape(plain)}\n`), all.slice(1))
    // GNOME, KDE, and VS Code.
    const quote = (path: string) => `'${path.replaceAll("'", "'\\''")}'`
    assert.deepEqual(names(`${[shot, notes, plain].map(quote).join(" ")} `), all)
    assert.equal(localPath("/tmp/a\\ shot.png"), "/tmp/a shot.png")
    assert.equal(localPath("file:///tmp/a%20shot.png"), "/tmp/a shot.png")
  }
})

test("what only looks like a drop stays text", () => {
  const { folder, shot, plain } = drops()
  assert.equal(names(folder), null)
  assert.equal(names("/no/such.png"), null)
  assert.equal(names("/init"), null)
  assert.equal(names("plain.csv"), null)
  assert.equal(names(`see ${plain}`), null)
  assert.equal(names(`${plain} is wrong`), null)
  assert.equal(names(`${plain}\nit's wrong`), null)
  assert.equal(names(""), null)
  // A folder among files does not keep the files out.
  const clip = droppedFiles(`"${folder}" "${shot}"`)
  assert.deepEqual(clip?.files.map((file) => file.name), ["a shot.png"])
  assert.match(clip?.problem ?? "", /my folder is a folder/)
})

test("a drop goes on the message, and ctrl+z writes the path instead", () => {
  const { shot, plain } = drops()
  const t = start()
  t.screen.type("Read ")
  t.screen.input(paste(`${plain} `))
  assert.match(t.text(), /plain\.csv 1 KB/)
  assert.match(t.text(), /ctrl\+z for its path/)
  assert.equal(t.app.text(), "Read ")
  t.screen.press("ctrl+z")
  assert.deepEqual(t.app.files(), [])
  assert.equal(t.app.text(), `Read ${plain}`)
  // Once only.
  t.screen.press("ctrl+z")
  assert.equal(t.app.text(), `Read ${plain}`)
  // An image needs no such word: it is seldom its path that is meant.
  t.screen.input(paste(`"${shot}"`))
  assert.match(t.text(), /a shot\.png 1 KB/)
  assert.doesNotMatch(t.text(), /ctrl\+z for/)
})

test("a drop reaches the message from the sidebar", () => {
  const { plain } = drops()
  const t = start(110, 32, { threads: [threadRow("a", "First"), threadRow("b", "Second")] })
  t.app.openThread("a")
  t.app.sidebarFocus = true
  t.screen.input(paste(plain))
  assert.deepEqual(t.app.files().map((file) => file.name), ["plain.csv"])
  assert.equal(t.app.sidebarFocus, false)
})

test("a path that the terminal types is a drop too, and one typed by hand is not", async () => {
  const { plain } = drops()
  const pause = () => new Promise((resolve) => setTimeout(resolve, 90))
  const t = start()
  t.screen.type("Read this: ")
  await pause()
  t.screen.input(plain.slice(0, 9))
  t.screen.input(plain.slice(9))
  await pause()
  assert.equal(t.app.text(), "Read this: ")
  assert.deepEqual(t.app.files().map((file) => file.name), ["plain.csv"])
  t.screen.input(plain.slice(0, -1))
  await pause()
  t.screen.input(plain.slice(-1))
  await pause()
  assert.equal(t.app.text(), `Read this: ${plain}`)
  assert.equal(t.app.files().length, 1)
})

test("a message takes a hundred files", () => {
  const { plain } = drops()
  const t = start()
  t.screen.input(paste(Array.from({ length: 101 }, () => `"${plain}"`).join(" ")))
  assert.equal(t.app.files().length, 100)
  assert.match(t.text(), /100 files with one message/)
})

test("reads what the clipboard scripts print", () => {
  const clip = readClip(`name ${base64("über.txt")}\r\nfile ${base64("hi")}\r\nimage ${PNG.toString("base64")}\r\n`)
  assert.deepEqual(clip.files.map((file) => [file.name, file.mime, file.image]), [
    ["über.txt", "application/octet-stream", false],
    ["image.png", "image/png", true],
  ])
  assert.match(readClip(`name ${base64("src")}\nfolder\n`).problem, /src is a folder/)
  assert.equal(readClip(`text ${base64("a\r\nb")}\n`).text, "a\nb")
  assert.equal(imageType(Buffer.from("RIFF....WEBPVP8 ")), "image/webp")
  assert.equal(imageType(Buffer.from([0xff, 0xd8, 0xff, 0xe0])), "image/jpeg")
})

test("a drag selects in the composer, and ctrl+c copies it without clearing", () => {
  const t = start()
  t.screen.type("rename the old handler")
  const place = t.screen.find("old handler")
  const { x, y } = place ?? { x: 0, y: 0 }
  mouse(t, 0, x, y)
  mouse(t, 32, x + 2, y)
  mouse(t, 32, x + 3, y)
  mouse(t, 0, x + 3, y, true)
  assert.equal(t.app.editor.selected(), "old")
  t.screen.press("ctrl+c")
  assert.deepEqual(t.log.copied, ["old"])
  assert.equal(t.app.text(), "rename the old handler")
  t.screen.type("new")
  assert.equal(t.app.text(), "rename the new handler")
  // Past the end of the field, the drag takes the rest.
  mouse(t, 0, x, y)
  mouse(t, 32, x + 60, y + 3)
  mouse(t, 0, x + 60, y + 3, true)
  assert.equal(t.app.editor.selected(), "new handler")
  t.screen.press("ctrl+x")
  assert.equal(t.app.text(), "rename the ")
  assert.deepEqual(t.log.copied, ["old", "new handler"])
})

test("two clicks choose a word, and three a line", () => {
  const t = start()
  t.screen.input("\x1b[200~first line\nsecond line\x1b[201~")
  const place = t.screen.find("second")
  const { x, y } = place ?? { x: 0, y: 0 }
  t.screen.click(x + 2, y)
  t.screen.click(x + 2, y)
  assert.equal(t.app.editor.selected(), "second")
  t.screen.click(x + 2, y)
  assert.equal(t.app.editor.selected(), "second line")
  t.screen.press("escape")
  assert.equal(t.app.editor.selected(), "")
})

test("shift and the arrows select, and scroll when nothing is written", () => {
  const t = start()
  t.screen.input("\x1b[200~one two\nthree\x1b[201~")
  t.screen.press("shift+left")
  t.screen.press("shift+left")
  assert.equal(t.app.editor.selected(), "ee")
  t.screen.press("shift+up")
  assert.equal(t.app.editor.selected(), " two\nthree")
  t.screen.press("left")
  assert.equal(t.app.editor.selected(), "")
  assert.equal(t.app.editor.cursor, 3)
  t.screen.press("alt+a")
  t.screen.press("backspace")
  assert.equal(t.app.text(), "")
})

test("working threads fold away at the bottom, and come back when they are done", () => {
  const busy = threadRow("b", "Busy one", { status: "running", latestUserMessageAt: at(1) })
  const t = start(110, 32, { threads: [threadRow("a", "First"), threadRow("c", "Third"), busy, threadRow("d", "Old", { settledOverride: "settled" })] })
  t.app.openThread("a")
  t.screen.settle()
  const rows = () => t.screen.screen().map((line) => line.slice(0, 32).trimEnd())
  const folded = rows()
  assert.match(folded[29] ?? "", /▸ Settled 1/)
  assert.match(folded[27] ?? "", /▸ Working 1/)
  assert.ok(!folded.some((line) => line.includes("Busy one")))
  // A row between threads.
  const first = folded.findIndex((line) => line.includes("First"))
  const third = folded.findIndex((line) => line.includes("Third"))
  assert.equal(Math.abs(first - third), 3)

  const place = t.screen.find("Working 1")
  t.screen.click(place?.x ?? 0, place?.y ?? 0)
  assert.ok(rows().some((line) => line.includes("Busy one")))
  assert.deepEqual(t.app.config.open, ["working"])
  t.screen.click(place?.x ?? 0, (t.screen.find("Working 1")?.y ?? 0))
  assert.ok(!rows().some((line) => line.includes("Busy one")))

  // The open thread shows even while its section is folded.
  t.app.openThread("b")
  t.screen.settle()
  assert.ok(rows().findIndex((line) => line.includes("Busy one")) > rows().findIndex((line) => line.includes("Working 1")))

  t.session.shell.apply({ kind: "thread.updated", thread: { ...busy, status: "completed" } })
  const row = t.session.shell.threads.get("b")
  const now = Date.now()
  assert.equal(row?.section(now), "working")
  assert.equal(row?.section(now + 3000), "active")
  t.stream(snapshot("b", []))
})

test("the button that removes an image takes in the space on both its sides, and nothing of the image", async () => {
  for (const [from, removed] of [[-2, false], [-1, true], [0, true], [1, true], [2, false]] as const) {
    const t = start()
    t.log.clip = { files: [{ name: "image.png", mime: "image/png", image: true, bytes: PNG }], text: "", problem: "" }
    t.screen.press("ctrl+v")
    await tick()
    t.screen.settle()
    const cross = t.screen.find("×")
    assert.ok(cross)
    // All three light up together.
    mouse(t, 35, cross.x + from, cross.y)
    t.screen.settle()
    const lit = t.app.hitAt(cross.x + from, cross.y)
    assert.equal(lit?.tip === "Take it off the message" && lit.columns === 3 && lit.x === cross.x - 1, removed)
    t.screen.click(cross.x + from, cross.y)
    assert.equal(t.app.files().length, removed ? 0 : 1)
  }
})
