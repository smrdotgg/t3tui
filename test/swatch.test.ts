import assert from "node:assert/strict"
import { mkdtempSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { test } from "node:test"
import { deflateSync } from "node:zlib"
import { swatchesOf } from "../src/swatch.ts"
import { get, str } from "../src/json.ts"
import { item, mouse, snapshot, start, tick } from "./demo.ts"

process.env.T3TUI_HOME = mkdtempSync(join(tmpdir(), "t3tui-swatch-"))

/** Four stripes on a dark ground, 144 by 32. */
const FILES = {
  jpeg: "/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAA0JCgsKCA0LCgsODg0PEyAVExISEyccHhcgLikxMC4pLSwzOko+MzZGNywtQFdBRkxOUlNSMj5aYVpQYEpRUk//2wBDAQ4ODhMREyYVFSZPNS01T09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT0//wAARCAAgAJADASIAAhEBAxEB/8QAHwAAAQUBAQEBAQEAAAAAAAAAAAECAwQFBgcICQoL/8QAtRAAAgEDAwIEAwUFBAQAAAF9AQIDAAQRBRIhMUEGE1FhByJxFDKBkaEII0KxwRVS0fAkM2JyggkKFhcYGRolJicoKSo0NTY3ODk6Q0RFRkdISUpTVFVWV1hZWmNkZWZnaGlqc3R1dnd4eXqDhIWGh4iJipKTlJWWl5iZmqKjpKWmp6ipqrKztLW2t7i5usLDxMXGx8jJytLT1NXW19jZ2uHi4+Tl5ufo6erx8vP09fb3+Pn6/8QAHwEAAwEBAQEBAQEBAQAAAAAAAAECAwQFBgcICQoL/8QAtREAAgECBAQDBAcFBAQAAQJ3AAECAxEEBSExBhJBUQdhcRMiMoEIFEKRobHBCSMzUvAVYnLRChYkNOEl8RcYGRomJygpKjU2Nzg5OkNERUZHSElKU1RVVldYWVpjZGVmZ2hpanN0dXZ3eHl6goOEhYaHiImKkpOUlZaXmJmaoqOkpaanqKmqsrO0tba3uLm6wsPExcbHyMnK0tPU1dbX2Nna4uPk5ebn6Onq8vP09fb3+Pn6/9oADAMBAAIRAxEAPwDz+iiiqJPT6KKK4z6Y8wooorsPmT2KiiivEMjx2iiivbNT1aiiivZOA8pooorxjvPouiiipKPnSiiiqJCiiigD0+iiiuM+mPMKKKK7D5k9iooorxDI8dooor2zU9Wooor2TgPKaKKK8Y7z6LoooqSj50oooqiT/9k=",
  progressive: "/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAA0JCgsKCA0LCgsODg0PEyAVExISEyccHhcgLikxMC4pLSwzOko+MzZGNywtQFdBRkxOUlNSMj5aYVpQYEpRUk//2wBDAQ4ODhMREyYVFSZPNS01T09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT0//wgARCAAgAJADASIAAhEBAxEB/8QAFgABAQEAAAAAAAAAAAAAAAAAAAYH/8QAGQEAAgMBAAAAAAAAAAAAAAAAAQQCAwUA/9oADAMBAAIQAxAAAAGfBFOKdOYF2ZYhGEcHp1YcXlAmxooBzoEB3U4p05gXZliEYRwenVhxeUCbGigHOgR//8QAFBABAAAAAAAAAAAAAAAAAAAAYP/aAAgBAQABBQIR/8QAFBEBAAAAAAAAAAAAAAAAAAAAQP/aAAgBAwEBPwEX/8QAFBEBAAAAAAAAAAAAAAAAAAAAQP/aAAgBAgEBPwEX/8QAFBABAAAAAAAAAAAAAAAAAAAAYP/aAAgBAQAGPwIR/8QAFBABAAAAAAAAAAAAAAAAAAAAYP/aAAgBAQABPyER/9oADAMBAAIAAwAAABADwAMAMDwADwAMAMDwD//EABQRAQAAAAAAAAAAAAAAAAAAAED/2gAIAQMBAT8QF//EABQRAQAAAAAAAAAAAAAAAAAAAED/2gAIAQIBAT8QF//EABQQAQAAAAAAAAAAAAAAAAAAAGD/2gAIAQEAAT8QEf/Z",
  restarts: "/9j/4AAQSkZJRgABAQAAAAAAAAD/2wBDAA0JCgsKCA0LCgsODg0PEyAVExISEyccHhcgLikxMC4pLSwzOko+MzZGNywtQFdBRkxOUlNSMj5aYVpQYEpRUk//2wBDAQ4ODhMREyYVFSZPNS01T09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT0//wAARCAAgAJADASIAAhEBAxEB/8QAFgABAQEAAAAAAAAAAAAAAAAAAAcI/8QAFBABAAAAAAAAAAAAAAAAAAAAAP/EABkBAAMBAQEAAAAAAAAAAAAAAAIEBQMGAP/EABQRAQAAAAAAAAAAAAAAAAAAAAD/2gAMAwEAAhEDEQA/AJ+AIKngE3TJgAccysQCIyR0BbaqsAskEpARj7RYARM6ACCAPPKeATdMmABxzKxAIjJHQFtqqwCyQSkBGPtFgBEzoAIL/9k=",
  gif: "R0lGODdhkAAgAIIAAPr6+qXQanqn9/BxeBQYHwAAAAAAAAAAACwAAAAAkAAgAEAI/wAJCBxIsCCBAQgTKlw4wKDDgQEiSpxIMcDDhwIyatzIUcBFhwBCihxJEsDHkycZqkyIkmDFlxJbDuxIU6NMgSVzirzJ8+BKlTxhwuRZsyZPnTp73vwJ9KbQl0SLdjyKtKRSmUwZBn1KMarUjVSrjrzaMuvCrVxj3vzKMazYkGRRmlWINq3FtWxt3nw7Nu7HuSyd2o3oNa/bt37/Am4oeHBhtofFJr64mLHMwYTx5vW4ly/cyQ4r1037+GvkqqBDLx7NtbTU00hTGxTd2K7rorCTyiZI+zLm20Y7e97Ne3Vt0poNC+dLfGDvlpjvytycMXfO5gKfo4wOnKZ1q9i1n5bknhzycsThjft2XN70ecnpAbN+2n3qe9Tx584XWr/t/dj5mbXfUO299p9uzYn3EXnTUfcdSdj5JN9xrRWI24HXBZjVgFBZGJxMnn2WoHrQ/eahdxiCN+KE69l2on0ghhihghcx2BJ1nMU4nIZMcVhRf2ClCCGPP/nY1Yv+6cgckSsZORGQeimJ3or6UUgfkkFKCZ9MAQEAOw==",
  interlaced: "iVBORw0KGgoAAAANSUhEUgAAAJAAAAAgBAMAAAF4pdxoAAAAD1BMVEUUGB/wcXil0Gp6p/f6+vomvO9HAAAAUklEQVRIx+2MsQ3AMBACb4Vf4Vf4Fbz/TBGRSOPOchXRITgOimZYcClRBd0wA+tt/lepVK1Bk0bNAj4kUKBAlyGDhn3wyUefLdgkEUUUUUTnogcSFaoBdRX7FwAAAABJRU5ErkJggg==",
}
const STRIPES = [0x14181f, 0xf07178, 0xa5d06a, 0x7aa7f7, 0xfafafa]

const near = (one: number, other: number, by: number) => [16, 8, 0].every((shift) => Math.abs(((one >> shift) & 255) - ((other >> shift) & 255)) <= by)

function chunk(name: string, data: Buffer): Buffer {
  const length = Buffer.alloc(4)
  length.writeUInt32BE(data.length)
  return Buffer.concat([length, Buffer.from(name, "latin1"), data, Buffer.alloc(4)])
}
/** A PNG whose rows are written with each of the five filters in turn. */
function png(columns: number, rows: number, pixel: (x: number, y: number) => number[]): Buffer {
  const size = pixel(0, 0).length
  const header = Buffer.alloc(13)
  header.writeUInt32BE(columns, 0)
  header.writeUInt32BE(rows, 4)
  header[8] = 8
  header[9] = size === 4 ? 6 : 2
  const lines: Buffer[] = []
  let above = Buffer.alloc(columns * size)
  for (let y = 0; y < rows; y++) {
    const plain = Buffer.from(Array.from({ length: columns }, (_, x) => pixel(x, y)).flat())
    const line = Buffer.alloc(1 + plain.length)
    line[0] = y % 5
    plain.forEach((value, at) => {
      const a = plain[at - size] ?? 0
      const b = above[at] ?? 0
      const c = at >= size ? (above[at - size] ?? 0) : 0
      const guess = a + b - c
      const paeth = Math.abs(guess - a) <= Math.abs(guess - b) && Math.abs(guess - a) <= Math.abs(guess - c) ? a : Math.abs(guess - b) <= Math.abs(guess - c) ? b : c
      line[at + 1] = (value - [0, a, b, (a + b) >> 1, paeth][y % 5]!) & 255
    })
    lines.push(line)
    above = plain
  }
  return Buffer.concat([Buffer.from("\x89PNG\r\n\x1a\n", "latin1"), chunk("IHDR", header), chunk("IDAT", deflateSync(Buffer.concat(lines))), chunk("IEND", Buffer.alloc(0))])
}
const rgb = (color: number) => [color >> 16, (color >> 8) & 255, color & 255]
const striped = png(300, 40, (x) => rgb(STRIPES[Math.floor(x / 60)] ?? 0))

test("reads five colors of an image, whatever it is kept as", async () => {
  assert.deepEqual([...(await swatchesOf(striped))].sort(), [...STRIPES].sort())
  for (const [name, file] of Object.entries(FILES)) {
    const got = await swatchesOf(Buffer.from(file, "base64"))
    assert.equal(got.length, 5, name)
    for (const color of STRIPES) {
      assert.ok(got.some((one) => near(one, color, 12)), `${name} has no ${color.toString(16)}: ${got.map((one) => one.toString(16)).join(" ")}`)
    }
  }
})

test("a small part in a color of its own counts, and one that is clear does not", async () => {
  const got = await swatchesOf(png(200, 200, (x, y) => (y < 20 ? [255, 0, 255, 0] : x > 180 && y > 180 ? [0, 200, 80, 255] : [250 - (x % 3), 250, 250, 255])))
  assert.ok(got.some((one) => near(one, 0x00c850, 2)))
  assert.ok(!got.some((one) => near(one, 0xff00ff, 40)))
  assert.deepEqual(await swatchesOf(png(20, 20, () => [9, 9, 9])), [0x090909, 0x090909, 0x090909, 0x090909, 0x090909])
})

test("a broken image, or one of another kind, does no harm", async () => {
  for (const file of [striped, ...Object.values(FILES).map((file) => Buffer.from(file, "base64"))]) {
    for (let cut = 0; cut < file.length; cut += Math.ceil(file.length / 40)) {
      await swatchesOf(file.subarray(0, cut))
      const wrong = Buffer.from(file)
      wrong[cut] = (wrong[cut] ?? 0) ^ 0xff
      await swatchesOf(wrong)
    }
  }
  assert.deepEqual(await swatchesOf(Buffer.from("RIFF\0\0\0\0WEBPVP8 ", "latin1")), [])
  assert.deepEqual(await swatchesOf(Buffer.alloc(0)), [])
})

test("an image has its colors before its name, in the composer and once it is sent", async () => {
  const t = start(110, 32, { colors: "truecolor" })
  t.screen.input("\x1b]11;rgb:16/17/1b\x1b\\")
  const colorsAt = (value: string) => {
    const place = t.screen.find(value)
    assert.ok(place, t.text())
    return Array.from({ length: 5 }, (_, index) => JSON.stringify(t.screen.cell(place.x - 6 + index, place.y)))
  }
  t.log.clip = { files: [{ name: "image.png", mime: "image/png", image: true, bytes: striped }, { name: "notes.txt", mime: "text/plain", image: false, bytes: Buffer.from("hi") }], text: "", problem: "" }
  t.screen.press("ctrl+v")
  await tick(50)
  t.screen.settle()
  assert.match(t.text(), /■■■■■ image\.png \d+ KB {2}× +notes\.txt/)
  const seen = colorsAt("image.png")
  // One pill, and a × that lights up by itself, with the space on both its sides.
  const pill = t.screen.find("image.png") ?? { x: 0, y: 0 }
  const cross = t.screen.find("×") ?? { x: 0, y: 0 }
  const backs = () => [pill.x - 7, pill.x - 3, pill.x, cross.x - 2, cross.x - 1, cross.x, cross.x + 1].map((x) => t.screen.cell(x, pill.y).bg)
  const [rest] = backs()
  assert.notEqual(rest, undefined)
  assert.equal(new Set(backs()).size, 1)
  mouse(t, 35, cross.x, cross.y)
  t.screen.settle()
  assert.deepEqual(backs().map((back) => back === rest), [true, true, true, true, false, false, false])
  mouse(t, 35, pill.x, pill.y)
  t.screen.settle()
  assert.deepEqual(backs().map((back) => back === rest), [false, false, false, false, true, true, true])
  assert.equal(new Set(seen).size, 5)
  assert.match(seen.join(), /#f07178/)
  t.session.answers.set("attachments.createUploadUrl", { attachmentId: "a-1", relativeUrl: "/up" })
  t.screen.press("enter")
  await tick(20)
  // Its own come with it, and those of an image sent from elsewhere are read when it is in view.
  t.session.images = striped
  t.session.answers.set("assets.createUrl", { relativeUrl: "/api/assets/x/other.png" })
  t.stream(snapshot("t1", [item("user_message", { text: "See", createdBy: "user", attachments: [{ type: "image", id: "a-1", name: "mine.png" }, { type: "image", id: "a-2", name: "other.png" }, { type: "file", id: "a-3", name: "notes.txt" }] })]))
  assert.match(t.text(), /■■■■■ mine\.png/)
  await tick(50)
  t.screen.settle()
  assert.match(t.text(), /■■■■■ other\.png/)
  assert.match(t.text(), /\+ notes\.txt/)
  assert.doesNotMatch(t.text(), /mine\.png.*×/)
  t.screen.click((t.screen.find("mine.png") ?? pill).x, (t.screen.find("mine.png") ?? pill).y)
  await tick(20)
  assert.match(t.log.opened[0] ?? "", /-mine\.png$/)
  assert.match(colorsAt("other.png").join(), /#a5d06a/)
  assert.deepEqual(t.session.calls.filter((call) => call.tag === "assets.createUrl").map((call) => str(get(call.payload, "resource"), "attachmentId")), ["a-2", "a-1"])
})

test("an image that cannot be fetched keeps its plain name, and is not asked for again", async () => {
  const t = start()
  t.session.images = null
  t.session.answers.set("assets.createUrl", { relativeUrl: "/api/assets/x/other.png" })
  t.stream(snapshot("t1", [item("user_message", { text: "See", createdBy: "user", attachments: [{ type: "image", id: "a-2", name: "other.png" }] })]))
  for (let round = 0; round < 3; round++) {
    await tick(5)
    t.screen.frame.redraw()
    t.screen.settle()
  }
  assert.match(t.text(), /┃ {2}other\.png/)
  assert.equal(t.session.calls.filter((call) => call.tag === "assets.createUrl").length, 1)
})
