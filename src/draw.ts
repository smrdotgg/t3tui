import { drawBox, fill, type Frame, text, widthOf } from "tui"
import type { App, Hit } from "./app.ts"
import type { Tone } from "./aside.ts"
import { type Look, SPIN_MS, SPINNER } from "./look.ts"
import { cut } from "./transcript.ts"

/** Makes a place press something. Places of one `group` light up together under the mouse. `text` is on what a drag chooses. */
export function hit(app: App, x: number, y: number, columns: number, rows: number, run: () => void, group = "", on: { text?: boolean; link?: string; within?: string; tip?: string; keys?: string } = {}): void {
  const place: Hit = { x, y, columns, rows, run, group, shows: true, text: on.text === true, link: on.link ?? "", within: on.within ?? "", tip: on.tip ?? "", keys: on.keys ?? "" }
  app.hits.push(place)
}

/** Takes the presses on what is not a button: the inside of a box, or what is behind one. */
export function cover(app: App, x: number, y: number, columns: number, rows: number, run: () => void): void {
  const place: Hit = { x, y, columns, rows, run, group: "", shows: false, text: false, link: "", within: "", tip: "", keys: "" }
  app.hits.push(place)
}

const hex = (value: number) => Math.max(0, Math.min(255, Math.round(value))).toString(16).padStart(2, "0")

/** The background under the mouse, one step past that of a chosen row, or "" where none shows. */
function litBack(frame: Frame): string {
  const back = frame.background
  if (frame.tint === null || back === null) {
    return ""
  }
  const red = Number.parseInt(back.slice(1, 3), 16)
  const green = Number.parseInt(back.slice(3, 5), 16)
  const blue = Number.parseInt(back.slice(5, 7), 16)
  const dark = red * 0.2126 + green * 0.7152 + blue * 0.0722 < 128
  const toward = dark ? 255 : 0
  const part = dark ? 0.19 : 0.13
  return `${hex(red + (toward - red) * part)}${hex(green + (toward - green) * part)}${hex(blue + (toward - blue) * part)}`
}

const colorOf = (value: number): "default" | number | `#${string}` =>
  value < 0 ? "default" : value >= RGB ? `#${(value - RGB).toString(16).padStart(6, "0")}` : value

/** Lights up what the mouse is over, so it shows that it can be pressed. Drawn last. */
export function drawOver(app: App, frame: Frame): void {
  const { x, y } = frame.pointer
  app.over = app.focused ? app.overAt(x, y) : ""
  app.point(app.over === "divider" || app.over === "aside-divider" || app.resizing !== "" ? "ew-resize" : app.carried !== null ? "grabbing" : app.over === "rename" ? "text" : app.over === "" ? "default" : "pointer")
  if (app.over === "") {
    return
  }
  const cells = frame.cells
  const styles = frame.styles
  const back = litBack(frame)
  const under = app.hitAt(x, y)
  const lit = new Map<number, number>()
  for (const place of app.hits) {
    if (place !== under && (place.group === "" || (place.group !== app.over && place.group !== under?.within))) {
      continue
    }
    for (let row = Math.max(0, place.y); row < Math.min(cells.rows, place.y + place.rows); row++) {
      for (let column = Math.max(0, place.x); column < Math.min(cells.columns, place.x + place.columns); column++) {
        const at = row * cells.columns + column
        const id = cells.styles[at] ?? 0
        const blank = (cells.chars[at] ?? 32) <= 32
        if (id >= PACKED || (back === "" && blank)) {
          continue
        }
        // Without a color of its own the mouse can only underline what is there.
        const line = back === "" && (cells.chars[at] ?? 0) >= 0x2500 && (cells.chars[at] ?? 0) < 0x2580
        if (line) {
          // Underlined, the divider would look like a ladder.
          cells.styles[at] = styles.style({ fg: 5, bold: true })
          continue
        }
        const known = lit.get(id)
        if (known !== undefined) {
          cells.styles[at] = known
          continue
        }
        const traits = styles.attributes[id] ?? 0
        const next = styles.style({
          fg: colorOf(styles.foregrounds[id] ?? -1),
          bg: back === "" ? colorOf(styles.backgrounds[id] ?? -1) : `#${back}`,
          bold: (traits & BOLD) !== 0,
          italic: (traits & ITALIC) !== 0,
          underline: back === "" || (traits & UNDERLINE) !== 0,
          // What is underlined already, as a link is, turns around instead.
          inverse: (back === "" && (traits & UNDERLINE) !== 0) !== ((traits & INVERSE) !== 0),
          strikethrough: (traits & STRIKETHROUGH) !== 0,
          link: styles.links[id] ?? "",
        })
        lit.set(id, next)
        cells.styles[at] = next
      }
    }
  }
}

/** Says what the button does that the mouse rests on, with its shortcut. */
export function drawTip(app: App, look: Look): void {
  const tip = app.tip
  const place = tip === null ? null : app.hitAt(tip.x, tip.y)
  if (tip === null || place === null || place.tip === "" || app.over !== tip.over) {
    return
  }
  const frame = look.frame
  const { columns, rows } = frame.rect
  const keys = place.keys === "" ? 0 : widthOf(place.keys) + 3
  const label = cut(place.tip, Math.max(8, Math.min(64, columns - 6) - keys))
  const width = widthOf(label) + keys + 4
  const x = Math.max(0, Math.min(columns - width, tip.x + 1))
  // What is chosen stays in sight below its buttons.
  const above = tip.y >= 3 && (tip.y + 4 > rows || place.group.startsWith("popup:"))
  const y = above ? tip.y - 3 : tip.y + 1
  const area = { x, y, columns: width, rows: 3 }
  fill(frame.cells, area, look.plain)
  drawBox(frame.cells, area, { border: "rounded", style: look.dim })
  const next = text(frame, x + 2, y + 1, label, look.plain)
  text(frame, next + 3, y + 1, place.keys, look.accent)
}

/** Says that there is a newer t3tui, at the right end of a row, and gives where that begins. */
export function drawUpdate(app: App, look: Look, right: number, y: number): number {
  const state = app.updates?.state ?? ""
  if (state === "") {
    return right
  }
  const label = state === "restart" ? " Restart to update " : "Update available"
  const from = rightText(look.frame, right, y, label, state === "restart" ? look.raisedAccent : look.accent)
  hit(app, from, y, widthOf(label), 1, () => app.pressUpdate(), "", {
    tip: state === "restart" ? `Open ${app.updates?.installed ?? ""} here, with your thread and what you wrote` : `${app.updates?.released ?? ""} is out. Click to copy the command: t3tui update`,
  })
  return from
}

// How tui keeps a style: traits as bits, a color as its number, and a pair of colors in the id itself.
const BOLD = 1
const ITALIC = 4
const UNDERLINE = 8
const INVERSE = 16
const STRIKETHROUGH = 32
const RGB = 0x1000000
const PACKED = 0x80000000

let spun = false

/** Whether a spinner was drawn since this was last asked. */
export function spinnerDrawn(): boolean {
  const was = spun
  spun = false
  return was
}

export function spinner(frame: Frame): string {
  spun = true
  return SPINNER[Math.floor(frame.time / SPIN_MS) % SPINNER.length] ?? "·"
}

/** Text that ends at the column before `right`. Returns the column it starts on. */
export function rightText(frame: Frame, right: number, y: number, value: string, style: number): number {
  const x = right - widthOf(value)
  text(frame, x, y, value, style)
  return x
}

export function toneOf(look: Look, tone: Tone): number {
  switch (tone) {
    case "accent":
      return look.accent
    case "good":
    case "add":
      return look.good
    case "bad":
      return look.bad
    case "warn":
      return look.warn
    case "dim":
      return look.dim
    default:
      return look.plain
  }
}

/** A mark's color over a chosen row's background. */
export function overlay(look: Look, style: number, under: number): number {
  if (under !== look.chosen || look.frame.tint === null) {
    return style
  }
  const fg = style === look.accent ? 5 : style === look.good ? 2 : style === look.bad ? 1 : style === look.warn ? 3 : undefined
  return fg === undefined ? under : look.frame.styles.style({ ...look.frame.tint, fg })
}
