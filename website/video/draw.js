// Runs in the browser: draws one screen of cells on the canvas, as a terminal would.
// The colors of the terminal it is shown in.
const PALETTE = ["#1d1f24", "#f07178", "#a5d06a", "#ecbe6a", "#7aa7f7", "#d58be0", "#6fd0d6", "#d9dbe1", "#6b6f7b"]
const FORE = "#e6e7eb"
const BACK = "#000000"
let size
let pen
window.missing = new Set()

window.setup = (value) => {
  size = value
  pen = document.querySelector("canvas").getContext("2d", { alpha: false })
  pen.textBaseline = "alphabetic"
  pen.fontKerning = "none"
}

const color = (value, other) => (typeof value === "string" && value.startsWith("#") ? value : typeof value === "number" ? (PALETTE[value] ?? other) : other)

/** Dim text, as terminals make it: some of the way to what is behind it. */
function mix(front, back, part) {
  const of = (value, at) => Number.parseInt(value.slice(at, at + 2), 16)
  return `#${[1, 3, 5].map((at) => Math.round(of(front, at) * part + of(back, at) * (1 - part)).toString(16).padStart(2, "0")).join("")}`
}

// Lines run from the middle of a cell to its sides: left, right, up, down.
const LINES = { "─": "lr", "│": "ud", "┌": "rd", "┐": "ld", "└": "ru", "┘": "lu", "├": "udr", "┤": "udl", "┬": "lrd", "┴": "lru", "┼": "lrud" }
const HEAVY = { "━": "lr", "┃": "ud", "╸": "l", "╺": "r" }
const ROUND = { "╭": [1, 1], "╮": [-1, 1], "╰": [1, -1], "╯": [-1, -1] }
const BRAILLE = [[0, 0], [0, 1], [0, 2], [1, 0], [1, 1], [1, 2], [0, 3], [1, 3]]

/** Draws what has to meet the next cell, or is not in the font. False for what the font draws. */
function shape(char, x, y, w, h) {
  const cx = x + w / 2
  const cy = y + h / 2
  const lines = LINES[char] ?? HEAVY[char]
  if (lines !== undefined) {
    const t = HEAVY[char] ? 4 : 2
    for (const way of lines) {
      if (way === "l") pen.fillRect(x, cy - t / 2, w / 2 + t / 2, t)
      if (way === "r") pen.fillRect(cx - t / 2, cy - t / 2, w / 2 + t / 2, t)
      if (way === "u") pen.fillRect(cx - t / 2, y, t, h / 2 + t / 2)
      if (way === "d") pen.fillRect(cx - t / 2, cy - t / 2, t, h / 2 + t / 2)
    }
    return true
  }
  const round = ROUND[char]
  if (round !== undefined) {
    const [right, down] = round
    pen.lineWidth = 2
    pen.beginPath()
    pen.moveTo(cx + (right * w) / 2, cy)
    pen.arcTo(cx, cy, cx, cy + down * 9, 9)
    pen.lineTo(cx, cy + (down * h) / 2)
    pen.stroke()
    return true
  }
  const up = "▁▂▃▄▅▆▇█".indexOf(char)
  if (up >= 0) {
    const tall = Math.round((h * (up + 1)) / 8)
    pen.fillRect(x, y + h - tall, w, tall)
    return true
  }
  const wide = "▏▎▍▌▋▊▉".indexOf(char)
  if (wide >= 0) {
    pen.fillRect(x, y, Math.round((w * (wide + 1)) / 8), h)
    return true
  }
  if (char === "▕") return pen.fillRect(x + w - 3, y, 3, h), true
  if (char === "▔") return pen.fillRect(x, y, w, 3), true
  if (char === "▀") return pen.fillRect(x, y, w, h / 2), true
  const dots = char.codePointAt(0) - 0x2800
  if (dots >= 0 && dots < 256) {
    BRAILLE.forEach(([dx, dy], bit) => {
      if (dots & (1 << bit)) {
        pen.beginPath()
        pen.arc(cx - 4 + dx * 8, cy - 11 + dy * 7.5, 2.4, 0, 7)
        pen.fill()
      }
    })
    return true
  }
  const path = (points, closed) => {
    pen.beginPath()
    points.forEach(([dx, dy], at) => (at === 0 ? pen.moveTo(cx + dx, cy + dy) : pen.lineTo(cx + dx, cy + dy)))
    if (closed) {
      pen.closePath()
      pen.fill()
    } else {
      pen.lineWidth = 3
      pen.lineCap = pen.lineJoin = "round"
      pen.stroke()
      pen.lineCap = "butt"
    }
    return true
  }
  if (char === "✓") return path([[-7, 1], [-2, 6], [7, -6]], false)
  if (char === "▸") return path([[-4, -6], [5, 0], [-4, 6]], true)
  if (char === "▾") return path([[-6, -4], [6, -4], [0, 5]], true)
  if (char === "∴") {
    for (const [dx, dy] of [[0, -5], [-5, 4], [5, 4]]) {
      pen.beginPath()
      pen.arc(cx + dx, cy + dy, 2.2, 0, 7)
      pen.fill()
    }
    return true
  }
  if (char === "◆") return path([[0, -8], [7, 0], [0, 8], [-7, 0]], true)
  if (char === "■") return path([[-6, -6], [6, -6], [6, 6], [-6, 6]], true)
  return false
}

const known = new Map()
/** Whether the font has a character: one it lacks looks the same as without the font. */
function has(char) {
  if (!known.has(char)) {
    const wide = pen.measureText(char).width
    known.set(char, char.codePointAt(0) < 127 || Math.abs(wide - size.CELL.width) < 0.01)
  }
  return known.get(char)
}

window.draw = ({ cells, cursor }) => {
  const { CELL, WIDTH, HEIGHT, COLUMNS, ROWS } = size
  const left = (WIDTH - COLUMNS * CELL.width) / 2
  const top = (HEIGHT - ROWS * CELL.height) / 2
  pen.fillStyle = BACK
  pen.fillRect(0, 0, WIDTH, HEIGHT)
  cells.forEach((cell, index) => {
    const x = left + (index % COLUMNS) * CELL.width
    const y = top + Math.floor(index / COLUMNS) * CELL.height
    let front = color(cell.fg, FORE)
    let back = color(cell.bg, BACK)
    const on = cursor !== null && cursor.y * COLUMNS + cursor.x === index
    if (cell.inverse !== on) [front, back] = [back, front]
    if (cell.dim) front = mix(front, back, 0.6)
    if (back !== BACK) {
      pen.fillStyle = back
      pen.fillRect(x, y, CELL.width, CELL.height)
    }
    if (cell.text.trim() === "") return
    pen.fillStyle = pen.strokeStyle = front
    if (!shape(cell.text, x, y, CELL.width, CELL.height)) {
      pen.font = `${cell.italic ? "italic " : ""}${cell.bold ? 700 : 400} ${CELL.font}px G`
      if (!has(cell.text)) window.missing.add(cell.text)
      pen.fillText(cell.text, x, y + CELL.base)
    }
    if (cell.underline) pen.fillRect(x, y + CELL.base + 4, CELL.width, 2)
  })
  return document.querySelector("canvas").toDataURL("image/png")
}
