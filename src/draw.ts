import { type Frame, text, widthOf } from "tui"
import type { App, Hit } from "./app.ts"
import type { Tone } from "./aside.ts"
import { type Look, SPIN_MS, SPINNER } from "./look.ts"

export function hit(app: App, x: number, y: number, columns: number, rows: number, run: () => void): void {
  const place: Hit = { x, y, columns, rows, run }
  app.hits.push(place)
}

export function spinner(frame: Frame): string {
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
