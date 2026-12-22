// Draws docs/icon.svg at each size an app's icon needs, into src/icon.ts: node scripts/icon.mjs <chrome>
import { execFileSync } from "node:child_process"
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"

const work = mkdtempSync(join(tmpdir(), "t3tui-icon-"))
const svg = readFileSync("docs/icon.svg", "utf8")
let out = "/** docs/icon.svg as PNGs, by width. Made by scripts/icon.mjs. */\nexport const ICONS: { size: number; png: string }[] = [\n"
for (const size of [16, 32, 48, 64, 128, 256, 512]) {
  const page = join(work, "icon.html")
  const png = join(work, `${size}.png`)
  writeFileSync(page, `<style>body{margin:0}svg{display:block;width:${size}px;height:${size}px}</style>${svg}`)
  execFileSync(process.argv[2], ["--no-sandbox", "--hide-scrollbars", "--default-background-color=00000000", `--screenshot=${png}`, `--window-size=${size},${size}`, `file://${page}`], { stdio: "ignore" })
  out += `  { size: ${size}, png: "${readFileSync(png).toString("base64")}" },\n`
}
writeFileSync("src/icon.ts", `${out}]\n`)
rmSync(work, { recursive: true })
