// Draws docs/icon.svg at each size an app's icon needs, into tui/icon.blood: node scripts/icon.mjs <chrome>
import { execFileSync } from "node:child_process"
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"

const work = mkdtempSync(join(tmpdir(), "t3tui-icon-"))
const svg = readFileSync("docs/icon.svg", "utf8")
const sizes = [16, 32, 48, 64, 128, 256, 512]
const pictures = []
for (const size of sizes) {
  const page = join(work, "icon.html")
  const png = join(work, `${size}.png`)
  writeFileSync(page, `<style>body{margin:0}svg{display:block;width:${size}px;height:${size}px}</style>${svg}`)
  execFileSync(process.argv[2], ["--no-sandbox", "--hide-scrollbars", "--default-background-color=00000000", `--screenshot=${png}`, `--window-size=${size},${size}`, `file://${page}`], { stdio: "ignore" })
  pictures.push(`    "${readFileSync(png).toString("base64")}",
`)
}
writeFileSync(
  "tui/icon.blood",
  `/// docs/icon.svg as PNGs, by width. Made by scripts/icon.mjs.
namespace icon

pub const SIZES: [i64; ${sizes.length}] = [${sizes.join(", ")}]

/// The picture of each of those sizes, as base64.
pub const PNGS: [str; ${sizes.length}] = [
${pictures.join("")}]
`,
)
rmSync(work, { recursive: true })
