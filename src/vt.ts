import { type Color, codePointWidth, type StyleInput } from "tui"

/** Rows kept after they leave the top of the screen. */
const HISTORY = 5_000

/** A row of the screen. A wide character's right half is "", and so is the text there. */
export interface VtRow {
  text: string[]
  style: number[]
  /** Whether the row below goes on with the same line, so a copy joins them. */
  wraps: boolean
}

interface Pen {
  fg: Color | undefined
  bg: Color | undefined
  bold: boolean
  dim: boolean
  italic: boolean
  underline: boolean
  inverse: boolean
  strike: boolean
}

interface Saved {
  x: number
  y: number
  pen: Pen
  drawing: boolean
}

const LINES: { [key: string]: string } = {
  "`": "◆", a: "▒", f: "°", g: "±", j: "┘", k: "┐", l: "┌", m: "└", n: "┼", o: "⎺", p: "⎻", q: "─", r: "⎼", s: "⎽",
  t: "├", u: "┤", v: "┴", w: "┬", x: "│", y: "≤", z: "≥", "{": "π", "|": "≠", "}": "£", "~": "·",
}

function plainPen(): Pen {
  return { fg: undefined, bg: undefined, bold: false, dim: false, italic: false, underline: false, inverse: false, strike: false }
}

function hex(value: number): string {
  return Math.max(0, Math.min(255, value)).toString(16).padStart(2, "0")
}

type State = "ground" | "escape" | "csi" | "string" | "charset" | "skip"

/** What a terminal shows after everything written to it: a screen, its history, and its modes. */
export class Vt {
  columns: number
  rows: number
  x = 0
  y = 0
  /** Rows that scrolled off the top, oldest first. */
  history: VtRow[] = []
  screen: VtRow[]
  /** The styles cells refer to by number. */
  styles: StyleInput[] = [{}]
  cursorShown = true
  /** The cursor keys send what a full-screen program asked for. */
  appCursor = false
  bracketed = false
  /** 0, or the mode a program asked the mouse in: 1000, 1002 or 1003. */
  mouse = 0
  mouseSgr = false
  alternate = false
  /** How many rows ever left the top, so a view into the history can stay where it is. */
  scrolled = 0

  private known = new Map<string, number>()
  private pen = plainPen()
  private at = 0
  private top = 0
  private bottom: number
  private wrapNext = false
  private autowrap = true
  private origin = false
  private inserts = false
  private drawing = false
  private saved: Saved | null = null
  private main: { screen: VtRow[]; saved: Saved | null; top: number; bottom: number } | null = null
  private state: State = "ground"
  private held = ""
  private escaped = false
  /** The character just printed, and what it was when an escape began: what `CSI b` repeats. */
  private last = ""
  private repeats = ""
  private tabs = new Set<number>()
  private reply: (data: string) => void

  /** `reply` hears what the terminal answers to a program that asks it something. */
  constructor(columns: number, rows: number, reply: (data: string) => void = () => {}) {
    this.columns = columns
    this.rows = rows
    this.bottom = rows - 1
    this.screen = this.blank(rows)
    this.reply = reply
  }

  private blank(count: number): VtRow[] {
    const out: VtRow[] = []
    for (let index = 0; index < count; index++) {
      out.push({ text: [], style: [], wraps: false })
    }
    return out
  }

  /** Empties the screen and the history, and forgets every mode. */
  reset(): void {
    this.history = []
    this.screen = this.blank(this.rows)
    this.x = 0
    this.y = 0
    this.pen = plainPen()
    this.at = 0
    this.top = 0
    this.bottom = this.rows - 1
    this.wrapNext = false
    this.autowrap = true
    this.origin = false
    this.inserts = false
    this.drawing = false
    this.saved = null
    this.main = null
    this.state = "ground"
    this.held = ""
    this.cursorShown = true
    this.appCursor = false
    this.bracketed = false
    this.mouse = 0
    this.mouseSgr = false
    this.alternate = false
    this.tabs.clear()
  }

  /** The program redraws for its new size, so rows are cut or added, and never laid out again. */
  resize(columns: number, rows: number): void {
    if (columns === this.columns && rows === this.rows) {
      return
    }
    const fit = (screen: VtRow[], cursor: number, keep: boolean): number => {
      let y = cursor
      while (screen.length > rows) {
        // Blank rows under the cursor go first, then the top ones, into the history.
        const last = screen[screen.length - 1]
        if (y < screen.length - 1 && last && last.text.every((cell) => cell === "" || cell === " ")) {
          screen.pop()
          continue
        }
        const gone = screen.shift()
        if (gone && keep) {
          this.remember(gone)
        }
        y = Math.max(0, y - 1)
      }
      while (screen.length < rows) {
        screen.push({ text: [], style: [], wraps: false })
      }
      return y
    }
    this.y = fit(this.screen, this.y, !this.alternate)
    if (this.main !== null) {
      const y = fit(this.main.screen, this.main.saved?.y ?? 0, true)
      this.main.top = 0
      this.main.bottom = rows - 1
      if (this.main.saved !== null) {
        this.main.saved.y = y
      }
    }
    this.columns = columns
    this.rows = rows
    this.top = 0
    this.bottom = rows - 1
    this.x = Math.min(this.x, columns - 1)
    this.y = Math.min(this.y, rows - 1)
    this.wrapNext = false
  }

  private remember(row: VtRow): void {
    this.history.push(row)
    this.scrolled++
    if (this.history.length > HISTORY) {
      this.history.shift()
    }
  }

  write(data: string): void {
    for (let index = 0; index < data.length; index++) {
      const code = data.charCodeAt(index)
      if (this.state === "ground" && code >= 0x20 && code !== 0x7f && (code < 0x80 || code > 0x9f)) {
        let character = data.charAt(index)
        let point = code
        if (code >= 0xd800 && code <= 0xdbff && index + 1 < data.length) {
          index++
          character += data.charAt(index)
          point = character.codePointAt(0) ?? code
        }
        this.print(character, point)
      } else {
        this.step(data.charAt(index), code)
      }
    }
  }

  private step(character: string, code: number): void {
    if (this.state === "string") {
      // A title, a link or a picture: read past it, to its end.
      if (code === 0x07 || (this.escaped && character === "\\")) {
        this.state = "ground"
      }
      this.escaped = code === 0x1b
      return
    }
    if (code === 0x1b) {
      this.state = "escape"
      this.repeats = this.last
      this.last = ""
      this.held = ""
      return
    }
    if (code === 0x18 || code === 0x1a) {
      this.state = "ground"
      return
    }
    if (code < 0x20) {
      this.last = ""
      this.control(code)
      return
    }
    if (code === 0x7f || this.state === "ground") {
      return
    }
    if (this.state === "escape") {
      this.escape(character)
    } else if (this.state === "charset") {
      this.drawing = character === "0"
      this.state = "ground"
    } else if (this.state === "skip") {
      this.state = "ground"
    } else if (code >= 0x40) {
      this.state = "ground"
      this.sequence(character)
    } else if (this.held.length < 256) {
      this.held += character
    }
  }

  private control(code: number): void {
    if (code === 0x0d) {
      this.x = 0
      this.wrapNext = false
    } else if (code === 0x0a || code === 0x0b || code === 0x0c) {
      this.lineFeed()
    } else if (code === 0x08) {
      this.x = Math.max(0, this.x - 1)
      this.wrapNext = false
    } else if (code === 0x09) {
      this.tab(1)
    } else if (code === 0x0e || code === 0x0f) {
      // Shifts between character sets that no program in use depends on.
      this.drawing = false
    }
  }

  private tab(count: number): void {
    for (let left = count; left > 0; left--) {
      let next = this.x + 1
      while (next < this.columns - 1 && !(next % 8 === 0 || this.tabs.has(next))) {
        next++
      }
      this.x = Math.min(this.columns - 1, next)
    }
  }

  private lineFeed(): void {
    this.wrapNext = false
    if (this.y === this.bottom) {
      this.scrollUp(1)
    } else if (this.y < this.rows - 1) {
      this.y++
    }
  }

  private scrollUp(count: number): void {
    for (let left = Math.min(count, this.rows); left > 0; left--) {
      const gone = this.screen.splice(this.top, 1)[0]
      if (gone && this.top === 0 && !this.alternate) {
        this.remember(gone)
      }
      this.screen.splice(this.bottom, 0, this.erased())
    }
  }

  private scrollDown(count: number): void {
    for (let left = Math.min(count, this.rows); left > 0; left--) {
      this.screen.splice(this.bottom, 1)
      this.screen.splice(this.top, 0, this.erased())
    }
  }

  /** The style erased cells get: only the background stays. */
  private bare(): number {
    return this.pen.bg === undefined ? 0 : this.style({ ...plainPen(), bg: this.pen.bg })
  }

  private erased(): VtRow {
    const row: VtRow = { text: [], style: [], wraps: false }
    const style = this.bare()
    for (let x = 0; style !== 0 && x < this.columns; x++) {
      row.text.push(" ")
      row.style.push(style)
    }
    return row
  }

  private style(pen: Pen): number {
    const key = `${pen.fg ?? ""},${pen.bg ?? ""},${pen.bold ? 1 : 0}${pen.dim ? 1 : 0}${pen.italic ? 1 : 0}${pen.underline ? 1 : 0}${pen.inverse ? 1 : 0}${pen.strike ? 1 : 0}`
    if (key === ",,000000") {
      return 0
    }
    const found = this.known.get(key)
    if (found !== undefined) {
      return found
    }
    const made: StyleInput = {}
    if (pen.fg !== undefined) {
      made.fg = pen.fg
    }
    if (pen.bg !== undefined) {
      made.bg = pen.bg
    }
    if (pen.bold) {
      made.bold = true
    }
    if (pen.dim) {
      made.dim = true
    }
    if (pen.italic) {
      made.italic = true
    }
    if (pen.underline) {
      made.underline = true
    }
    if (pen.inverse) {
      made.inverse = true
    }
    if (pen.strike) {
      made.strikethrough = true
    }
    this.styles.push(made)
    this.known.set(key, this.styles.length - 1)
    return this.styles.length - 1
  }

  private row(y: number): VtRow {
    const row = this.screen[y]
    if (row) {
      return row
    }
    const made: VtRow = { text: [], style: [], wraps: false }
    this.screen[y] = made
    return made
  }

  private pad(row: VtRow, to: number): void {
    while (row.text.length < to) {
      row.text.push(" ")
      row.style.push(0)
    }
  }

  /** Clears a wide character that starts before `x` and ends on it. */
  private cut(row: VtRow, x: number): void {
    if (row.text[x] === "" && x > 0) {
      row.text[x - 1] = " "
      row.text[x] = " "
    }
  }

  /** Clears both halves of a wide character that a write to one of them would cut. */
  private mend(row: VtRow, x: number): void {
    this.cut(row, x)
    if (row.text[x + 1] === "") {
      row.text[x + 1] = " "
    }
  }

  /** Drops what an insert pushed over the edge, and the half of a wide character it left. */
  private trim(row: VtRow): void {
    const cut = row.text[this.columns] === ""
    row.text.length = Math.min(row.text.length, this.columns)
    row.style.length = row.text.length
    if (cut) {
      row.text[this.columns - 1] = " "
    }
  }

  private print(character: string, point: number): void {
    const shown = this.drawing && point < 0x80 ? (LINES[character] ?? character) : character
    const width = point < 0x7f ? 1 : codePointWidth(point)
    if (width === 0) {
      this.combine(character)
      return
    }
    if (this.wrapNext && this.autowrap) {
      this.row(this.y).wraps = true
      this.x = 0
      this.lineFeed()
    }
    if (width === 2 && this.x === this.columns - 1) {
      if (!this.autowrap || this.columns < 2) {
        return
      }
      this.row(this.y).wraps = true
      this.x = 0
      this.lineFeed()
    }
    const row = this.row(this.y)
    this.pad(row, this.x)
    if (this.inserts) {
      this.cut(row, this.x)
      row.text.splice(this.x, 0, ...(width === 2 ? [" ", " "] : [" "]))
      row.style.splice(this.x, 0, ...(width === 2 ? [0, 0] : [0]))
      this.trim(row)
    } else {
      this.mend(row, this.x)
      if (width === 2) {
        this.mend(row, this.x + 1)
      }
    }
    row.text[this.x] = shown
    row.style[this.x] = this.at
    if (width === 2) {
      row.text[this.x + 1] = ""
      row.style[this.x + 1] = this.at
    }
    this.last = shown
    if (this.x + width >= this.columns) {
      this.x = this.columns - 1
      this.wrapNext = true
    } else {
      this.x += width
      this.wrapNext = false
    }
  }

  /** Adds an accent or a joiner to the character before the cursor. */
  private combine(character: string): void {
    const row = this.row(this.y)
    let x = this.wrapNext ? this.x : this.x - 1
    if (row.text[x] === "") {
      x--
    }
    const before = row.text[x]
    if (before !== undefined && before.length < 16) {
      row.text[x] = before + character
      this.last = before + character
    }
  }

  private escape(character: string): void {
    this.state = "ground"
    if (character === "[") {
      this.state = "csi"
      this.held = ""
    } else if (character === "]" || character === "P" || character === "X" || character === "^" || character === "_") {
      this.state = "string"
      this.escaped = false
    } else if (character === "(") {
      this.state = "charset"
    } else if (character === ")" || character === "*" || character === "+" || character === "#" || character === "%" || character === " ") {
      this.state = "skip"
    } else if (character === "7") {
      this.save()
    } else if (character === "8") {
      this.restore()
    } else if (character === "D") {
      this.lineFeed()
    } else if (character === "E") {
      this.x = 0
      this.lineFeed()
    } else if (character === "M") {
      this.wrapNext = false
      if (this.y === this.top) {
        this.scrollDown(1)
      } else {
        this.y = Math.max(0, this.y - 1)
      }
    } else if (character === "H") {
      this.tabs.add(this.x)
    } else if (character === "c") {
      this.reset()
    }
  }

  private save(): void {
    this.saved = { x: this.x, y: this.y, pen: { ...this.pen }, drawing: this.drawing }
  }

  private restore(): void {
    const saved = this.saved
    this.x = Math.min(this.columns - 1, saved?.x ?? 0)
    this.y = Math.min(this.rows - 1, saved?.y ?? 0)
    this.pen = saved === null ? plainPen() : { ...saved.pen }
    this.drawing = saved?.drawing ?? false
    this.at = this.style(this.pen)
    this.wrapNext = false
  }

  private move(x: number, y: number): void {
    const from = this.origin ? this.top : 0
    const to = this.origin ? this.bottom : this.rows - 1
    this.x = Math.max(0, Math.min(this.columns - 1, x))
    this.y = Math.max(from, Math.min(to, y))
    this.wrapNext = false
  }

  private slide(x: number): void {
    this.x = Math.max(0, Math.min(this.columns - 1, x))
    this.wrapNext = false
  }

  /** Moves the cursor by rows, and not out of the region that scrolls. */
  private rise(by: number): void {
    this.wrapNext = false
    this.y =
      by < 0
        ? Math.max(this.y >= this.top ? this.top : 0, this.y + by)
        : Math.min(this.y <= this.bottom ? this.bottom : this.rows - 1, this.y + by)
  }

  /** Ends a CSI sequence: its parameters are in `held`. */
  private sequence(final: string): void {
    const mark = /^[<=>?]/.exec(this.held)?.[0] ?? ""
    const body = this.held.slice(mark.length)
    const between = /[ -/]+$/.exec(body)?.[0] ?? ""
    const params = body.slice(0, body.length - between.length)
    const numbers = params.split(";").map((part) => {
      const value = Number.parseInt(part, 10)
      return Number.isFinite(value) ? value : -1
    })
    const count = Math.max(1, numbers[0] ?? 1)
    if (between !== "") {
      if (between === "!" && final === "p") {
        this.soften()
      } else if (between === "$" && final === "p" && mark === "?") {
        this.reply(`\x1b[?${numbers[0] ?? 0};${this.mode(numbers[0] ?? 0)}$y`)
      }
      return
    }
    if (mark === "?") {
      if (final === "h" || final === "l") {
        for (const value of numbers) {
          this.setMode(value, final === "h")
        }
      }
      return
    }
    if (mark === ">" && final === "c") {
      this.reply("\x1b[>0;0;0c")
      return
    }
    if (mark !== "") {
      return
    }
    switch (final) {
      case "m":
        this.rendition(params)
        break
      case "A":
        this.rise(-count)
        break
      case "B":
      case "e":
        this.rise(count)
        break
      case "C":
      case "a":
        this.slide(this.x + count)
        break
      case "D":
        this.slide(this.x - count)
        break
      case "E":
        this.x = 0
        this.rise(count)
        break
      case "F":
        this.x = 0
        this.rise(-count)
        break
      case "G":
      case "`":
        this.slide(count - 1)
        break
      case "d":
        this.move(this.x, count - 1 + (this.origin ? this.top : 0))
        break
      case "H":
      case "f":
        this.move(Math.max(1, numbers[1] ?? 1) - 1, count - 1 + (this.origin ? this.top : 0))
        break
      case "I":
        this.tab(count)
        break
      case "Z":
        for (let left = count; left > 0 && this.x > 0; left--) {
          this.x = Math.max(0, Math.floor((this.x - 1) / 8) * 8)
        }
        break
      case "J":
        this.eraseScreen(Math.max(0, numbers[0] ?? 0))
        break
      case "K":
        this.eraseLine(Math.max(0, numbers[0] ?? 0))
        break
      case "X":
        this.wrapNext = false
        this.erase(this.y, this.x, this.x + count)
        break
      case "P": {
        this.wrapNext = false
        const row = this.row(this.y)
        this.cut(row, this.x)
        this.cut(row, this.x + count)
        row.text.splice(this.x, count)
        row.style.splice(this.x, count)
        break
      }
      case "@": {
        this.wrapNext = false
        const row = this.row(this.y)
        this.pad(row, this.x)
        this.cut(row, this.x)
        for (let left = Math.min(count, this.columns); left > 0; left--) {
          row.text.splice(this.x, 0, " ")
          row.style.splice(this.x, 0, this.bare())
        }
        this.trim(row)
        break
      }
      case "L":
      case "M":
        if (this.y >= this.top && this.y <= this.bottom) {
          for (let left = Math.min(count, this.rows); left > 0; left--) {
            this.screen.splice(final === "L" ? this.bottom : this.y, 1)
            this.screen.splice(final === "L" ? this.y : this.bottom, 0, this.erased())
          }
          this.x = 0
          this.wrapNext = false
        }
        break
      case "S":
        this.scrollUp(count)
        break
      case "T":
        this.scrollDown(count)
        break
      case "r": {
        const top = count - 1
        const bottom = Math.min(this.rows, (numbers[1] ?? -1) > 0 ? (numbers[1] ?? this.rows) : this.rows) - 1
        if (top < bottom) {
          this.top = top
          this.bottom = bottom
          this.move(0, this.origin ? top : 0)
        }
        break
      }
      case "s":
        this.save()
        break
      case "u":
        this.restore()
        break
      case "h":
      case "l":
        if (numbers.includes(4)) {
          this.inserts = final === "h"
        }
        break
      case "b":
        for (let left = Math.min(count, this.columns * this.rows); left > 0 && this.repeats !== ""; left--) {
          this.print(this.repeats, this.repeats.codePointAt(0) ?? 32)
        }
        this.last = ""
        break
      case "g":
        if (numbers[0] === 3) {
          this.tabs.clear()
        } else {
          this.tabs.delete(this.x)
        }
        break
      case "n":
        if (numbers[0] === 5) {
          this.reply("\x1b[0n")
        } else if (numbers[0] === 6) {
          this.reply(`\x1b[${this.y + 1 - (this.origin ? this.top : 0)};${this.x + 1}R`)
        }
        break
      case "c":
        this.reply("\x1b[?62;22c")
        break
      default:
        break
    }
  }

  private soften(): void {
    this.top = 0
    this.bottom = this.rows - 1
    this.origin = false
    this.inserts = false
    this.autowrap = true
    this.cursorShown = true
    this.appCursor = false
    this.pen = plainPen()
    this.at = 0
  }

  /** What a program that asks for a mode hears: 1 set, 2 not, 0 unknown. */
  private mode(value: number): number {
    const known: { [key: number]: boolean } = {
      1: this.appCursor,
      6: this.origin,
      7: this.autowrap,
      25: this.cursorShown,
      1000: this.mouse === 1000,
      1002: this.mouse === 1002,
      1003: this.mouse === 1003,
      1006: this.mouseSgr,
      1049: this.alternate,
      2004: this.bracketed,
    }
    const on = known[value]
    return on === undefined ? 0 : on ? 1 : 2
  }

  private setMode(value: number, on: boolean): void {
    if (value === 1) {
      this.appCursor = on
    } else if (value === 6) {
      this.origin = on
      this.move(0, on ? this.top : 0)
    } else if (value === 7) {
      this.autowrap = on
    } else if (value === 25) {
      this.cursorShown = on
    } else if (value === 1000 || value === 1002 || value === 1003) {
      this.mouse = on ? value : 0
    } else if (value === 1006) {
      this.mouseSgr = on
    } else if (value === 2004) {
      this.bracketed = on
    } else if (value === 1048) {
      if (on) {
        this.save()
      } else {
        this.restore()
      }
    } else if (value === 47 || value === 1047 || value === 1049) {
      this.setAlternate(on, value === 1049)
    }
  }

  private setAlternate(on: boolean, cursor: boolean): void {
    if (on === this.alternate) {
      if (!on && cursor) {
        this.restore()
      }
      return
    }
    if (on) {
      if (cursor) {
        this.save()
      }
      this.main = { screen: this.screen, saved: this.saved, top: this.top, bottom: this.bottom }
      this.screen = this.blank(this.rows)
      this.saved = null
      this.top = 0
      this.bottom = this.rows - 1
    } else if (this.main !== null) {
      this.screen = this.main.screen
      this.saved = this.main.saved
      this.top = this.main.top
      this.bottom = this.main.bottom
      this.main = null
      if (cursor) {
        this.restore()
      }
    }
    this.alternate = on
    this.wrapNext = false
  }

  private erase(y: number, from: number, to: number): void {
    const row = this.row(y)
    const style = this.bare()
    const end = Math.min(this.columns, to)
    if (style === 0 && end >= row.text.length) {
      if (from < row.text.length) {
        this.mend(row, from)
        row.text.length = from
        row.style.length = from
      }
      return
    }
    this.pad(row, from)
    for (let x = from; x < end; x++) {
      if (x < row.text.length) {
        this.mend(row, x)
      }
      row.text[x] = " "
      row.style[x] = style
    }
  }

  private eraseLine(what: number): void {
    this.wrapNext = false
    const row = this.row(this.y)
    if (what === 0) {
      this.erase(this.y, this.x, this.columns)
      row.wraps = false
    } else if (what === 1) {
      this.erase(this.y, 0, this.x + 1)
    } else {
      this.erase(this.y, 0, this.columns)
      row.wraps = false
    }
  }

  private eraseScreen(what: number): void {
    if (what === 3) {
      this.history = []
      return
    }
    const from = what === 0 ? this.y + 1 : 0
    const to = what === 1 ? this.y : this.rows
    if (what !== 2) {
      this.eraseLine(what)
    }
    for (let y = from; y < to; y++) {
      this.screen[y] = this.erased()
    }
    this.wrapNext = false
  }

  private rendition(params: string): void {
    const parts = params.split(";")
    let pen = this.pen
    for (let index = 0; index < parts.length; index++) {
      const part = parts[index] ?? ""
      const inner = part.split(":").map((value) => Number.parseInt(value, 10))
      const code = Number.isFinite(inner[0] ?? Number.NaN) ? (inner[0] ?? 0) : 0
      if (code === 38 || code === 48) {
        let color: Color | undefined
        if (inner.length > 1) {
          // One argument, such as 38:2::255:0:0 or 38:5:12.
          const values = inner.slice(2).filter((value) => Number.isFinite(value))
          if (inner[1] === 5) {
            color = values.length > 0 ? values[0] : undefined
          } else if (values.length >= 3) {
            color = `#${values.slice(-3).map(hex).join("")}`
          }
        } else {
          const kind = Number.parseInt(parts[index + 1] ?? "", 10)
          if (kind === 5) {
            color = Number.parseInt(parts[index + 2] ?? "", 10) || 0
            index += 2
          } else if (kind === 2) {
            color = `#${[2, 3, 4].map((offset) => hex(Number.parseInt(parts[index + offset] ?? "", 10) || 0)).join("")}`
            index += 4
          }
        }
        if (code === 38) {
          pen.fg = color
        } else {
          pen.bg = color
        }
      } else if (code === 0) {
        pen = plainPen()
        this.pen = pen
      } else if (code === 1) {
        pen.bold = true
      } else if (code === 2) {
        pen.dim = true
      } else if (code === 3) {
        pen.italic = true
      } else if (code === 4) {
        pen.underline = inner[1] !== 0
      } else if (code === 7) {
        pen.inverse = true
      } else if (code === 9) {
        pen.strike = true
      } else if (code === 21) {
        pen.underline = true
      } else if (code === 22) {
        pen.bold = false
        pen.dim = false
      } else if (code === 23) {
        pen.italic = false
      } else if (code === 24) {
        pen.underline = false
      } else if (code === 27) {
        pen.inverse = false
      } else if (code === 29) {
        pen.strike = false
      } else if (code >= 30 && code <= 37) {
        pen.fg = code - 30
      } else if (code === 39) {
        pen.fg = undefined
      } else if (code >= 40 && code <= 47) {
        pen.bg = code - 40
      } else if (code === 49) {
        pen.bg = undefined
      } else if (code >= 90 && code <= 97) {
        pen.fg = code - 82
      } else if (code >= 100 && code <= 107) {
        pen.bg = code - 92
      }
    }
    this.at = this.style(this.pen)
  }

  /** The row at `at`, counted from the start of the history. */
  line(at: number): VtRow | null {
    const past = this.history.length
    if (at < 0 || at >= past + this.screen.length) {
      return null
    }
    const row = at < past ? this.history[at] : this.screen[at - past]
    return row ?? null
  }

  get total(): number {
    return this.history.length + this.screen.length
  }

  /** The text between two places, each a row counted from the start of the history and a column. */
  textBetween(from: { row: number; column: number }, to: { row: number; column: number }): string {
    let out = ""
    for (let at = from.row; at <= to.row; at++) {
      const row = this.line(at)
      if (row === null) {
        break
      }
      const start = at === from.row ? from.column : 0
      const end = at === to.row ? to.column : row.text.length
      const part = row.text.slice(start, end).join("")
      out += at < to.row && !row.wraps ? `${part.trimEnd()}\n` : part
    }
    return out.trimEnd()
  }
}
