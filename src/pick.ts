import { textIndexAt, widthOf } from "tui"
import type { Layout } from "./app.ts"
import type { Block, Row } from "./transcript.ts"

/** A cell of the transcript, which stays with its text as that scrolls or grows. */
export interface Spot {
  block: string
  row: number
  column: number
}

/** Text chosen with the mouse. Both ends are in it, whichever comes first. */
export interface Pick {
  from: Spot
  to: Spot
  /** Whether it takes only messages, and passes over the work between them. */
  said: boolean
}

/** A piece of a row: string indexes, the end not included. */
export interface Part {
  from: number
  to: number
}

interface Place {
  block: number
  row: number
  column: number
}

export const plainOf = (row: Row): string => row.line.map((span) => span.text).join("")

/** The block and row at a row of the screen: the nearest one, where that is between two. */
export function spotAt(layout: Layout, x: number, y: number): Spot | null {
  const at = y - layout.y + layout.top - layout.shift
  let found: Spot | null = null
  for (let index = 0; index < layout.blocks.length; index++) {
    const block = layout.blocks[index]
    const start = layout.starts[index] ?? 0
    if (!block || block.rows.length === 0 || block.id.startsWith("~")) {
      continue
    }
    if (at < start) {
      return found ?? { block: block.id, row: 0, column: 0 }
    }
    const row = at - start
    // Past the last row, the choice reaches to the end of it.
    found = row < block.rows.length ? { block: block.id, row, column: Math.max(0, x - layout.x) } : { block: block.id, row: block.rows.length - 1, column: layout.columns }
  }
  return found
}

function placeOf(layout: Layout, spot: Spot): Place | null {
  const block = layout.blocks.findIndex((item) => item.id === spot.block)
  return block < 0 ? null : { block, row: spot.row, column: spot.column }
}

/** The ends of a choice in the order of the text, or null when one is no longer there. */
export function ends(layout: Layout, pick: Pick): { first: Place; last: Place } | null {
  const from = placeOf(layout, pick.from)
  const to = placeOf(layout, pick.to)
  if (from === null || to === null) {
    return null
  }
  const ordered = from.block !== to.block ? from.block < to.block : from.row !== to.row ? from.row < to.row : from.column <= to.column
  return ordered ? { first: from, last: to } : { first: to, last: from }
}

/** Whether a choice passes over this block. Within the one it began in, it takes what is there. */
export const passes = (pick: Pick, block: Block): boolean => pick.said && !block.said && pick.from.block !== pick.to.block

/** The chosen part of one row, or null when none of it is. */
export function partOf(row: Row, block: number, at: number, first: Place, last: Place): Part | null {
  const before = block < first.block || (block === first.block && at < first.row)
  const after = block > last.block || (block === last.block && at > last.row)
  if (before || after || row.lead < 0) {
    return null
  }
  const text = plainOf(row)
  const whole = { start: 0, end: text.length }
  const lead = textIndexAt(text, whole, row.lead)
  const end = text.trimEnd().length
  const from = block === first.block && at === first.row ? textIndexAt(text, whole, first.column) : 0
  let to = end
  if (block === last.block && at === last.row) {
    to = textIndexAt(text, whole, last.column + 1)
    // The first half of a wide character is all of it.
    if (to < end && widthOf(text.slice(0, to)) === last.column) {
      to = textIndexAt(text, whole, last.column + 2)
    }
  }
  const start = Math.max(lead, from)
  return { from: start, to: Math.max(start, Math.min(end, to)) }
}

/**
 * What stood between each row and the next before the text was cut to the window's width, or null
 * where a new line starts. `source` has the same text in whole lines.
 */
export function seamsOf(rows: string[], source: string[]): (string | null)[] {
  return rows.map((row, index) => {
    const bare = (text: string) => text.replace(/^[\s│┃]+/, "").trimEnd()
    const above = bare(row)
    const below = bare(rows[index + 1] ?? "")
    if (above === "" || below === "") {
      return null
    }
    for (const line of source) {
      for (let at = line.indexOf(above); at >= 0; at = line.indexOf(above, at + 1)) {
        const rest = line.slice(at + above.length)
        const next = rest.trimStart()
        if (next.startsWith(below)) {
          return rest.slice(0, rest.length - next.length)
        }
      }
    }
    return null
  })
}

/** The word around a string index. */
export function wordAt(text: string, index: number): Part {
  const blank = (at: number) => /^\s?$/.test(text.charAt(at))
  let from = index
  let to = index
  while (from > 0 && !blank(from - 1)) {
    from--
  }
  while (to < text.length && !blank(to)) {
    to++
  }
  return { from, to }
}
