import { capturePointer, definePrimitive, type Key, type Mouse, type PrimitiveContext, type RootProps, text } from "tui"
import { clean } from "./format.ts"
import { bool, get, num, type Obj, str } from "./json.ts"
import { linkParts } from "./links.ts"
import type { Session } from "./session.ts"
import { Vt } from "./vt.ts"

/** The most the server takes in one write. */
const WRITE = 60_000
/** How much of a terminal's past to ask for. */
const PAST = 512 * 1024

/** One of the server's terminals, as its list says. */
export interface TerminalRow {
  threadId: string
  id: string
  label: string
  /** Whether a program runs in its shell. */
  busy: boolean
  ended: boolean
  exitCode: number
}

export function readTerminal(raw: unknown): TerminalRow {
  const id = str(raw, "terminalId")
  const label = clean(str(raw, "label"))
  const number = /^term-(\d+)$/.exec(id)?.[1]
  const status = str(raw, "status")
  return {
    threadId: str(raw, "threadId"),
    id,
    label: label !== "" && label !== id ? label : number === undefined ? id : `Terminal ${number}`,
    busy: bool(raw, "hasRunningSubprocess"),
    ended: status === "exited" || status === "error",
    exitCode: num(raw, "exitCode"),
  }
}

const TILDES: { [name: string]: number } = {
  insert: 2, delete: 3, pageup: 5, pagedown: 6, f5: 15, f6: 17, f7: 18, f8: 19, f9: 20, f10: 21, f11: 23, f12: 24,
}
const LETTERS: { [name: string]: string } = {
  up: "A", down: "B", right: "C", left: "D", home: "H", end: "F", f1: "P", f2: "Q", f3: "R", f4: "S",
}

/** What a terminal sends a program for a key, or "" for one that sends nothing. */
export function keyBytes(key: Key, vt: Vt): string {
  const held = 1 + (key.shift ? 1 : 0) + (key.alt ? 2 : 0) + (key.ctrl ? 4 : 0)
  const alt = key.alt ? "\x1b" : ""
  if (key.name === "paste") {
    // Nothing pasted can end the paste early, and so act as keys.
    const plain = key.text.replaceAll("\x1b[201~", "").replaceAll("\r\n", "\r").replaceAll("\n", "\r")
    return vt.bracketed ? `\x1b[200~${plain}\x1b[201~` : plain
  }
  if (key.name === "char") {
    if (!key.ctrl) {
      return alt + key.text
    }
    if (key.base === "space" || key.text === " " || key.text === "@") {
      return `${alt}\x00`
    }
    const code = (key.base.length === 1 ? key.base : key.text).toUpperCase().charCodeAt(0)
    return code >= 0x40 && code <= 0x5f ? alt + String.fromCharCode(code & 31) : key.text === "/" ? `${alt}\x1f` : alt + key.text
  }
  if (key.name === "enter") {
    return key.shift && !key.alt ? "\n" : `${alt}\r`
  }
  if (key.name === "newline") {
    return "\n"
  }
  if (key.name === "tab") {
    return key.shift ? "\x1b[Z" : `${alt}\t`
  }
  if (key.name === "backspace") {
    return alt + (key.ctrl ? "\x08" : "\x7f")
  }
  if (key.name === "escape") {
    return `${alt}\x1b`
  }
  const letter = LETTERS[key.name]
  if (letter !== undefined) {
    if (held > 1) {
      return `\x1b[1;${held}${letter}`
    }
    return /^f\d/.test(key.name) || vt.appCursor ? `\x1bO${letter}` : `\x1b[${letter}`
  }
  const number = TILDES[key.name]
  return number === undefined ? "" : held > 1 ? `\x1b[${number};${held}~` : `\x1b[${number}~`
}

const BUTTONS = { left: 0, middle: 1, right: 2, none: 3 }
const WHEELS: { [action: string]: number } = { "scroll-up": 64, "scroll-down": 65, "scroll-left": 66, "scroll-right": 67 }

/** What a program that asked for the mouse hears of it, or "" when it did not ask for this. */
export function mouseBytes(mouse: Mouse, x: number, y: number, vt: Vt): string {
  const wheel = WHEELS[mouse.action]
  if (vt.mouse === 0 || (mouse.action === "drag" && vt.mouse < 1002) || (mouse.action === "move" && vt.mouse < 1003)) {
    return ""
  }
  const moved = mouse.action === "drag" || mouse.action === "move" ? 32 : 0
  const code = wheel ?? BUTTONS[mouse.button] + moved
  if (vt.mouseSgr) {
    return `\x1b[<${code};${x + 1};${y + 1}${mouse.action === "release" ? "m" : "M"}`
  }
  if (x > 222 || y > 222) {
    return ""
  }
  return `\x1b[M${String.fromCharCode(32 + (mouse.action === "release" ? 3 : code), 33 + x, 33 + y)}`
}

interface Place {
  row: number
  column: number
}

/** A terminal on the server, open on this screen. */
export class Terminal {
  threadId: string
  id: string
  vt: Vt
  /** Why it shows nothing, or "". */
  problem = ""
  ready = false
  ended = false
  exitCode = 0
  /** Rows between the end and what is on screen, while a person looks back. */
  back = 0
  private from: Place | null = null
  private to: Place | null = null
  private session: Session
  private redraw: () => void
  private replying = false
  private sizing: ReturnType<typeof setTimeout> | null = null
  private wanted = { columns: 0, rows: 0 }
  /** The size the server was told last. */
  private asked = { columns: 0, rows: 0 }
  private payload: Obj = {}
  private writes: Promise<unknown> = Promise.resolve()
  private seen = 0
  /** Typed once it is ready: the command of a script. */
  private first: string
  /** Its shell ended while it was open here. */
  onEnd: () => void = () => {}

  constructor(session: Session, threadId: string, id: string, columns: number, rows: number, redraw: () => void, first = "") {
    this.session = session
    this.threadId = threadId
    this.id = id
    this.redraw = redraw
    this.first = first
    this.vt = new Vt(columns, rows, (data) => {
      if (this.replying) {
        this.send(data, true)
      }
    })
    this.wanted = { columns, rows }
  }

  /** Follows it. `cwd` is where its shell starts, when it has none yet. One that ended starts again only if told to. */
  attach(cwd: string, worktreePath: string, env: { [name: string]: string } = {}, resume = false): void {
    this.payload = {
      threadId: this.threadId,
      terminalId: this.id,
      cwd,
      worktreePath: worktreePath === "" ? null : worktreePath,
      cols: this.wanted.columns,
      rows: this.wanted.rows,
      env,
      restartIfNotRunning: true,
      maxHistoryBytes: PAST,
      resume,
    }
    this.asked = this.wanted
    this.session.watch("terminal", "terminal.attach", this.payload, (item) => this.take(item))
  }

  /** After a lost connection it goes on as it was: an ended shell stays ended, with what it said. */
  private amend(): void {
    this.payload = { ...this.payload, resume: true, cols: this.asked.columns, rows: this.asked.rows }
    this.session.amend("terminal", this.payload)
  }

  detach(): void {
    if (this.sizing !== null) {
      clearTimeout(this.sizing)
      this.sizing = null
    }
    this.session.watch("terminal", "", null)
  }

  private restart(snapshot: unknown): void {
    const { columns, rows } = this.wanted
    this.vt.reset()
    this.vt.resize(num(snapshot, "cols") || columns, num(snapshot, "rows") || rows)
    // What a program asked in the past was answered then.
    this.vt.write(str(snapshot, "history"))
    this.seen = this.vt.scrolled
    this.ended = str(snapshot, "status") === "exited" || str(snapshot, "status") === "error"
    this.exitCode = num(snapshot, "exitCode")
    this.problem = str(snapshot, "error")
    this.ready = true
    this.back = 0
    this.from = null
    this.amend()
    this.fit(columns, rows)
    if (this.first !== "" && !this.ended) {
      const first = this.first
      this.first = ""
      this.send(first)
    }
  }

  private take(item: unknown): void {
    const type = str(item, "type")
    if (type === "snapshot" || type === "restarted") {
      this.restart(get(item, "snapshot"))
    } else if (type === "output") {
      this.replying = true
      this.vt.write(str(item, "data"))
      this.replying = false
      if (this.back > 0) {
        // Stay on what is being read while more comes in below it.
        this.back = Math.min(this.vt.history.length, this.back + this.vt.scrolled - this.seen)
      }
      this.seen = this.vt.scrolled
    } else if (type === "activity") {
      const [columns, rows] = [num(item, "cols"), num(item, "rows")]
      if (columns > 0 && rows > 0) {
        this.vt.resize(columns, rows)
      }
    } else if (type === "exited") {
      this.ended = true
      this.exitCode = num(item, "exitCode")
      this.onEnd()
    } else if (type === "closed") {
      this.ended = true
    } else if (type === "cleared") {
      this.vt.reset()
    } else if (type === "error") {
      this.problem = str(item, "message")
    }
  }

  /**
   * Asks for the size it is drawn at. The server answers with the size it took: that of the
   * smallest screen, when another one shows the same terminal.
   */
  fit(columns: number, rows: number): void {
    if (columns < 2 || rows < 1) {
      return
    }
    this.wanted = { columns, rows }
    if (!this.ready || this.ended || this.sizing !== null || (columns === this.asked.columns && rows === this.asked.rows)) {
      return
    }
    this.sizing = setTimeout(() => {
      this.sizing = null
      const size = this.wanted
      this.asked = size
      this.amend()
      this.session.call("terminal.resize", { threadId: this.threadId, terminalId: this.id, cols: size.columns, rows: size.rows }).catch(() => {})
    }, 60)
  }

  send(data: string, reply = false): void {
    let next = 0
    for (let at = 0; at < data.length; at = next) {
      next = at + WRITE
      const last = data.charCodeAt(next - 1)
      if (next < data.length && last >= 0xd800 && last < 0xdc00) {
        // The first half of an emoji stays with the second.
        next--
      }
      const part = data.slice(at, next)
      // One after another, so what is typed fast arrives in order.
      this.writes = this.writes.then(() =>
        this.session.call("terminal.write", { threadId: this.threadId, terminalId: this.id, data: part, ...(reply ? { reply: true } : {}) }).catch((error: unknown) => {
          this.problem = error instanceof Error ? error.message : "The terminal took no input."
          this.redraw()
        }),
      )
    }
  }

  key(key: Key): void {
    const data = keyBytes(key, this.vt)
    if (data !== "") {
      this.back = 0
      this.from = null
      this.send(data)
    }
  }

  scroll(by: number): void {
    this.back = Math.max(0, Math.min(this.vt.history.length, this.back + by))
  }

  /** The row at the top of the view, counted from the start of the history. */
  get top(): number {
    return this.vt.history.length - this.back
  }

  /** The wheel, over the terminal. */
  wheel(mouse: Mouse, x: number, y: number): void {
    const up = mouse.action === "scroll-up"
    const bytes = mouseBytes(mouse, x, y, this.vt)
    if (bytes !== "") {
      this.send(bytes)
    } else if (this.vt.alternate) {
      // A pager has no history of its own here: move it as its arrow keys do.
      this.send((this.vt.appCursor ? `\x1bO${up ? "A" : "B"}` : `\x1b[${up ? "A" : "B"}`).repeat(3))
    } else {
      this.scroll(up ? 3 : -3)
    }
  }

  /** The web addresses in view, as the cells of each row they are in. */
  links(rows: number): { x: number; y: number; columns: number; url: string }[] {
    const out: { x: number; y: number; columns: number; url: string }[] = []
    let y = 0
    // A line that started above the view is still one line.
    while (y > -WRAPPED && this.vt.line(this.top + y - 1)?.wraps) {
      y--
    }
    while (y < rows) {
      let text = ""
      // The cell each character of the line is in.
      const cells: [number, number][] = []
      let row = this.vt.line(this.top + y)
      if (row === null) {
        break
      }
      for (let more = true; more && row !== null; y++) {
        for (const [column, value] of row.text.entries()) {
          for (let at = 0; at < value.length; at++) {
            cells.push([column, y])
          }
          text += value
        }
        more = row.wraps && y < rows + WRAPPED
        row = more ? this.vt.line(this.top + y + 1) : row
      }
      for (const part of linkParts([text], text)) {
        for (let at = part.from; at < part.to; at++) {
          const [column, line] = cells[at] ?? [0, 0]
          const last = out.at(-1)
          if (line < 0 || line >= rows) {
            continue
          }
          if (at > part.from && last && last.y === line) {
            last.columns = column + 1 - last.x
          } else {
            out.push({ x: column, y: line, columns: 1, url: part.url })
          }
        }
      }
    }
    return out
  }

  begin(x: number, y: number): void {
    this.from = { row: this.top + y, column: x }
    this.to = null
  }

  extend(x: number, y: number): void {
    this.to = { row: this.top + y, column: x }
  }

  /** The ends of the selection in order, the last one past its cell, or null. */
  chosen(): { from: Place; to: Place } | null {
    const { from, to } = this
    if (from === null || to === null || (from.row === to.row && from.column === to.column)) {
      return null
    }
    const ordered = from.row < to.row || (from.row === to.row && from.column < to.column)
    const [first, last] = ordered ? [from, to] : [to, from]
    return { from: first, to: { row: last.row, column: last.column + 1 } }
  }

  selected(): string {
    const chosen = this.chosen()
    return chosen === null ? "" : this.vt.textBetween(chosen.from, chosen.to)
  }
}

/** How many rows past the view a line is followed. */
const WRAPPED = 20

interface TerminalProps extends RootProps {
  terminal: Terminal
  /** The style of selected text. */
  chosen: number
  onSelect: (text: string) => void
  /** A press that chose nothing, on a web address. */
  onLink: (url: string) => void
}

function createTerminalField() {
  return definePrimitive({
    name: "terminal",
    state: (_context: PrimitiveContext<TerminalProps>) => ({}),
    api: () => ({}),
    slots: (slot, Root) => {
      const Screen = slot("screen", {
        fill: true,
        focusable: () => true,
        keys: (key, field) => {
          field.props.terminal.key(key)
          return true
        },
        mouse: (key, field) => {
          const mouse = key.mouse
          if (!mouse) {
            return false
          }
          const { terminal, onSelect, onLink } = field.props
          const { x, y, columns, rows } = field.rect
          const at = (point: Mouse) => ({ x: Math.max(0, Math.min(columns - 1, point.x - x)), y: Math.max(0, Math.min(rows - 1, point.y - y)) })
          const here = at(mouse)
          if (mouse.action === "scroll-up" || mouse.action === "scroll-down") {
            terminal.wheel(mouse, here.x, here.y)
            return true
          }
          if (mouse.action !== "press") {
            const bytes = mouse.action === "move" ? mouseBytes(mouse, here.x, here.y, terminal.vt) : ""
            if (bytes !== "") {
              terminal.send(bytes)
            }
            return bytes !== ""
          }
          const theirs = terminal.vt.mouse !== 0
          if (!theirs && mouse.button !== "left") {
            return false
          }
          if (theirs) {
            terminal.send(mouseBytes(mouse, here.x, here.y, terminal.vt))
          } else {
            terminal.begin(here.x, here.y)
          }
          capturePointer(
            field.frame,
            (next) => {
              if (!next.mouse) {
                return true
              }
              const point = at(next.mouse)
              if (theirs) {
                const bytes = mouseBytes(next.mouse, point.x, point.y, terminal.vt)
                if (bytes !== "") {
                  terminal.send(bytes)
                }
              } else if (next.mouse.action === "drag") {
                terminal.extend(point.x, point.y)
              } else if (next.mouse.action === "release") {
                const chosen = terminal.selected()
                const link = chosen !== "" || point.x !== here.x || point.y !== here.y ? undefined : terminal.links(rows).find((item) => item.y === here.y && here.x >= item.x && here.x < item.x + item.columns)
                if (link) {
                  onLink(link.url)
                } else {
                  onSelect(chosen)
                }
              }
              return true
            },
            { button: mouse.button === "none" ? "left" : mouse.button },
          )
          return true
        },
        draw: (field) => {
          const { terminal, chosen } = field.props
          const { x, y, columns, rows } = field.rect
          const frame = field.frame
          const vt = terminal.vt
          terminal.fit(columns, rows)
          const styles = vt.styles.map((style) => frame.styles.style(style))
          const range = terminal.chosen()
          for (let line = 0; line < rows; line++) {
            const at = terminal.top + line
            const row = vt.line(at)
            if (row === null) {
              break
            }
            const start = range === null || at < range.from.row || at > range.to.row ? -1 : at === range.from.row ? range.from.column : 0
            const end = range === null || start < 0 ? -1 : at === range.to.row ? range.to.column : columns
            const most = Math.min(columns, row.text.length)
            let from = 0
            while (from < most) {
              const picked = from >= start && from < end
              const style = row.style[from] ?? 0
              let to = from
              let run = ""
              while (to < most && (row.style[to] ?? 0) === style && (to >= start && to < end) === picked) {
                run += row.text[to] ?? " "
                to++
              }
              text(frame, x + from, y + line, run, picked ? chosen : (styles[style] ?? 0), field.rect)
              from = to
            }
          }
          if (field.focused) {
            frame.cursor =
              vt.cursorShown && terminal.back === 0 && !terminal.ended && vt.x < columns && vt.y < rows ? { x: x + vt.x, y: y + vt.y } : null
          }
        },
      })
      return { Root, Screen }
    },
  })
}

/** Where an open terminal is drawn, typed in, and selected from. */
export const TerminalField = createTerminalField()
