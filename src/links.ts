import type { Line, Styles } from "tui"

/** A part of a row that names a web address: string indexes, the end not included. */
export interface LinkPart {
  row: number
  from: number
  to: number
  url: string
}

const PAIRS: [string, string][] = [["(", ")"], ["[", "]"], ["{", "}"]]
const START = /https?:\/\//gi

/** The web address at the start of a text, without the punctuation of the sentence around it. */
function addressOf(text: string): string {
  let url = /^https?:\/\/[^\s<>"'`│┃…]+/i.exec(text)?.[0] ?? ""
  while (url !== "") {
    const last = url.at(-1) ?? ""
    const pair = PAIRS.find(([, close]) => close === last)
    // A closing bracket belongs to the address only when it was opened in it.
    const loose = pair !== undefined && url.split(pair[1]).length > url.split(pair[0]).length
    if (!loose && !/[.,;:!?*_~]/.test(last)) {
      break
    }
    url = url.slice(0, -1)
  }
  return /^https?:\/\/[^/?#]/i.test(url) ? url : ""
}

export function addressesIn(text: string): string[] {
  const found = new Set<string>()
  for (const match of text.matchAll(START)) {
    const url = addressOf(text.slice(match.index))
    if (url !== "") {
      found.add(url)
    }
  }
  // The longest first, so one that starts another does not take its place.
  return [...found].sort((a, b) => b.length - a.length)
}

/**
 * Where a text's addresses are once it is laid out in rows. One may go on in the rows below, after
 * what those rows start with, or be cut short with "…".
 */
export function linkParts(rows: string[], source: string): LinkPart[] {
  const urls = addressesIn(source)
  const out: LinkPart[] = []
  if (urls.length === 0) {
    return out
  }
  rows.forEach((text, index) => {
    for (const match of text.matchAll(START)) {
      const from = match.index
      const rest = text.slice(from).trimEnd()
      const whole = urls.find((url) => rest.startsWith(url))
      if (whole !== undefined) {
        out.push({ row: index, from, to: from + whole.length, url: whole })
        continue
      }
      const short = rest.endsWith("…") ? rest.slice(0, -1) : rest
      const url = urls.find((item) => item.startsWith(short))
      if (url === undefined) {
        continue
      }
      out.push({ row: index, from, to: from + rest.length, url })
      let left = rest === short ? url.slice(short.length) : ""
      for (let next = index + 1; left !== "" && next < rows.length; next++) {
        const line = (rows[next] ?? "").trimEnd()
        const start = /^[\s│┃]*/.exec(line)?.[0].length ?? 0
        const body = line.slice(start)
        const size = body.startsWith(left) ? left.length : body !== "" && left.startsWith(body) ? body.length : 0
        if (size === 0) {
          break
        }
        out.push({ row: next, from: start, to: start + size, url })
        left = left.slice(size)
      }
    }
  })
  return out
}

/** Gives the parts of a row that are links their style. `link` makes it from the address. */
export function withLinks(line: Line, parts: LinkPart[], styles: Styles, link: (url: string) => number): Line {
  const out: Line = []
  let at = 0
  for (const span of line) {
    const end = at + span.text.length
    // One that is a link already goes where its author sent it.
    const inside = (styles.links[span.style] ?? "") !== "" ? [] : parts.filter((part) => part.from < end && part.to > at)
    let from = at
    for (const part of inside) {
      const [start, stop] = [Math.max(at, part.from), Math.min(end, part.to)]
      if (start > from) {
        out.push({ text: span.text.slice(from - at, start - at), style: span.style })
      }
      out.push({ text: span.text.slice(start - at, stop - at), style: link(part.url) })
      from = stop
    }
    if (from < end || span.text === "") {
      out.push(from === at ? span : { text: span.text.slice(from - at), style: span.style })
    }
    at = end
  }
  return out
}

/** A file that a link names, and where in it, or null when the link is no file. */
export function fileOf(link: string): { path: string; line: number; column: number } | null {
  let path = link
  if (/^file:\/\//i.test(path)) {
    path = path.replace(/^file:\/\/[^/]*/i, "").replace(/^\/(?=[A-Za-z]:)/, "")
  } else if (/^[a-z][a-z0-9+.-]+:/i.test(path) && !/^[^/:]+\.[^/:]+:\d+/.test(path)) {
    return null
  }
  const place = /(?:#L(\d+)(?:C(\d+))?(?:-.*)?|:(\d+)(?::(\d+))?(?:-\d+)?)$/.exec(path)
  if (place) {
    path = path.slice(0, place.index)
  }
  try {
    path = decodeURIComponent(path)
  } catch {
    // Not encoded: as it is.
  }
  if (path === "" || path.startsWith("#")) {
    return null
  }
  return { path, line: Number(place?.[1] ?? place?.[3] ?? 1), column: Number(place?.[2] ?? place?.[4] ?? 1) }
}
