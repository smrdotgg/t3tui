// Gathers what draws the app's own window: node scripts/window.mjs <windows|macos> <out>
// It is Alacritty's release with t3tui's name and icon. On a Mac this needs macOS, for its tools.
import { execFileSync } from "node:child_process"
import { createHash } from "node:crypto"
import { chmodSync, copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { Data, NtExecutable, NtExecutableResource, Resource } from "resedit"

const [system, out] = process.argv.slice(2)
const source = (path) => readFileSync(new URL(`../${path}.blood`, import.meta.url), "utf8")
const VERSION = /VERSION: str = "(.*)"/.exec(source("core/version"))[1]
const work = mkdtempSync(join(tmpdir(), "t3tui-window-"))
const ALACRITTY = "https://github.com/alacritty/alacritty/releases/download/v0.17.0"
const CONPTY = "1.24.261001001"

async function download(url, sha256) {
  const response = await fetch(url)
  if (!response.ok) {
    throw new Error(`${url}: ${response.status}`)
  }
  const bytes = Buffer.from(await response.arrayBuffer())
  const found = createHash("sha256").update(bytes).digest("hex")
  if (found !== sha256) {
    throw new Error(`${url} is not what it was: ${found}`)
  }
  return bytes
}

/** A Windows icon: a table of sizes, and then a PNG for each. */
function ico() {
  const pictures = [...source("tui/icon").matchAll(/^ +"(iVBOR[^"]+)"/gm)].map((found) => Buffer.from(found[1], "base64"))
  // The width that a PNG says it has. Windows has no use for the largest.
  const all = pictures.map((bytes) => ({ size: bytes.readUInt32BE(16), bytes })).filter((icon) => icon.size <= 256)
  const head = Buffer.alloc(6 + 16 * all.length)
  head.writeUInt16LE(1, 2)
  head.writeUInt16LE(all.length, 4)
  let at = head.length
  for (const [index, icon] of all.entries()) {
    const row = 6 + 16 * index
    // 0 stands for 256.
    head.writeUInt8(icon.size % 256, row)
    head.writeUInt8(icon.size % 256, row + 1)
    head.writeUInt16LE(1, row + 4)
    head.writeUInt16LE(32, row + 6)
    head.writeUInt32LE(icon.bytes.length, row + 8)
    head.writeUInt32LE(at, row + 12)
    at += icon.bytes.length
  }
  return Buffer.concat([head, ...all.map((icon) => icon.bytes)])
}

/** Alacritty for Windows, as T3TUI in the taskbar and the task manager. */
function rename(bytes) {
  const program = NtExecutable.from(bytes)
  const resources = NtExecutableResource.from(program)
  const icons = Data.IconFile.from(ico()).icons.map((item) => item.data)
  for (const group of Resource.IconGroupEntry.fromEntries(resources.entries)) {
    Resource.IconGroupEntry.replaceIconsForResource(resources.entries, group.id, group.lang, icons)
  }
  const info = Resource.VersionInfo.fromEntries(resources.entries)[0] ?? Resource.VersionInfo.createEmpty()
  const language = info.getAllLanguagesForStringValues()[0] ?? { lang: 1033, codepage: 1200 }
  info.setStringValues(language, { ProductName: "T3TUI", FileDescription: "T3TUI", ProductVersion: VERSION, Comments: "Alacritty 0.17.0 with another name and icon" })
  info.outputToResourceEntries(resources.entries)
  resources.outputResource(program)
  return Buffer.from(program.generate())
}

if (system === "windows") {
  mkdirSync(out, { recursive: true })
  writeFileSync(join(out, "t3tui-window.exe"), rename(await download(`${ALACRITTY}/Alacritty-v0.17.0-portable.exe`, "5ad70ddc5c2a2bfe84084a2c4c73558e9360914f035a902d7a69277be7249f1f")))
  // Alacritty uses these when they are beside it. The console of older Windows keeps the mouse from programs.
  const kept = join(work, "conpty.zip")
  writeFileSync(kept, await download(`https://api.nuget.org/v3-flatcontainer/microsoft.windows.console.conpty/${CONPTY}/microsoft.windows.console.conpty.${CONPTY}.nupkg`, "4d6aaddc1d2385c9f5897df28f33879f699f8f2783315d5204cf3d8c3616ac5f"))
  for (const path of ["runtimes/win-x64/native/conpty.dll", "build/native/runtimes/x64/OpenConsole.exe"]) {
    writeFileSync(join(out, path.split("/").at(-1)), execFileSync("unzip", ["-p", kept, path], { maxBuffer: 1 << 26 }))
  }
  copyFileSync("scripts/window-licenses.txt", join(out, "LICENSES.txt"))
} else {
  const image = join(work, "alacritty.dmg")
  const mounted = join(work, "mounted")
  writeFileSync(image, await download(`${ALACRITTY}/Alacritty-v0.17.0.dmg`, "ad8d7de35fb38e43184776cac6dfee05ca325caa0b6639a06a55e54e4b026620"))
  execFileSync("hdiutil", ["attach", image, "-readonly", "-nobrowse", "-mountpoint", mounted], { stdio: "inherit" })
  for (const [name, arch] of [["arm64", "arm64"], ["x64", "x86_64"]]) {
    const folder = join(out, name)
    const program = join(folder, "alacritty")
    mkdirSync(folder, { recursive: true })
    execFileSync("lipo", [join(mounted, "Alacritty.app/Contents/MacOS/alacritty"), "-thin", arch, "-output", program], { stdio: "inherit" })
    chmodSync(program, 0o755)
    // The signature it came with covers the app it came in.
    execFileSync("codesign", ["--force", "--sign", "-", "--identifier", "io.github.smrdotgg.t3tui", program], { stdio: "inherit" })
    copyFileSync("scripts/window-licenses.txt", join(folder, "LICENSES.txt"))
  }
  execFileSync("hdiutil", ["detach", mounted], { stdio: "inherit" })
}
rmSync(work, { recursive: true })
