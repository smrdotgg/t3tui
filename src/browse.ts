import { type Key, matchesShortcut } from "tui"
import { Editor } from "./editor.ts"
import { plural, score } from "./format.ts"

export interface Folder {
  name: string
  path: string
}

/** What the server found in one folder. */
export interface Found {
  state: "ready" | "missing" | "failed"
  /** The folder's whole path, as the server knows it. */
  path: string
  folders: Folder[]
  problem: string
}

export interface Row {
  kind: "add" | "create" | "new" | "folder" | "place"
  label: string
  path: string
  detail: string
}

export interface BrowserDeps {
  look: (folder: string) => Promise<Found>
  /** Which of these folders hold a Git repository. */
  repositories: (paths: string[]) => Promise<string[]>
  add: (path: string, create: boolean) => Promise<void>
  /** Folders worth starting from. The first is where it opens. */
  places: Row[]
  redraw: () => void
}

const LOADING = "loading"
/** How many folders of one listing are checked for a repository. */
const MOST_CHECKED = 512

/** A path from the top of the disk or the home folder, and not one to look for in the open folder. */
export function rooted(value: string): boolean {
  return /^(?:\/|~$|~[/\\]|[A-Za-z]:[/\\]|\\\\)/.test(value)
}

function windows(value: string): boolean {
  return /^(?:[A-Za-z]:|\\\\|~\\)/.test(value)
}

/** Where the last name in a path starts. */
function leafAt(value: string): number {
  return Math.max(value.lastIndexOf("/"), windows(value) ? value.lastIndexOf("\\") : -1) + 1
}

export function under(folder: string, name: string): string {
  const slash = windows(folder) && folder.includes("\\") ? "\\" : "/"
  return folder.endsWith("/") || (slash === "\\" && folder.endsWith("\\")) ? folder + name : folder + slash + name
}

/** A path that ends in the slash that says to look inside it. */
export function inside(path: string): string {
  return under(path, "")
}

export function trimmed(path: string): string {
  const bare = path.replace(windows(path) ? /[/\\]+$/ : /\/+$/, "")
  return bare === "" || /^[A-Za-z]:$/.test(bare) ? path : bare
}

/** The folder a path is in, with its slash, or "" at the top. */
export function above(path: string): string {
  const bare = trimmed(path)
  return bare === path && path === inside(path) ? "" : bare.slice(0, leafAt(bare))
}

/** Splits what was typed into the folder to list and the start of a name in it. */
export function parts(typed: string): { folder: string; leaf: string } {
  if (typed.trim() === "") {
    return { folder: "", leaf: "" }
  }
  const value = typed === "~" ? "~/" : rooted(typed) ? typed : `~/${typed}`
  const at = leafAt(value)
  const leaf = value.slice(at)
  return leaf === ".." ? { folder: inside(value), leaf: "" } : { folder: value.slice(0, at), leaf }
}

/** A path as it was copied: without its quotes, its line break, or the `file://` of a link. */
export function pastedPath(value: string): string {
  let path = (value.split(/[\r\n]/).find((line) => line.trim() !== "") ?? "").trim()
  const quoted = /^(["'])(.*)\1$/.exec(path)
  path = quoted?.[2] ?? path
  if (path.startsWith("file://")) {
    path = path.slice(7)
    try {
      path = decodeURIComponent(path)
    } catch {
      // Not encoded after all.
    }
  }
  return path
}

/** The folders on the server, one at a time, to find the one a project should be made of. */
export class Browser {
  editor: Editor
  rows: Row[] = []
  at = 0
  busy = false
  /** While a new folder is given its name: what is typed is only that, and finds nothing. */
  naming = false
  /** Why the server did not add the folder, or "". */
  error = ""
  repositories = new Set<string>()

  private deps: BrowserDeps
  private known = new Map<string, Found | typeof LOADING>()
  /** What to highlight in the folder being opened: a name, "" for its first folder, or null for the top row. */
  private seek: string | null = null
  /** When the server was last asked, so a quick answer shows no spinner. */
  private asked = 0
  /** Set when enter was pressed before the server had answered. */
  private held = false

  constructor(deps: BrowserDeps) {
    this.deps = deps
    this.editor = new Editor((value) => this.typed(value))
    this.editor.single = true
    this.go(deps.places[0]?.path ?? "~/", "")
  }

  /** The listing on screen, or null while the server looks. */
  found(): Found | null {
    const found = this.known.get(parts(this.editor.value).folder)
    return found === undefined || found === LOADING ? null : found
  }

  get loading(): boolean {
    return this.editor.value.trim() !== "" && this.found() === null
  }

  get slow(): boolean {
    return this.loading && Date.now() - this.asked > 150
  }

  get failed(): boolean {
    return this.found()?.state === "failed"
  }

  /** What to say in place of rows. */
  note(): string {
    const found = this.found()
    if (this.naming && found !== null && found.state !== "failed") {
      const { leaf } = parts(this.editor.value)
      return leaf.trim() === "" ? "Type a name for the new folder." : this.rows[0]?.kind === "folder" ? "This folder is already there." : ""
    }
    if (found === null || found.state === "missing") {
      return ""
    }
    if (found.state === "failed") {
      return found.problem
    }
    if (this.rows.some((row) => row.kind === "folder")) {
      return ""
    }
    if (parts(this.editor.value).leaf !== "") {
      return this.rows.length === 0 ? "Nothing matches." : ""
    }
    const hidden = found.folders.filter((item) => item.name !== ".git").length
    return hidden > 0 ? `${plural(hidden, "hidden folder")}. Type . to see ${hidden === 1 ? "it" : "them"}.` : "No folders in here."
  }

  /** Shows a folder, or whatever path is given, with the cursor after it. */
  go(path: string, seek: string | null = null): void {
    this.naming = false
    this.editor.load(path)
    this.show(seek)
  }

  private typed(value: string): void {
    // A second slash starts over from the top, and a ~ after a slash from the home folder.
    const again = /[^:/\\](?:\/|\\)(\/|~)$/.exec(value) ?? /^\/(\/|~)$/.exec(value)
    if (again !== null && this.editor.cursor === value.length) {
      this.editor.load(again[1] === "~" ? "~/" : "/")
    }
    this.show(null)
  }

  private show(seek: string | null): void {
    this.seek = seek
    this.held = false
    this.error = ""
    const { folder } = parts(this.editor.value)
    const known = this.known.get(folder)
    // What failed is asked again: the connection may be back.
    if (folder !== "" && (known === undefined || (known !== LOADING && known.state === "failed"))) {
      this.look(folder)
    }
    this.lay()
  }

  private look(folder: string): void {
    this.known.set(folder, LOADING)
    this.asked = Date.now()
    const take = (found: Found) => {
      this.known.set(folder, found)
      if (parts(this.editor.value).folder === folder) {
        this.lay()
        const row = this.rows[this.at]
        // Never creates what was not on screen yet when enter was pressed.
        if (this.held && row && row.kind !== "create") {
          this.held = false
          this.choose(this.at)
        }
        this.held = false
      }
      this.deps.redraw()
      void this.check(found.folders)
    }
    this.deps.look(folder).then(take, (error: unknown) => {
      take({ state: "failed", path: "", folders: [], problem: error instanceof Error ? error.message : String(error) })
    })
  }

  private async check(folders: Folder[]): Promise<void> {
    const paths = folders.filter((folder) => !folder.name.startsWith(".")).map((folder) => folder.path)
    for (let at = 0; at < Math.min(paths.length, MOST_CHECKED); at += 64) {
      try {
        for (const path of await this.deps.repositories(paths.slice(at, at + 64))) {
          this.repositories.add(path)
        }
      } catch {
        // Only a hint is lost.
        return
      }
      this.deps.redraw()
    }
  }

  private lay(): void {
    this.rows = this.listed()
    const first = this.rows.findIndex((row) => row.kind === "folder")
    const sought = this.seek === null ? 0 : this.seek === "" ? first : this.rows.findIndex((row) => row.kind === "folder" && row.label === this.seek)
    this.at = Math.max(0, sought)
  }

  private listed(): Row[] {
    const { folder, leaf } = parts(this.editor.value)
    if (folder === "") {
      return this.deps.places
    }
    const found = this.found()
    if (found === null || found.state === "failed") {
      return []
    }
    if (this.naming) {
      return this.named(found, folder, leaf.trim())
    }
    const typed = under(folder, leaf)
    const create: Row = { kind: "create", label: trimmed(typed), path: trimmed(typed), detail: "new folder" }
    if (found.state === "missing") {
      return [create]
    }
    if (leaf === "") {
      const shown = found.folders.filter((item) => !item.name.startsWith("."))
      return [{ kind: "add", label: found.path, path: found.path, detail: "" }, ...shown.map((item) => this.folder(item)), { kind: "new", label: "New folder…", path: found.path, detail: "" }]
    }
    const matches: { item: Folder; score: number }[] = []
    let exact: Folder | null = null
    for (const item of found.folders) {
      if (item.name === leaf) {
        exact = item
      }
      const value = item.name.startsWith(".") && !leaf.startsWith(".") ? -1 : score(leaf, item.name)
      if (value >= 0) {
        matches.push({ item, score: value + (item.name.toLowerCase().startsWith(leaf.toLowerCase()) ? 1000 : 0) + (item === exact ? 1000 : 0) })
      }
    }
    matches.sort((left, right) => right.score - left.score)
    const rows = matches.map((match) => this.folder(match.item))
    if (exact !== null) {
      return [{ kind: "add", label: exact.path, path: exact.path, detail: "" }, ...rows]
    }
    return leaf === "." || leaf.trim() !== leaf ? rows : [...rows, { ...create, label: under(found.path, leaf), path: under(found.path, leaf) }]
  }

  /** The one row for a name that is typed: to make the folder, or to open the one that has it. */
  private named(found: Found, folder: string, name: string): Row[] {
    const there = found.folders.find((item) => item.name === name)
    if (there) {
      return [this.folder(there)]
    }
    if (name === "" || name === ".") {
      return []
    }
    const path = under(found.state === "missing" ? folder : found.path, name)
    return [{ kind: "create", label: path, path, detail: "new folder" }]
  }

  private folder(item: Folder): Row {
    return { kind: "folder", label: item.name, path: item.path, detail: "" }
  }

  /** Whether a folder can be made where it is. */
  get canCreate(): boolean {
    return !this.naming && this.found()?.state === "ready"
  }

  /** Asks for the name of a new folder in the open one, and takes what is typed already for it. */
  name(): void {
    if (this.canCreate && !this.busy) {
      this.naming = true
      this.editor.load(this.editor.value)
      this.show(null)
    }
  }

  /** Goes back to the folders. False when it was not naming one. */
  unname(): boolean {
    if (!this.naming) {
      return false
    }
    this.go(parts(this.editor.value).folder)
    return true
  }

  /** Whether left goes up a folder. */
  get canRise(): boolean {
    const { folder, leaf } = parts(this.editor.value)
    return !this.naming && folder !== "" && leaf === "" && above(this.found()?.path || folder) !== ""
  }

  /** Goes up a folder, and keeps the one it came from highlighted. */
  rise(): void {
    const { folder } = parts(this.editor.value)
    const last = trimmed(folder).slice(leafAt(trimmed(folder)))
    // The name of what holds the home folder, or a "..", is only in the path the server gave.
    const named = last !== "~" && last !== ".." && last !== "."
    const path = named ? folder : (this.found()?.path ?? "")
    const up = above(path)
    if (up !== "") {
      const bare = trimmed(path)
      this.go(up, bare.slice(leafAt(bare)))
    }
  }

  private enterFolder(name: string): void {
    const { folder } = parts(this.editor.value)
    this.go(inside(under(folder, name)))
  }

  /** Does what a row says. */
  choose(at: number): void {
    const row = this.rows[at]
    if (this.busy) {
      return
    }
    if (!row) {
      if (this.loading) {
        this.held = true
      } else if (this.failed) {
        this.show(this.seek)
      }
      return
    }
    this.at = at
    if (row.kind === "folder") {
      this.enterFolder(row.label)
    } else if (row.kind === "place") {
      this.go(row.path, "")
    } else if (row.kind === "new") {
      this.name()
    } else {
      this.busy = true
      this.error = ""
      this.deps.add(row.path, row.kind === "create").then(
        () => {
          this.busy = false
          this.deps.redraw()
        },
        (error: unknown) => {
          this.busy = false
          this.error = error instanceof Error ? error.message : String(error)
          this.deps.redraw()
        },
      )
    }
  }

  move(by: number, around: boolean): void {
    const count = this.rows.length
    if (count > 0) {
      this.at = around ? (this.at + by + count) % count : Math.max(0, Math.min(count - 1, this.at + by))
    }
  }

  /** Goes into the highlighted folder. */
  private complete(): void {
    const row = this.rows[this.at]
    const { leaf } = parts(this.editor.value)
    if (row?.kind === "folder" || row?.kind === "place" || row?.kind === "new") {
      this.choose(this.at)
    } else if (row?.kind === "add" && leaf !== "") {
      this.enterFolder(leaf)
    } else {
      this.move(1, false)
    }
  }

  paste(value: string): void {
    const path = pastedPath(value)
    if (path === "") {
      return
    }
    if (rooted(path)) {
      this.go(path)
    } else {
      this.editor.insert(path)
    }
  }

  /** A key while it is open. False for one that is the field's. */
  key(key: Key): boolean {
    if (this.busy) {
      return true
    }
    const { value } = this.editor
    const { folder, leaf } = parts(value)
    const plain = !key.shift && !key.ctrl && !key.alt
    const atEnd = this.editor.cursor === value.length && this.editor.selected() === ""
    if (key.name === "paste") {
      this.paste(key.text)
    } else if (key.name === "enter" || key.name === "newline") {
      // Enter inside a burst ends a pasted line, and says nothing about the row.
      if (key.alone) {
        this.choose(this.at)
      }
    } else if (matchesShortcut(key, "alt+n")) {
      this.name()
    } else if (key.name === "backspace" && plain && atEnd && leaf === "" && this.naming) {
      this.unname()
    } else if (key.name === "tab" && !key.shift) {
      this.complete()
    } else if (key.name === "tab" || matchesShortcut(key, "alt+up")) {
      this.rise()
    } else if (key.name === "up" || matchesShortcut(key, "ctrl+p")) {
      this.move(-1, true)
    } else if (key.name === "down" || matchesShortcut(key, "ctrl+n")) {
      this.move(1, true)
    } else if (key.name === "pageup" || key.name === "pagedown") {
      this.move(key.name === "pageup" ? -8 : 8, false)
    } else if (key.name === "right" && plain && atEnd) {
      if (this.rows[this.at]?.kind !== "add" || leaf !== "") {
        this.complete()
      }
    } else if (key.name === "left" && plain && atEnd && this.canRise) {
      this.rise()
    } else if (key.name === "backspace" && plain && atEnd && value !== "" && leaf === "" && this.found()?.state !== "missing") {
      // From the top or the home folder, on to the list of places.
      if (above(folder) === "") {
        this.go("")
      } else {
        this.rise()
      }
    } else if (matchesShortcut(key, "alt+a")) {
      this.editor.select(0, value.length)
    } else {
      return matchesShortcut(key, "ctrl+k")
    }
    return true
  }
}
