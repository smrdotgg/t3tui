import { capturePointer, createMultilineEditing, definePrimitive, type Frame, type Key, type PrimitiveContext, type Rect, type RootProps, scrollIntoView, text, textIndexAt, textRowOf, type TextRow, widthOf, wrapTextRows } from "tui"

const editing = createMultilineEditing()
/** Presses this close together, on one spot, are a double click. */
const CLICK_MS = 400

/** Wide enough that no line wraps. */
const ONE_LINE = 100_000

const MOVES = new Set(["left", "right", "up", "down", "home", "end"])

function without(key: Key, name: Key["name"], shift: boolean): Key {
  return { name, text: key.text, base: key.base, event: key.event, ctrl: key.ctrl, alt: key.alt, shift, alone: key.alone }
}

/** The message being written: its text, the cursor, and what is selected. */
export class Editor {
  value = ""
  cursor = 0
  /** Where the selection started, or -1. The cursor is its other end. */
  private anchor = -1
  private goal = -1
  private columns = 80
  /** The first row in view, or the first column of a field with a single line. */
  offset = 0
  single = false
  /** Called when the mouse goes down in it. */
  onPress: () => void = () => {}
  private changed: (value: string) => void
  private laid: TextRow[] = []
  private laidFor = ""
  private laidAt = 0
  private clicks = 0
  private clickAt = 0
  private clickIndex = -1

  constructor(changed: (value: string) => void) {
    this.changed = changed
  }

  /** Puts other text in, with the cursor at its end. */
  load(value: string): void {
    this.value = value
    this.cursor = value.length
    this.anchor = -1
    this.goal = -1
  }

  rows(columns: number): TextRow[] {
    if (this.laidAt !== columns || this.laidFor !== this.value) {
      this.laid = wrapTextRows(this.value, columns)
      this.laidFor = this.value
      this.laidAt = columns
    }
    this.columns = columns
    return this.laid
  }

  /** The selection's ends, in the order of the text. Equal when nothing is selected. */
  range(): { from: number; to: number } {
    return this.anchor < 0
      ? { from: this.cursor, to: this.cursor }
      : { from: Math.min(this.anchor, this.cursor), to: Math.max(this.anchor, this.cursor) }
  }

  selected(): string {
    const { from, to } = this.range()
    return this.value.slice(from, to)
  }

  select(from: number, to: number): void {
    this.anchor = from
    this.cursor = to
    this.goal = -1
  }

  selectNone(): boolean {
    const had = this.selected() !== ""
    this.anchor = -1
    return had
  }

  /** Puts text where the cursor is, over what is selected. */
  insert(value: string): void {
    const { from, to } = this.range()
    this.value = this.value.slice(0, from) + value + this.value.slice(to)
    this.cursor = from + value.length
    this.anchor = -1
    this.goal = -1
    this.changed(this.value)
  }

  /** What a key does to the text. True when it did something. */
  edit(key: Key): boolean {
    const chosen = this.selected() !== ""
    if (MOVES.has(key.name)) {
      if (key.shift) {
        if (this.anchor < 0) {
          this.anchor = this.cursor
        }
        this.apply(without(key, key.name, false))
        return true
      }
      if (chosen && !key.ctrl && !key.alt && (key.name === "left" || key.name === "right")) {
        const { from, to } = this.range()
        this.cursor = key.name === "left" ? from : to
        this.anchor = -1
        this.goal = -1
        return true
      }
      this.anchor = -1
      return this.apply(key)
    }
    if (chosen) {
      const erases = key.name === "backspace" || key.name === "delete"
      const types = key.name === "paste" || key.name === "enter" || key.name === "newline" || (key.name === "char" && !key.ctrl && !key.alt)
      if (erases || types) {
        this.insert("")
      }
      if (erases) {
        return true
      }
    }
    const did = this.apply(key)
    if (did) {
      this.anchor = -1
    }
    return did
  }

  private apply(key: Key): boolean {
    const next = editing.edit({ value: this.value, cursor: this.cursor, goal: this.goal }, this.columns, key)
    if (next === null) {
      return false
    }
    this.goal = next.goal
    this.cursor = next.cursor
    if (next.value !== this.value) {
      this.value = next.value
      this.changed(next.value)
    }
    return true
  }

  private indexAt(row: number, column: number): number {
    const rows = this.rows(this.columns)
    if (this.single) {
      return rows[0] ? textIndexAt(this.value, rows[0], Math.max(0, this.offset + column)) : 0
    }
    const at = this.offset + row
    if (at < 0) {
      return 0
    }
    const found = rows[at]
    return found ? textIndexAt(this.value, found, Math.max(0, column)) : this.value.length
  }

  /** The mouse went down: one click puts the cursor, two choose a word, three a line. */
  press(row: number, column: number): void {
    this.onPress()
    const index = this.indexAt(row, column)
    const now = Date.now()
    this.clicks = index === this.clickIndex && now - this.clickAt < CLICK_MS ? (this.clicks % 3) + 1 : 1
    this.clickAt = now
    this.clickIndex = index
    if (this.clicks === 1) {
      this.select(index, index)
      return
    }
    const part = this.clicks === 2 ? /\s/ : /\n/
    let from = index
    let to = index
    while (from > 0 && !part.test(this.value.charAt(from - 1))) {
      from--
    }
    while (to < this.value.length && !part.test(this.value.charAt(to))) {
      to++
    }
    this.select(from, to)
  }

  /** The mouse moved with its button down. */
  drag(row: number, column: number): void {
    this.cursor = this.indexAt(row, column)
    this.goal = -1
    // Moving off a word that a double click chose is a drag, and not the start of a third click.
    this.clickIndex = -1
  }
}

interface EditorProps extends RootProps {
  editor: Editor
  placeholder: string
  plain: number
  dim: number
  chosen: number
  onSubmit: () => void
}

/** The part of a single line that fits, moved so the cursor is in it. */
function sideways(editor: Editor, columns: number): TextRow {
  const value = editor.value
  const whole = editor.rows(ONE_LINE)[0] ?? { start: 0, end: 0 }
  const column = widthOf(value.slice(0, editor.cursor))
  const wanted = scrollIntoView(editor.offset, column, columns, widthOf(value) + 1)
  const start = textIndexAt(value, whole, wanted)
  editor.offset = widthOf(value.slice(0, start))
  return { start, end: textIndexAt(value, whole, editor.offset + columns) }
}

/** Draws a single line with its selection, and gives the column of the cursor in it. */
export function drawLine(frame: Frame, editor: Editor, rect: Rect, plain: number, chosen: number): number {
  const { x, y, columns } = rect
  const line = sideways(editor, columns)
  const { from, to } = editor.range()
  const start = Math.max(line.start, Math.min(line.end, from))
  const end = Math.max(line.start, Math.min(line.end, to))
  const value = editor.value
  let next = text(frame, x, y, value.slice(line.start, start), plain, rect)
  next = text(frame, next, y, value.slice(start, end), chosen, rect)
  text(frame, next, y, value.slice(end, line.end), plain, rect)
  return x + Math.min(Math.max(0, columns - 1), widthOf(value.slice(line.start, editor.cursor)))
}

function createEditorField() {
  return definePrimitive({
    name: "editor",
    state: (_context: PrimitiveContext<EditorProps>) => ({}),
    api: () => ({}),
    slots: (slot, Root) => {
      const Field = slot("field", {
        fill: true,
        focusable: () => true,
        keys: (key, field) => {
          // Enter inside a burst is a paste from a terminal that does not mark one: a new line.
          if (key.name === "enter" && key.alone && !key.shift && !key.alt && !key.ctrl) {
            field.props.onSubmit()
            return true
          }
          return field.props.editor.edit(key)
        },
        mouse: (key, field) => {
          const mouse = key.mouse
          if (mouse?.action !== "press" || mouse.button !== "left") {
            return false
          }
          const editor = field.props.editor
          const { x, y } = field.rect
          editor.press(mouse.y - y, mouse.x - x)
          capturePointer(
            field.frame,
            (next) => {
              if (next.mouse?.action === "drag") {
                editor.drag(next.mouse.y - y, next.mouse.x - x)
              }
              return true
            },
            { button: "left" },
          )
          return true
        },
        draw: (field) => {
          const { x, y, columns, rows: room } = field.rect
          const { editor, plain, dim, chosen } = field.props
          const frame = field.frame
          const value = editor.value
          if (value === "") {
            text(frame, x, y, field.props.placeholder, dim, field.rect)
          }
          const rows = editor.single ? [sideways(editor, columns)] : editor.rows(Math.max(1, columns))
          const at = editor.single ? 0 : textRowOf(rows, editor.cursor)
          const offset = editor.single ? 0 : scrollIntoView(editor.offset, at, room, rows.length)
          if (!editor.single) {
            editor.offset = offset
          }
          const { from, to } = editor.range()
          for (let row = 0; row < room && offset + row < rows.length; row++) {
            const line = rows[offset + row]
            if (!line) {
              break
            }
            const start = Math.max(line.start, Math.min(line.end, from))
            const end = Math.max(line.start, Math.min(line.end, to))
            let next = text(frame, x, y + row, value.slice(line.start, start), plain, field.rect)
            if (from < to) {
              // A chosen line break shows as a space, or a chosen empty line would not show.
              const breaks = from <= line.end && to > line.end && value.charAt(line.end) === "\n"
              next = text(frame, next, y + row, value.slice(start, end) + (breaks ? " " : ""), chosen, field.rect)
            }
            text(frame, next, y + row, value.slice(end, line.end), plain, field.rect)
          }
          if (field.focused && at >= offset && at < offset + room) {
            const line = rows[at]
            const column = line ? widthOf(value.slice(line.start, editor.cursor)) : 0
            frame.cursor = { x: x + Math.min(Math.max(0, columns - 1), column), y: y + at - offset }
          }
        },
      })
      return { Root, Field }
    },
  })
}

/** The field an `Editor` is drawn and typed in. tui's own `Textarea` has no selection. */
export const EditorField = createEditorField()
