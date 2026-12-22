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

/** Whether there is anything to update to. True as well when GitHub does not say: the installer then says why. */
export async function hasUpdate(): Promise<boolean> {
  const abort = new AbortController()
  const timer = setTimeout(() => abort.abort(), 10_000)
  try {
    const response = await fetch(`https://github.com/${REPO}/releases/latest`, { signal: abort.signal })
    const newest = versionIn(response.url)
    return newest === "" || isNewer(newest, VERSION)
  } catch {
    return true
  } finally {
    clearTimeout(timer)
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
