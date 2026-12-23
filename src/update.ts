import { spawn } from "node:child_process"
import { mkdtempSync, rmSync, statSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { dirname, join } from "node:path"
import { REPO, VERSION } from "./version.ts"

/** Whether version `a` came after `b`. */
export function isNewer(a: string, b: string): boolean {
  const left = a.split(".").map(Number)
  const right = b.split(".").map(Number)
  for (let index = 0; index < 3; index++) {
    const by = (left[index] ?? 0) - (right[index] ?? 0)
    if (by !== 0) {
      return by > 0
    }
  }
  return false
}

/** The version in the address that GitHub sends the newest release's to, or "". */
export function versionIn(address: string): string {
  return /\/tag\/v(\d+\.\d+\.\d+)$/.exec(address)?.[1] ?? ""
}

/** Where a release that is not out yet is tried from, or "". */
export const TRIED = process.env.T3TUI_BASE_URL ?? ""
/** Where the files of the newest release are. */
export const FILES = TRIED || `https://github.com/${REPO}/releases/latest/download`
export const INSTALLER = process.platform === "win32" ? "install.ps1" : "install.sh"

/** The newest version on GitHub, or "" when it does not say. */
export async function newest(): Promise<string> {
  const abort = new AbortController()
  const timer = setTimeout(() => abort.abort(), 10_000)
  try {
    const response = await fetch(TRIED === "" ? `https://github.com/${REPO}/releases/latest` : `${TRIED}/latest`, { signal: abort.signal })
    return versionIn(response.url)
  } catch {
    return ""
  } finally {
    clearTimeout(timer)
  }
}

/** Whether there is anything to update to. True as well when GitHub does not say: the installer then says why. */
export async function hasUpdate(): Promise<boolean> {
  const version = await newest()
  return version === "" || isNewer(version, VERSION)
}

/** Tells one copy of a program from the next in the same place, or "" when there is none. */
function copyOf(program: string): string {
  try {
    const about = statSync(program)
    return `${about.ino}:${about.size}:${about.mtimeMs}`
  } catch {
    return ""
  }
}

/** The version a program says it is, or "". */
function versionOf(program: string): Promise<string> {
  return new Promise((resolve) => {
    let out = ""
    const child = spawn(program, ["--version"], { stdio: ["ignore", "pipe", "ignore"], windowsHide: true })
    const timer = setTimeout(() => {
      child.kill()
    }, 10_000)
    const end = () => {
      clearTimeout(timer)
      resolve(/\d+\.\d+\.\d+/.exec(out)?.[0] ?? "")
    }
    child.stdout?.on("data", (chunk) => {
      out += String(chunk)
    })
    child.on("error", end)
    child.on("close", end)
  })
}

/**
 * Runs the installer without a word, over an older t3tui in `folder` only. It downloads to a folder of
 * its own, and takes its turn with others that do the same only once it has everything. It goes on
 * when this t3tui is closed.
 */
function installOver(script: string, folder: string): Promise<boolean> {
  return new Promise((resolve) => {
    const windows = process.platform === "win32"
    let work = ""
    let child
    // What it is told goes in front of it: the native build cannot pass on an environment with more in it.
    if (windows) {
      const quoted = (value: string) => `'${value.replaceAll("'", "''")}'`
      work = mkdtempSync(join(tmpdir(), "t3tui-"))
      const path = join(work, "install.ps1")
      writeFileSync(path, script)
      child = spawn("powershell", ["-NoProfile", "-ExecutionPolicy", "Bypass", "-Command", `$env:T3TUI_AUTO = '1'; $env:T3TUI_INSTALL = ${quoted(folder)}; iex ([IO.File]::ReadAllText(${quoted(path)}))`], { stdio: "ignore", windowsHide: true })
    } else {
      child = spawn("sh", ["-c", `T3TUI_AUTO=1\nT3TUI_INSTALL='${folder.replaceAll("'", "'\\''")}'\n${script}`], { stdio: "ignore", detached: true })
    }
    const end = (done: boolean) => {
      if (work !== "") {
        rmSync(work, { recursive: true, force: true })
        work = ""
      }
      resolve(done)
    }
    child.on("error", () => end(false))
    child.on("close", (code) => end(code === 0))
  })
}

/** How often it tries to install one version. */
const TRIES = 3

/** Follows whether this t3tui is behind the one on GitHub, or the one installed where it was started from, and installs what is new. */
export class Updates {
  /** The newest version on GitHub, as far as it is known. */
  released = VERSION
  /** The version that starts next time. */
  installed = VERSION
  private program: string
  private copy: string
  private looking = false
  private installing = false
  /** The version that could not be installed, and how often. */
  private failed = { version: "", times: 0 }
  private auto: () => boolean
  private changed: () => void

  /** `auto` says whether it installs them by itself. */
  constructor(program: string, auto: () => boolean, changed: () => void) {
    this.program = program
    this.auto = auto
    this.copy = copyOf(program)
    this.changed = changed
  }

  private get behind(): boolean {
    return isNewer(this.released, this.installed) && isNewer(this.released, VERSION)
  }

  /** What is left for a person to do: nothing, while it installs a version by itself. */
  get state(): "" | "update" | "restart" {
    const alone = this.auto() && this.failed.version !== this.released
    return this.behind && !alone ? "update" : isNewer(this.installed, VERSION) ? "restart" : ""
  }

  /** Asks GitHub for a newer version, and installs it unless a person does that. */
  async ask(): Promise<void> {
    const version = await newest()
    if (version !== "" && version !== this.released) {
      this.released = version
      this.changed()
    }
    await this.install()
  }

  async install(): Promise<void> {
    // Another t3tui may have done it.
    await this.look()
    const version = this.released
    if (this.failed.version !== version) {
      this.failed.times = 0
    }
    if (!this.auto() || !this.behind || this.installing || this.failed.times >= TRIES || copyOf(this.program) === "") {
      return
    }
    this.installing = true
    let done = false
    try {
      const script = await installer(INSTALLER, FILES)
      done = script.startsWith("#") && (await installOver(script, dirname(this.program)))
    } catch {}
    await this.look()
    this.installing = false
    this.failed = done ? { version: "", times: 0 } : { version, times: this.failed.times + 1 }
    this.changed()
  }

  /** Looks whether another copy was put in this one's place. */
  async look(): Promise<void> {
    const copy = copyOf(this.program)
    if (copy === "" || copy === this.copy || this.looking) {
      return
    }
    this.looking = true
    const version = await versionOf(this.program)
    this.looking = false
    // One that does not run yet is still being copied.
    if (version !== "") {
      this.copy = copy
      this.installed = version
      this.changed()
    }
  }
}

/** The script that installs the newest release. */
export async function installer(name: string, base: string): Promise<string> {
  const abort = new AbortController()
  const timer = setTimeout(() => abort.abort(), 30_000)
  try {
    const response = await fetch(`${base}/${name}`, { signal: abort.signal })
    if (!response.ok) {
      throw new Error(`GitHub answered ${response.status}`)
    }
    return await response.text()
  } finally {
    clearTimeout(timer)
  }
}

/** Turns a mark beside `label` in a terminal for as long as `work` takes, and not a moment longer. */
export async function during<T>(label: string, work: Promise<T>, write: (text: string) => void): Promise<T> {
  // A Windows console may know neither the dots nor the colors at this point.
  const plain = process.platform === "win32"
  const marks = plain ? "|/-\\" : "⠋⠙⠹⠸⠼⠴⠦⠧⠇⠏"
  let at = 0
  const draw = () => {
    const mark = marks[at++ % marks.length] ?? ""
    write(`\r  ${plain || (process.env.NO_COLOR ?? "") !== "" ? mark : `\x1b[35m${mark}\x1b[0m`} ${label}`)
  }
  draw()
  const timer = setInterval(draw, 80)
  try {
    return await work
  } finally {
    clearInterval(timer)
    write(`\r${" ".repeat(label.length + 4)}\r`)
  }
}
