/**
 * The places of threads in a list, as T3 Code keeps them: a string for each, and the smaller one
 * is higher up. A thread that is moved gets one between its neighbors', so the rest keep theirs,
 * and every app that shows the list agrees on it.
 */
const DIGITS = "abcdefghijklmnopqrstuvwxyz"
/** Begins the places that times stand for, which are above all others. */
const TIMES = "0"
const LATEST = 26 ** 10 - 1

/** The place of a thread nobody moved, by when something last happened in it: the newest is on top. */
export function placeAt(time: number): string {
  let left = LATEST - Math.min(Math.max(Math.floor(time), 0), LATEST)
  let out = ""
  for (let digit = 0; digit < 10; digit++) {
    out = DIGITS.charAt(left % 26) + out
    left = Math.floor(left / 26)
  }
  // The end leaves room for places right before it.
  return `${TIMES}${out}n`
}

function middle(a: string, b: string): string {
  if (b !== "") {
    let same = 0
    while ((a.charAt(same) || "a") === b.charAt(same)) {
      same++
    }
    if (same > 0) {
      return b.slice(0, same) + middle(a.slice(same), b.slice(same))
    }
  }
  const low = a === "" ? 0 : DIGITS.indexOf(a.charAt(0))
  const high = b === "" ? 26 : DIGITS.indexOf(b.charAt(0))
  if (high - low > 1) {
    return DIGITS.charAt(Math.round((low + high) / 2))
  }
  if (b.length > 1) {
    return b.charAt(0)
  }
  return DIGITS.charAt(low) + middle(a.slice(1), "")
}

/** One that ends in the lowest digit would leave no room right before it. */
const isPlace = (value: string) => /^0?[a-z]*[b-z]$/.test(value)

/** A place between two others, where "" is no neighbor on that side. "" when there is no room between them. */
export function placeBetween(above: string, below: string): string {
  if ((above !== "" && !isPlace(above)) || (below !== "" && (!isPlace(below) || above >= below))) {
    return ""
  }
  if (below.startsWith(TIMES)) {
    return TIMES + middle(above.slice(1), below.slice(1))
  }
  return above.startsWith(TIMES) ? TIMES + middle(above.slice(1), "") : middle(above, below)
}

/** Places for a whole list, with room between them. */
export function spread(count: number): string[] {
  let width = 2
  while (26 ** width <= (count + 1) * 2) {
    width++
  }
  const step = 26 ** width / (count + 1)
  const out: string[] = []
  for (let index = 1; index <= count; index++) {
    let left = Math.round(step * index)
    if (left % 26 === 0) {
      left++
    }
    let place = ""
    for (let digit = 0; digit < width; digit++) {
      place = DIGITS.charAt(left % 26) + place
      left = Math.floor(left / 26)
    }
    out.push(place)
  }
  return out
}

export interface Placed {
  id: string
  /** "" for one that has none. */
  place: string
}

/**
 * The places to save after `id` was moved to where it is in `list`: its own, or everybody's when
 * its neighbors leave no room. `top` is what the first of the list has to stay below, or "".
 */
export function rearranged(list: Placed[], id: string, top: string): Placed[] {
  const at = list.findIndex((item) => item.id === id)
  if (at < 0) {
    return []
  }
  const above = list[at - 1]
  const below = list[at + 1]
  if ((!above || above.place !== "") && (!below || below.place !== "")) {
    const under = below?.place ?? ""
    const over = above?.place ?? (top !== "" && (under === "" || top < under) ? top : "")
    const place = placeBetween(over, under)
    if (place !== "") {
      return [{ id, place }]
    }
  }
  const places = spread(list.length)
  return list.map((item, index) => ({ id: item.id, place: places[index] ?? "" })).filter((item, index) => item.place !== list[index]?.place)
}
