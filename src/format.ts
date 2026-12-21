const MINUTE = 60_000
const HOUR = 60 * MINUTE
const DAY = 24 * HOUR

/** How long ago, in as few cells as a list has: `now`, `4m`, `3h`, `2d`, `6w`. */
export function ago(at: number, now: number): string {
  const passed = Math.max(0, now - at)
  if (passed < MINUTE) {
    return "now"
  }
  if (passed < HOUR) {
    return `${Math.floor(passed / MINUTE)}m`
  }
  if (passed < DAY) {
    return `${Math.floor(passed / HOUR)}h`
  }
  const days = Math.floor(passed / DAY)
  return days < 14 ? `${days}d` : `${Math.floor(days / 7)}w`
}

/** How long something took: `8s`, `1m 12s`, `2h 5m`. */
export function took(ms: number): string {
  const seconds = Math.max(0, Math.floor(ms / 1000))
  if (seconds < 60) {
    return `${seconds}s`
  }
  const minutes = Math.floor(seconds / 60)
  if (minutes < 60) {
    return seconds % 60 === 0 ? `${minutes}m` : `${minutes}m ${seconds % 60}s`
  }
  const hours = Math.floor(minutes / 60)
  return minutes % 60 === 0 ? `${hours}h` : `${hours}h ${minutes % 60}m`
}

export function plural(count: number, one: string): string {
  return `${count} ${one}${count === 1 ? "" : "s"}`
}

/**
 * Text from a command or an agent as plain lines: without the escapes that would color or move a
 * terminal, and with only what a carriage return left on each line.
 */
export function clean(value: string): string {
  const plain = value
    .replace(/\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)?/g, "")
    .replace(/(?:\x1b\[|\x9b)[0-9;:?<=>]*[ -/]*[@-~]/g, "")
    .replace(/\x1b[ -/]*[0-~]?/g, "")
    .replace(/\r\n/g, "\n")
    .replaceAll("\t", "  ")
  const kept = plain.includes("\r")
    ? plain
        .split("\n")
        .map((line) => line.slice(line.lastIndexOf("\r") + 1))
        .join("\n")
    : plain
  return kept.replace(/[\x00-\x09\x0b-\x1f\x7f-\x9f]/g, "")
}

/** The first line with anything on it, its spaces collapsed. */
export function oneLine(value: string): string {
  for (const line of clean(value).split("\n")) {
    const text = line.trim()
    if (text !== "") {
      return text.replace(/\s+/g, " ")
    }
  }
  return ""
}

export function baseName(path: string): string {
  const parts = path.split(/[/\\]/).filter((part) => part !== "")
  return parts[parts.length - 1] ?? path
}

/** A path as it reads from `root`, or from the home folder. */
export function shortPath(path: string, root: string, home = ""): string {
  if (root !== "" && path.startsWith(`${root}/`)) {
    return path.slice(root.length + 1)
  }
  return home !== "" && path.startsWith(`${home}/`) ? `~${path.slice(home.length)}` : path
}

function wordStart(value: string, at: number): boolean {
  if (at === 0) {
    return true
  }
  const before = value.charAt(at - 1)
  return before === " " || before === "/" || before === "-" || before === "_" || before === "."
}

/**
 * How well `value` matches what was typed, or -1. Every word must be there: whole, or as letters
 * in order that start at the start of a word.
 */
export function score(query: string, value: string): number {
  const text = value.toLowerCase()
  let total = 0
  for (const word of query.toLowerCase().split(/\s+/)) {
    if (word === "") {
      continue
    }
    const at = text.indexOf(word)
    if (at >= 0) {
      total += 100 + (wordStart(text, at) ? 50 : 0) - Math.min(40, at)
      continue
    }
    let from = 0
    let first = -1
    let gaps = 0
    for (let index = 0; index < word.length; index++) {
      const letter = word.charAt(index)
      let next = text.indexOf(letter, from)
      if (first < 0) {
        while (next >= 0 && !wordStart(text, next)) {
          next = text.indexOf(letter, next + 1)
        }
        first = next
      } else {
        gaps += next - from
      }
      if (next < 0) {
        return -1
      }
      from = next + 1
    }
    if (gaps > word.length * 3) {
      return -1
    }
    total += 40 - Math.min(30, gaps)
  }
  return total
}
