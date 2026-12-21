import type { Look } from "./look.ts"

export interface DiffLine {
  kind: "file" | "hunk" | "add" | "remove" | "same" | "note"
  /** The line number to show: in the new file, or in the old one for a removed line. */
  number: number
  text: string
}

export interface FileDiff {
  name: string
  added: number
  removed: number
  /** The row its heading is on. */
  row: number
}

export interface Diff {
  lines: DiffLine[]
  files: FileDiff[]
}

function nameOf(line: string): string {
  const path = line.slice(4).split("\t")[0] ?? ""
  const bare = path.startsWith('"') && path.endsWith('"') ? path.slice(1, -1) : path
  return bare === "/dev/null" ? "" : bare.replace(/^[ab]\//, "")
}

/** Reads a unified diff, as Git prints it or as an agent's edit tool reports it. */
export function readDiff(source: string): Diff {
  const lines: DiffLine[] = []
  const files: FileDiff[] = []
  let before = ""
  let oldAt = 0
  let newAt = 0
  // How many lines of each side the hunk still has, so "--- x" inside one is a removed line.
  let oldLeft = 0
  let newLeft = 0
  const open = (name: string) => {
    if (files.length > 0) {
      lines.push({ kind: "note", number: 0, text: "" })
    }
    files.push({ name, added: 0, removed: 0, row: lines.length })
    lines.push({ kind: "file", number: 0, text: name })
  }
  for (const line of source.split("\n")) {
    if (oldLeft > 0 || newLeft > 0) {
      const mark = line.charAt(0)
      if (mark === "+") {
        lines.push({ kind: "add", number: newAt++, text: line.slice(1) })
        newLeft--
        const file = files[files.length - 1]
        if (file) {
          file.added++
        }
        continue
      }
      if (mark === "-") {
        lines.push({ kind: "remove", number: oldAt++, text: line.slice(1) })
        oldLeft--
        const file = files[files.length - 1]
        if (file) {
          file.removed++
        }
        continue
      }
      if (mark === " " || line === "") {
        lines.push({ kind: "same", number: newAt++, text: line.slice(1) })
        oldAt++
        oldLeft--
        newLeft--
        continue
      }
      if (mark === "\\") {
        continue
      }
      oldLeft = 0
      newLeft = 0
    }
    const hunk = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@(.*)$/.exec(line)
    if (hunk !== null) {
      oldAt = Number(hunk[1] ?? "0")
      newAt = Number(hunk[3] ?? "0")
      oldLeft = Number(hunk[2] ?? "1")
      newLeft = Number(hunk[4] ?? "1")
      lines.push({ kind: "hunk", number: 0, text: (hunk[5] ?? "").trim() })
    } else if (line.startsWith("diff --git ")) {
      const at = line.lastIndexOf(" b/")
      open(at < 0 ? line.slice(11) : line.slice(at + 3))
      before = ""
    } else if (line.startsWith("--- ")) {
      before = nameOf(line)
    } else if (line.startsWith("+++ ")) {
      const name = nameOf(line) || before
      // Git's own heading, or notes under it, came first; a bare patch has only this one.
      const file = files[files.length - 1]
      if (!file || file.name !== name) {
        open(name)
      }
    } else if (line.startsWith("Binary files ")) {
      lines.push({ kind: "note", number: 0, text: "Binary file" })
    } else if (line.startsWith("rename from ")) {
      lines.push({ kind: "note", number: 0, text: `Renamed from ${line.slice(12)}` })
    } else if (line.startsWith("new file")) {
      lines.push({ kind: "note", number: 0, text: "New file" })
    } else if (line.startsWith("deleted file")) {
      lines.push({ kind: "note", number: 0, text: "Deleted" })
    } else if (line === "[truncated]") {
      lines.push({ kind: "note", number: 0, text: "The server cut the rest of this diff off." })
    }
  }
  return { lines, files }
}

/** A diff's lines when all there is are the old and new text. */
export function replaceDiff(before: string, after: string): DiffLine[] {
  const out: DiffLine[] = []
  if (before !== "") {
    for (const text of before.replace(/\n$/, "").split("\n")) {
      out.push({ kind: "remove", number: 0, text })
    }
  }
  if (after !== "") {
    for (const text of after.replace(/\n$/, "").split("\n")) {
      out.push({ kind: "add", number: 0, text })
    }
  }
  return out
}

export function diffStyle(look: Look, kind: DiffLine["kind"]): number {
  if (kind === "add") {
    return look.good
  }
  if (kind === "remove") {
    return look.bad
  }
  return kind === "file" ? look.bold : kind === "same" ? look.plain : look.dim
}

export function diffMark(kind: DiffLine["kind"]): string {
  return kind === "add" ? "+" : kind === "remove" ? "-" : " "
}
