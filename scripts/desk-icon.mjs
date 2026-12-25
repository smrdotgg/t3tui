// Draws desktop/pack/icons/t3desk.svg at each size an app's icon needs: node scripts/desk-icon.mjs <chrome>
import { execFileSync } from "node:child_process"
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"

const folder = "desktop/pack/icons"
const work = mkdtempSync(join(tmpdir(), "t3desk-icon-"))
const svg = readFileSync(join(folder, "t3desk.svg"), "utf8")

/** The icon as a PNG of `size` pixels, with `edge` of them left free at each side. */
function draw(size, edge = 0) {
  const page = join(work, "icon.html")
  const png = join(work, "icon.png")
  const own = size - 2 * edge
  writeFileSync(page, `<style>body{margin:0}svg{display:block;margin:${edge}px;width:${own}px;height:${own}px}</style>${svg}`)
  execFileSync(process.argv[2], ["--no-sandbox", "--hide-scrollbars", "--default-background-color=00000000", `--screenshot=${png}`, `--window-size=${size},${size}`, `file://${page}`], { stdio: "ignore" })
  return readFileSync(png)
}

const pictures = new Map([16, 24, 32, 48, 64, 128, 256, 512].map((size) => [size, draw(size)]))
for (const [size, png] of pictures) writeFileSync(join(folder, `t3desk-${size}.png`), png)

// Windows: a table of the pictures, and then those.
const small = [...pictures].filter(([size]) => size <= 256)
const head = Buffer.alloc(6 + 16 * small.length)
head.writeUInt16LE(1, 2)
head.writeUInt16LE(small.length, 4)
let at = head.length
small.forEach(([size, png], index) => {
  const row = 6 + 16 * index
  head[row] = head[row + 1] = size % 256
  head.writeUInt16LE(1, row + 4)
  head.writeUInt16LE(32, row + 6)
  head.writeUInt32LE(png.length, row + 8)
  head.writeUInt32LE(at, row + 12)
  at += png.length
})
writeFileSync(join(folder, "t3desk.ico"), Buffer.concat([head, ...small.map(([, png]) => png)]))

// macOS: icons there leave a tenth of the picture free at each side.
const mac = [["ic11", 32], ["ic12", 64], ["ic07", 128], ["ic13", 256], ["ic08", 256], ["ic14", 512], ["ic09", 512], ["ic10", 1024]]
const parts = mac.map(([name, size]) => {
  const png = draw(size, Math.round(size * 0.07))
  const start = Buffer.alloc(8)
  start.write(name, "latin1")
  start.writeUInt32BE(png.length + 8, 4)
  return Buffer.concat([start, png])
})
const all = Buffer.concat(parts)
const start = Buffer.alloc(8)
start.write("icns", "latin1")
start.writeUInt32BE(all.length + 8, 4)
writeFileSync(join(folder, "t3desk.icns"), Buffer.concat([start, all]))
rmSync(work, { recursive: true })
