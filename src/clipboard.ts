import { spawn } from "node:child_process"
import { createHash } from "node:crypto"
import { existsSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs"
import { homedir, tmpdir } from "node:os"
import { basename, join } from "node:path"

/** A file to send with a message. */
export interface Attached {
  name: string
  mime: string
  image: boolean
  bytes: Buffer
  /** Its colors, once they are read: none for an image of a kind that cannot be. */
  swatches?: number[]
}

export interface Clip {
  files: Attached[]
  text: string
  /** Why something on the clipboard could not be read, or "". */
  problem: string
}

/** PowerShell can take 20 seconds to load what reads it, once a computer's time zone has changed. */
const PATIENCE = 45_000
const MEGABYTE = 1024 * 1024
/** The most T3 Code takes in one image, and in one file of another kind. */
const MOST_IMAGE = 10 * MEGABYTE
const MOST_FILE = 50 * MEGABYTE

/** What kind of image the bytes are, as T3 Code takes them, or "". */
export function imageType(bytes: Buffer): string {
  const head = bytes.subarray(0, 12).toString("latin1")
  if (head.startsWith("\x89PNG\r\n")) {
    return "image/png"
  }
  if (head.startsWith("\xff\xd8\xff")) {
    return "image/jpeg"
  }
  if (head.startsWith("GIF8")) {
    return "image/gif"
  }
  return head.startsWith("RIFF") && head.slice(8) === "WEBP" ? "image/webp" : ""
}

const ENDINGS: { [mime: string]: string } = { "image/png": ".png", "image/jpeg": ".jpg", "image/gif": ".gif", "image/webp": ".webp" }
let shelf = ""

/**
 * Puts an image where another program can open it, and returns its path. It is named for what it
 * is, whatever it was called, so that nothing but a viewer is asked to open it.
 */
export function shelve(name: string, bytes: Buffer): string {
  const ending = ENDINGS[imageType(bytes)] ?? ""
  if (ending === "") {
    throw new Error("It is not an image.")
  }
  if (shelf === "") {
    // Only this person can look in it.
    shelf = mkdtempSync(join(tmpdir(), "t3tui-"))
  }
  const plain = name.replace(/\.\w+$/, "").replace(/[^\w-]+/g, "-").slice(0, 60) || "image"
  // The same image has one place, however often it is opened.
  const path = join(shelf, `${createHash("sha256").update(bytes).digest("hex").slice(0, 8)}-${plain}${ending}`)
  if (!existsSync(path)) {
    writeFileSync(path, bytes, { mode: 0o600 })
  }
  return path
}

/** Takes away the images that were opened. */
export function clearShelf(): void {
  if (shelf !== "") {
    try {
      rmSync(shelf, { recursive: true, force: true })
    } catch {
      // A viewer can hold on to one.
    }
    shelf = ""
  }
}

export function sizeOf(bytes: number): string {
  return bytes < MEGABYTE ? `${Math.max(1, Math.round(bytes / 1024))} KB` : `${(bytes / MEGABYTE).toFixed(1)} MB`
}

/** Adds a file to a clip, or says why it cannot be sent. */
function add(clip: Clip, name: string, bytes: Buffer): void {
  const mime = imageType(bytes)
  const image = mime !== ""
  if (bytes.length === 0) {
    clip.problem = `${name} is empty.`
  } else if (bytes.length > (image ? MOST_IMAGE : MOST_FILE)) {
    clip.problem = `${name} is ${sizeOf(bytes.length)}. T3 Code takes ${image ? "images up to 10 MB" : "files up to 50 MB"}.`
  } else {
    clip.files.push({ name, mime: image ? mime : "application/octet-stream", image, bytes })
  }
}

function addPath(clip: Clip, path: string): void {
  const name = basename(path)
  try {
    const about = statSync(path)
    if (about.isDirectory()) {
      clip.problem = `${name} is a folder.`
    } else if (about.size > MOST_FILE) {
      clip.problem = `${name} is ${sizeOf(about.size)}. T3 Code takes files up to 50 MB.`
    } else {
      add(clip, name, readFileSync(path))
    }
  } catch {
    clip.problem = `${name} could not be read.`
  }
}

function isWsl(): boolean {
  return process.platform === "linux" && (process.env.WSL_DISTRO_NAME ?? "") !== ""
}

/** The path a terminal pastes for a file that was copied or dropped on it, as this system has it. */
export function localPath(pasted: string): string {
  let path = pasted.trim()
  const quoted = /^(["'])(.*)\1$/.exec(path)
  if (quoted !== null) {
    path = quoted[2] ?? ""
  } else if (process.platform !== "win32" && !/^[A-Za-z]:\\/.test(path)) {
    path = path.replace(/\\(.)/g, "$1")
  }
  if (path.startsWith("file://")) {
    try {
      path = decodeURIComponent(path.slice(7))
    } catch {
      return ""
    }
    if (process.platform === "win32") {
      path = path.replace(/^\/(?=[A-Za-z]:)/, "")
    }
  }
  if (path.startsWith("~/")) {
    path = join(homedir(), path.slice(2))
  }
  const drive = isWsl() ? /^([A-Za-z]):[\\/](.*)$/.exec(path) : null
  if (drive !== null) {
    path = `/mnt/${(drive[1] ?? "").toLowerCase()}/${(drive[2] ?? "").replaceAll("\\", "/")}`
  }
  return path
}

/** The images a paste names by their paths, or null when it is text to be written as it is. */
export function pastedImages(pasted: string): Clip | null {
  if (pasted.length > 8192) {
    return null
  }
  const whole = pasted.trim()
  const pieces = whole.includes("\n") ? whole.split("\n") : (whole.match(/"[^"]+"/g)?.join(" ") === whole ? (whole.match(/"[^"]+"/g) ?? []) : [whole])
  const clip: Clip = { files: [], text: "", problem: "" }
  for (const piece of pieces) {
    const path = localPath(piece)
    if (!/\.(?:png|jpe?g|gif|webp)$/i.test(path) || !/^(?:\/|[A-Za-z]:[\\/]|\\\\)/.test(path) || !existsSync(path)) {
      return null
    }
    addPath(clip, path)
  }
  return clip
}

function run(command: string, args: string[]): Promise<{ found: boolean; ok: boolean; out: Buffer }> {
  return new Promise((resolve) => {
    const chunks: Buffer[] = []
    let ended = false
    const end = (found: boolean, ok: boolean) => {
      if (!ended) {
        ended = true
        clearTimeout(timer)
        resolve({ found, ok, out: Buffer.concat(chunks) })
      }
    }
    const child = spawn(command, args, { stdio: ["ignore", "pipe", "ignore"], windowsHide: true })
    const timer = setTimeout(() => {
      child.kill()
      end(true, false)
    }, PATIENCE)
    child.stdout?.on("data", (chunk) => {
      chunks.push(typeof chunk === "string" ? Buffer.from(chunk, "utf8") : chunk)
    })
    child.on("error", () => end(false, false))
    child.on("close", (code) => end(true, code === 0))
  })
}

// Both scripts print a line for each thing they find: its kind, then base64.

/** Holds no double quotes: Windows would take them for its own. */
const WINDOWS = [
  "$ErrorActionPreference = 'Stop'",
  "Add-Type -AssemblyName System.Windows.Forms, System.Drawing",
  "function Say($kind, $bytes) { [Console]::Out.WriteLine($kind + ' ' + [Convert]::ToBase64String($bytes)) }",
  "function Name($file) { Say 'name' ([Text.Encoding]::UTF8.GetBytes($file.Name)) }",
  "$clip = [Windows.Forms.Clipboard]",
  "if ($clip::ContainsFileDropList()) {" +
    " foreach ($path in $clip::GetFileDropList()) {" +
    " $file = Get-Item -LiteralPath $path -Force;" +
    " Name $file;" +
    ` if ($file.PSIsContainer) { [Console]::Out.WriteLine('folder') } elseif ($file.Length -gt ${MOST_FILE}) { [Console]::Out.WriteLine('large') }` +
    " else { Say 'file' ([IO.File]::ReadAllBytes($file.FullName)) } } }" +
    " elseif ($clip::ContainsData('PNG') -and $clip::GetData('PNG') -is [IO.MemoryStream]) { Say 'image' $clip::GetData('PNG').ToArray() }" +
    " elseif ($clip::ContainsImage()) {" +
    " $memory = New-Object IO.MemoryStream;" +
    " $clip::GetImage().Save($memory, [Drawing.Imaging.ImageFormat]::Png);" +
    " Say 'image' $memory.ToArray() }" +
    " elseif ($clip::ContainsText()) { Say 'text' ([Text.Encoding]::UTF8.GetBytes($clip::GetText())) }",
].join("; ")

const MAC = `
ObjC.import("AppKit")
const board = $.NSPasteboard.generalPasteboard
const out = []
const say = (kind, data) => out.push(kind + " " + data.base64EncodedStringWithOptions(0).js)
const utf8 = (value) => $(value).dataUsingEncoding($.NSUTF8StringEncoding)
const items = board.pasteboardItems
for (let index = 0; index < items.count; index++) {
  const url = items.objectAtIndex(index).stringForType("public.file-url")
  if (!url.isNil()) say("path", $.NSURL.URLWithString(url).path.dataUsingEncoding($.NSUTF8StringEncoding))
}
if (out.length === 0) {
  const png = board.dataForType("public.png")
  const tiff = board.dataForType("public.tiff")
  const text = board.stringForType("public.utf8-plain-text")
  if (!png.isNil()) say("image", png)
  else if (!tiff.isNil()) say("image", $.NSBitmapImageRep.imageRepWithData(tiff).representationUsingTypeProperties(4, $()))
  else if (!text.isNil()) say("text", text.dataUsingEncoding($.NSUTF8StringEncoding))
}
out.join("\\n")
`

/** Reads what a script printed. */
export function readClip(output: string): Clip {
  const clip: Clip = { files: [], text: "", problem: "" }
  let name = "file"
  for (const line of output.split("\n")) {
    const [kind = "", data = ""] = line.trim().split(" ")
    const bytes = Buffer.from(data, "base64")
    if (kind === "name") {
      name = bytes.toString("utf8")
    } else if (kind === "file") {
      add(clip, name, bytes)
    } else if (kind === "folder") {
      clip.problem = `${name} is a folder.`
    } else if (kind === "large") {
      clip.problem = `${name} is too large. T3 Code takes files up to 50 MB.`
    } else if (kind === "path") {
      addPath(clip, bytes.toString("utf8"))
    } else if (kind === "image") {
      add(clip, "image.png", bytes)
    } else if (kind === "text") {
      clip.text = bytes.toString("utf8").replaceAll("\r\n", "\n")
    }
  }
  return clip
}

/** What a Linux desktop's own clipboard holds, through wl-paste or xclip. */
async function readLinux(): Promise<Clip> {
  const clip: Clip = { files: [], text: "", problem: "" }
  const wayland = (process.env.WAYLAND_DISPLAY ?? "") !== ""
  const x11 = (process.env.DISPLAY ?? "") !== ""
  const tool = wayland ? "wl-paste" : "xclip"
  const read = (type: string) =>
    wayland ? run("wl-paste", ["--no-newline", "--type", type]) : run("xclip", ["-selection", "clipboard", "-o", "-t", type])
  if (!wayland && !x11) {
    clip.problem = "There is no clipboard on the machine t3tui runs on."
    return clip
  }
  const listed = wayland ? await run("wl-paste", ["--list-types"]) : await read("TARGETS")
  if (!listed.found) {
    clip.problem = `Install ${wayland ? "wl-clipboard" : tool} to paste images.`
    return clip
  }
  const types = listed.out.toString("utf8").split(/\s+/)
  if (types.includes("text/uri-list")) {
    for (const line of (await read("text/uri-list")).out.toString("utf8").split(/\r?\n/)) {
      if (line.startsWith("file://")) {
        addPath(clip, localPath(line))
      }
    }
    if (clip.files.length > 0 || clip.problem !== "") {
      return clip
    }
  }
  for (const type of ["image/png", "image/jpeg", "image/webp", "image/gif"]) {
    if (types.includes(type)) {
      add(clip, `image.${type === "image/jpeg" ? "jpg" : type.slice(6)}`, (await read(type)).out)
      return clip
    }
  }
  for (const type of ["text/plain;charset=utf-8", "UTF8_STRING", "text/plain"]) {
    if (types.includes(type)) {
      clip.text = (await read(type)).out.toString("utf8")
      return clip
    }
  }
  return clip
}

/** Reads the clipboard of the machine this runs on. */
export async function readClipboard(): Promise<Clip> {
  if (process.platform === "linux" && !isWsl()) {
    return await readLinux()
  }
  const mac = process.platform === "darwin"
  const { found, ok, out } = mac
    ? await run("osascript", ["-l", "JavaScript", "-e", MAC])
    : await run("powershell.exe", ["-NoProfile", "-NonInteractive", "-STA", "-Command", WINDOWS])
  const clip = readClip(out.toString("utf8"))
  if (!found || !ok) {
    clip.problem = `The clipboard could not be read${found ? "" : `: ${mac ? "osascript" : "powershell.exe"} was not found`}.`
  }
  return clip
}
