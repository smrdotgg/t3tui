// Makes the video at the top of the website: node video/render.ts
//   FFMPEG=…    an ffmpeg with libaom-av1 and libx264 (default: the one on the PATH)
//   CHROMIUM=…  a browser to draw with (default: the one Playwright installed)
//   STILLS=ms,… only draws the screens at these times, as PNGs
import { execFileSync } from "node:child_process"
import { mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs"
import { fileURLToPath } from "node:url"
import { chromium } from "playwright-core"
import { COLUMNS, play, ROWS, type Shot } from "./scene.ts"

const here = (path: string) => fileURLToPath(new URL(path, import.meta.url))
const ffmpeg = process.env["FFMPEG"] ?? "ffmpeg"
const work = process.env["WORK"] ?? here("../.video")
rmSync(work, { recursive: true, force: true })
mkdirSync(work, { recursive: true })

// Geist Mono is 0.6 em wide, so at 30 px a cell is a whole 18. The page shows it at half this size,
// and both sides are whole blocks of 16 for the encoders.
const CELL = { width: 18, height: 38, font: 30, base: 28 }
const WIDTH = 2576
const HEIGHT = 1360

const { shots, length, marks } = await play()
console.log(`${shots.length} screens in ${(length / 1000).toFixed(1)} s`, marks)

const browser = await chromium.launch(process.env["CHROMIUM"] ? { executablePath: process.env["CHROMIUM"] } : {})
const page = await browser.newPage({ viewport: { width: WIDTH, height: HEIGHT }, deviceScaleFactor: 1 })
const font = (name: string) => readFileSync(here(`../node_modules/geist/dist/fonts/geist-mono/${name}`)).toString("base64")
await page.setContent(`<style>
@font-face { font-family: G; font-weight: 100 900; src: url(data:font/woff2;base64,${font("GeistMono-Variable.woff2")}) }
@font-face { font-family: G; font-weight: 100 900; font-style: italic; src: url(data:font/woff2;base64,${font("GeistMono-Italic[wght].woff2")}) }
body { margin: 0; background: #000 } canvas { display: block }
</style><canvas width=${WIDTH} height=${HEIGHT}></canvas>`)
await page.evaluate(async () => {
  await Promise.all(["400 30px G", "700 30px G", "italic 400 30px G"].map((face) => document.fonts.load(face)))
})
const drawer = readFileSync(here("./draw.js"), "utf8")
await page.addScriptTag({ content: drawer })
await page.evaluate((setup) => (window as any).setup(setup), { CELL, WIDTH, HEIGHT, COLUMNS, ROWS })

const draw = async (shot: Shot, path: string) => {
  const url = await page.evaluate((what) => (window as any).draw(what), shot as any)
  writeFileSync(path, Buffer.from(url.slice(url.indexOf(",") + 1), "base64"))
}
const missing = () => page.evaluate(() => [...(window as any).missing].join(" "))

if (process.env["STILLS"]) {
  for (const time of process.env["STILLS"].split(",").map(Number)) {
    const shot = shots.findLast((item) => item.at <= time) ?? shots[0]
    if (shot) {
      await draw(shot, `${work}/still-${time}.png`)
    }
  }
  console.log("not in Geist Mono:", await missing())
  await browser.close()
  process.exit(0)
}
// It starts where the answer is on screen, so that the first thing to see is worth seeing.
const from = shots.findIndex((shot) => shot.at >= (marks["done"] ?? 0))
const turned = [...shots.slice(from), ...shots.slice(0, from)]
const ends = turned.map((shot, index) => turned[index + 1]?.at ?? (turned[0]?.at ?? 0))
const list = ["ffconcat version 1.0"]
for (const [index, shot] of turned.entries()) {
  const path = `${work}/${String(index).padStart(4, "0")}.png`
  await draw(shot, path)
  const lasts = ((ends[index] ?? 0) - shot.at + length) % length || length
  list.push(`file '${path}'`, `duration ${lasts / 1000}`)
}
// The last one again: without it, ffmpeg does not know how long the last one stays.
list.push(`file '${work}/${String(turned.length - 1).padStart(4, "0")}.png'`)
writeFileSync(`${work}/list.txt`, `${list.join("\n")}\n`)
const lost = await missing()
await browser.close()
if (lost !== "") {
  throw new Error(`Not in Geist Mono, and not drawn: ${lost}`)
}

// A frame is stored only when the screen changes. Each lasts until the next one, however long that is.
const encode = (out: string, ...options: string[]) => {
  const input = ["-f", "concat", "-safe", "0", "-i", `${work}/list.txt`, "-t", String(length / 1000), "-fps_mode", "vfr", "-enc_time_base", "1:1000", "-video_track_timescale", "1000"]
  const color = ["-vf", "scale=out_color_matrix=bt709:out_range=tv,format=yuv420p", "-color_primaries", "bt709", "-color_trc", "bt709", "-colorspace", "bt709", "-color_range", "tv"]
  execFileSync(ffmpeg, ["-y", "-v", "error", ...input, ...color, "-an", ...options, "-movflags", "+faststart", here(`../src/video/${out}`)], { stdio: "inherit" })
  console.log(out, `${Math.round(statSync(here(`../src/video/${out}`)).size / 1024)} KB`)
}
mkdirSync(here("../src/video"), { recursive: true })
// AV1 has tools for screens: small palettes, and copying a letter from elsewhere in the same frame.
encode("demo.av1.mp4", "-c:v", "libaom-av1", "-crf", process.env["AV1_CRF"] ?? "20", "-b:v", "0", "-cpu-used", "3", "-row-mt", "1", "-tiles", "2x1", "-g", "9999", "-aom-params", "tune-content=screen:enable-palette=1:enable-intrabc=1")
// For browsers without AV1, such as Safari on older Macs and iPhones.
encode("demo.h264.mp4", "-c:v", "libx264", "-crf", process.env["H264_CRF"] ?? "18", "-preset", "veryslow", "-tune", "animation", "-level", "5.1", "-g", "9999")
execFileSync(ffmpeg, ["-y", "-v", "error", "-i", `${work}/0000.png`, "-c:v", "libwebp", "-lossless", "1", "-compression_level", "6", here("../src/video/poster.webp")], { stdio: "inherit" })
console.log("poster.webp", `${Math.round(statSync(here("../src/video/poster.webp")).size / 1024)} KB`)
