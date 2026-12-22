// Builds one executable from the source and the Node that runs this: node scripts/sea.mjs <out>
// Windows ships this one. scriptc's runtime reads the Windows console with a call that waits for a
// character, so there the whole interface stops between keys. It also never sees the arrow keys:
// https://github.com/vercel-labs/scriptc/issues/5026
import { execFileSync } from "node:child_process"
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { dirname, join, resolve } from "node:path"
import { build } from "esbuild"
import { inject } from "postject"

const out = resolve(process.argv[2] ?? "dist/t3tui")
const work = mkdtempSync(join(tmpdir(), "t3tui-sea-"))
const main = join(work, "main.cjs")
const blob = join(work, "main.blob")
await build({ entryPoints: ["src/main.ts"], outfile: main, bundle: true, platform: "node", format: "cjs", target: "node24", minify: true, banner: { js: "process.env.T3TUI_ZONE ??= Intl.DateTimeFormat().resolvedOptions().timeZone;" }, logLevel: "warning" })
writeFileSync(join(work, "sea.json"), JSON.stringify({ main, output: blob, disableExperimentalSEAWarning: true, useCodeCache: true }))
execFileSync(process.execPath, ["--experimental-sea-config", join(work, "sea.json")], { stdio: "inherit" })
mkdirSync(dirname(out), { recursive: true })
copyFileSync(process.execPath, out)
if (process.env.SIGNTOOL) {
  // Node's own signature no longer fits the changed file.
  execFileSync(process.env.SIGNTOOL, ["remove", "/s", out], { stdio: "inherit" })
}
await inject(out, "NODE_SEA_BLOB", readFileSync(blob), { sentinelFuse: "NODE_SEA_FUSE_fce680ab2cc467b6e072b8b5df1996b2" })
rmSync(work, { recursive: true })
