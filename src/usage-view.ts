import { type Rect, text, widthOf, wrap } from "tui"
import type { App } from "./app.ts"
import { hit, rightText, spinner } from "./draw.ts"
import { ago, clean, plural, took } from "./format.ts"
import type { Look } from "./look.ts"
import type { Limit } from "./store.ts"
import { cut } from "./transcript.ts"
import { AGENTS, type AgentUse, amount, type Asked, groupSlots, grouped, limitAccounts, METRICS, type ModelUse, paceOf, percent, PERIODS, scale, type Slot, sum, type Summary, type Usage, usd } from "./usage.ts"

// Eight hues that stay apart, side by side, for people who see fewer colors too. Each agent keeps
// its own, in the order of `AGENTS`.
const DARK = ["#338ced", "#e76624", "#00a888", "#d28e05", "#e24d8b", "#0aac23", "#9887ef", "#eb6263", "#8b8d94"] as const
const LIGHT = ["#257de0", "#f47230", "#00b894", "#f2a600", "#ee7fac", "#008a17", "#6a4ce2", "#ec4647", "#85878d"] as const
/** The same in the terminal's own palette, while its background is not known. */
const PLAIN = [4, 3, 6, 11, 5, 2, 12, 1, 8]

const UP = [" ", "▁", "▂", "▃", "▄", "▅", "▆", "▇"]

/** Room for the figures beside the chart. */
const BESIDE = 96
const LEFT = 32

function isLight(background: string): boolean {
  const part = (at: number) => Number.parseInt(background.slice(at, at + 2), 16)
  return part(1) * 0.3 + part(3) * 0.59 + part(5) * 0.11 > 140
}

/** The style of an agent's color, over another's. */
function hue(look: Look, index: number, under = -1): number {
  const back = look.frame.background
  const color = (at: number) => (back === null ? (PLAIN[at] ?? 8) : ((isLight(back) ? LIGHT[at] : DARK[at]) ?? "#8b8d94"))
  return under < 0 ? look.frame.styles.style({ fg: color(index) }) : look.frame.styles.style({ fg: color(index), bg: color(under) })
}

/** The rows between the header and the footer, which scroll when there are more than fit. */
class Page {
  app: App
  look: Look
  rect: Rect
  top: number
  /** How far down anything was drawn. */
  end = 0

  constructor(app: App, look: Look, rect: Rect, top: number) {
    this.app = app
    this.look = look
    this.rect = rect
    this.top = top
  }

  private row(y: number, rows = 1): number {
    this.end = Math.max(this.end, y + rows)
    const at = y - this.top
    return at < 0 || at >= this.rect.rows ? -1 : this.rect.y + at
  }

  put(x: number, y: number, value: string, style: number): void {
    const row = this.row(y)
    if (row >= 0) {
      text(this.look.frame, x, row, value, style)
    }
  }

  /** Text that ends before the column `right`. */
  tail(right: number, y: number, value: string, style: number): number {
    const x = right - widthOf(value)
    this.put(x, y, value, style)
    return x
  }

  press(x: number, y: number, columns: number, run: () => void, group = ""): void {
    const row = this.row(y)
    if (row >= 0) {
      hit(this.app, x, row, columns, 1, run, group)
    }
  }

  /** A thin bar that grows to the right, to half a cell. */
  bar(x: number, y: number, width: number, share: number, style: number): void {
    if (width <= 0) {
      return
    }
    const halves = share <= 0 ? 0 : Math.max(1, Math.round(Math.min(1, share) * width * 2))
    this.put(x, y, "━".repeat(Math.floor(halves / 2)) + (halves % 2 === 0 ? "" : "╸"), style)
  }
}

export function drawUsage(app: App, look: Look, rect: Rect): void {
  const usage = app.usage
  const frame = look.frame
  frame.cursor = null
  const x = rect.x + 2
  const right = rect.x + rect.columns - 2
  const width = Math.max(1, right - x)
  drawTabs(app, look, x, right, rect.y)
  const view = { x, y: rect.y + 2, columns: width, rows: Math.max(0, rect.rows - 4) }
  // Once with nothing scrolled past its end, which only the drawing knows.
  const page = new Page(app, look, view, usage.top)
  if (usage.metric === "limits") {
    drawLimits(page, usage)
  } else {
    drawSummary(page, usage)
  }
  usage.rows = view.rows
  usage.most = Math.max(0, page.end - view.rows)
  if (usage.top > usage.most) {
    usage.top = usage.most
    frame.animate()
  }
  drawFooter(app, look, x, right, rect.y + rect.rows - 1)
}

function drawTabs(app: App, look: Look, x: number, right: number, y: number): void {
  const usage = app.usage
  const frame = look.frame
  let at = text(frame, x, y, "Usage", look.bold) + 2
  for (const { id, label } of METRICS) {
    const on = usage.metric === id
    const next = text(frame, at, y, ` ${label} `, on ? look.chosen : look.dim)
    hit(app, at, y, next - at, 1, () => usage.set(id))
    at = next
  }
  if (usage.metric === "limits") {
    return
  }
  const short = right - at < 46
  let end = right
  for (let index = PERIODS.length - 1; index >= 0; index--) {
    const period = PERIODS[index]
    if (!period) {
      continue
    }
    const label = short ? (period.days === 1 ? "24h" : `${period.days}d`) : period.label
    const start = end - label.length - 2
    text(frame, start, y, ` ${label} `, usage.days === period.days ? look.chosen : look.dim)
    hit(app, start, y, end - start, 1, () => usage.setDays(period.days))
    end = start
  }
}

function drawFooter(app: App, look: Look, x: number, right: number, y: number): void {
  const usage = app.usage
  const frame = look.frame
  let at = x
  let end = right
  const summary = usage.summary()
  if (usage.top < usage.most) {
    const start = rightText(frame, right, y, "↓ more", look.plain)
    hit(app, start, y, right - start, 1, () => {
      usage.top = Math.min(usage.most, usage.top + Math.max(1, usage.rows - 2))
    })
    end = start - 3
  }
  if (usage.loading()) {
    end = rightText(frame, end, y, `${spinner(frame)} Reading`, look.dim) - 2
  } else if (usage.metric !== "limits" && summary !== null) {
    const age = ago(summary.readAt, Date.now())
    end = rightText(frame, end, y, age === "now" ? "Read just now" : `Read ${age} ago`, look.faint) - 2
  }
  const add = (key: string, label: string, run: () => void) => {
    if (at + key.length + label.length + 1 > end) {
      return
    }
    const next = text(frame, text(frame, at, y, key, look.plain) + 1, y, label, look.dim)
    hit(app, at, y, next - at, 1, run)
    at = next + 3
  }
  add("esc", "close", () => usage.close())
  add("tab", "view", () => usage.next(1))
  if (usage.metric !== "limits") {
    add("←→", usage.unit, () => usage.move(-1))
    add("1-4", "period", () => usage.setDays(usage.days === 1 ? 7 : usage.days === 7 ? 30 : usage.days === 30 ? 90 : 1))
    add("b", usage.byTime ? "by model" : `by ${usage.each()}`, () => usage.setByTime(!usage.byTime))
  }
  add("r", "refresh", () => usage.refresh())
}

/** Cost or tokens, whichever the view is of. */
const valueOf = (usage: Usage, item: { cost: number; tokens: number }) => (usage.metric === "tokens" ? item.tokens : item.cost)
const say = (usage: Usage, value: number) => (usage.metric === "tokens" ? amount(value) : usd(value))

function drawSummary(page: Page, usage: Usage): void {
  const { look, rect } = page
  const { x, columns: width } = rect
  const summary = usage.summary()
  usage.columns = 0
  let y = 0
  if (usage.error !== "") {
    for (const line of wrap(usage.error, width)) {
      page.put(x, y++, line, look.bad)
    }
    y++
  }
  if (summary === null) {
    if (usage.loading()) {
      page.put(x, y, `${spinner(look.frame)} Reading what your agents used`, look.dim)
      page.put(x, y + 1, "The first time can take a while.", look.faint)
    }
    return
  }
  const asked = usage.asked()
  if (asked.length > 0) {
    drawAsked(page, usage, asked, y)
    return
  }
  if (summary.tokens === 0 && summary.cost === 0) {
    page.put(x, y++, usage.days === 1 ? "Nothing was used in the last 24 hours." : `Nothing was used in the last ${usage.days} days.`, look.plain)
    drawNotes(page, summary, y + 1)
    return
  }
  const total = valueOf(usage, summary)
  const agents = summary.agents.filter((agent) => valueOf(usage, agent) > 0).sort((left, right) => valueOf(usage, right) - valueOf(usage, left))
  const height = Math.max(6, Math.min(16, rect.rows - (rect.rows < 28 ? 12 : 21)))
  if (width >= BESIDE) {
    const left = drawFigures(page, usage, summary, agents, total, y, rect.rows >= 26)
    y = Math.max(left, drawChart(page, usage, summary, x + LEFT + 4, y, width - LEFT - 4, height))
  } else {
    const line = `${usage.counted(summary.sessions)}${usage.metric === "cost" ? " · estimated at API prices" : ""}`
    const next = x + widthOf(say(usage, total)) + 2
    page.put(x, y, say(usage, total), look.bold)
    page.put(next, y++, cut(line, x + width - next), look.dim)
    y++
    for (const agent of agents) {
      drawAgentRow(page, usage, agent, total, y++, width)
    }
    y = drawChart(page, usage, summary, x, y + 1, width, height)
  }
  y = drawTotals(page, usage, summary, y + 1) + 1
  const beside = width >= BESIDE
  const kinds = beside ? 36 : width
  const table = beside ? width - kinds - 4 : width
  const end = usage.byTime ? drawTimes(page, usage, summary, agents, y, table) : drawModels(page, usage, summary, total, y, table)
  const bottom = beside ? Math.max(end, drawKinds(page, usage, summary, x + width - kinds, y, kinds)) : drawKinds(page, usage, summary, x, end + 1, kinds)
  drawNotes(page, summary, bottom + 1)
}

// Digits three cells by two and a half, to read from across the room.
const BIG: { [letter: string]: string[] } = {
  "0": ["███", "█ █", "█ █", "█ █", "███"],
  "1": ["██ ", " █ ", " █ ", " █ ", "███"],
  "2": ["███", "  █", "███", "█  ", "███"],
  "3": ["███", "  █", "███", "  █", "███"],
  "4": ["█ █", "█ █", "███", "  █", "  █"],
  "5": ["███", "█  ", "███", "  █", "███"],
  "6": ["███", "█  ", "███", "█ █", "███"],
  "7": ["███", "  █", "  █", "  █", "  █"],
  "8": ["███", "█ █", "███", "█ █", "███"],
  "9": ["███", "█ █", "███", "  █", "███"],
  ".": [" ", " ", " ", " ", "█"],
  ",": [" ", " ", " ", "█", "█"],
  $: [" ████", "█ █  ", " ███ ", "  █ █", "████ "],
  K: ["█ █", "█ █", "██ ", "█ █", "█ █"],
  M: ["█   █", "██ ██", "█ █ █", "█   █", "█   █"],
  B: ["██ ", "█ █", "██ ", "█ █", "██ "],
  T: ["███", " █ ", " █ ", " █ ", " █ "],
}

/** A figure in large digits, as three rows of half blocks, or [] when a letter has none. */
export function bigText(value: string): string[] {
  const rows = ["", "", ""]
  for (const letter of value) {
    const shape = BIG[letter]
    if (!shape) {
      return []
    }
    const wide = shape[0]?.length ?? 0
    for (let row = 0; row < 3; row++) {
      const upper = shape[row * 2] ?? ""
      const lower = shape[row * 2 + 1] ?? ""
      let line = ""
      for (let at = 0; at < wide; at++) {
        const top = upper.charAt(at) === "█"
        const bottom = lower.charAt(at) === "█"
        line += top && bottom ? "█" : top ? "▀" : bottom ? "▄" : " "
      }
      rows[row] = `${rows[row] ?? ""}${rows[row] === "" ? "" : " "}${line}`
    }
  }
  return rows
}

/** The total and each agent's part of it, beside the chart. Returns the row after it. */
function drawFigures(page: Page, usage: Usage, summary: Summary, agents: AgentUse[], total: number, top: number, large: boolean): number {
  const { look } = page
  const { x } = page.rect
  let y = top
  const exact = say(usage, total)
  // Cents say nothing about a sum in the hundreds, and take the room of two digits.
  const round = usage.metric === "cost" && total >= 1000 ? `$${grouped(String(Math.round(total)))}` : exact
  const big = large ? bigText(round) : []
  if (big.length > 0 && widthOf(big[0] ?? "") <= LEFT) {
    for (const line of big) {
      page.put(x, y++, line, look.plain)
    }
    y++
  } else {
    page.put(x, y++, exact, look.bold)
  }
  page.put(x, y++, `${usage.counted(summary.sessions)}${usage.metric === "cost" ? " · at API prices" : ""}`, look.dim)
  y++
  for (const agent of agents) {
    const value = valueOf(usage, agent)
    page.put(x, y, "●", hue(look, agent.index))
    const end = page.tail(x + LEFT, y, say(usage, value), look.bold)
    page.put(x + 2, y++, cut(AGENTS[agent.index]?.name ?? "", end - x - 3), look.plain)
    const other = usage.metric === "cost" ? `${amount(agent.tokens)} tokens` : usd(agent.cost)
    const line = `${percent(value / total)} · ${other}`
    const sessions = ` · ${usage.counted(agent.sessions)}`
    page.put(x + 2, y++, line.length + sessions.length <= LEFT - 2 ? line + sessions : line, look.dim)
  }
  return y
}

function drawAgentRow(page: Page, usage: Usage, agent: AgentUse, total: number, y: number, width: number): void {
  const { look } = page
  const { x } = page.rect
  const value = valueOf(usage, agent)
  page.put(x, y, "●", hue(look, agent.index))
  page.put(x + 2, y, AGENTS[agent.index]?.name ?? "", look.plain)
  page.tail(x + 28, y, say(usage, value), look.plain)
  page.tail(x + 37, y, percent(value / total), look.dim)
  if (width >= 64) {
    page.put(x + 40, y, usage.counted(agent.sessions), look.dim)
  }
}

/** Stacked bars, one for each hour or day. Returns the row after them. */
function drawChart(page: Page, usage: Usage, summary: Summary, x: number, top: number, width: number, most: number): number {
  const { look } = page
  const gutter = 7
  let plot = Math.max(1, width - gutter)
  // Every day where each gets a cell, or whole weeks.
  const size = summary.slots.length <= plot ? 1 : Math.max(summary.slots.length > 24 ? 7 : 1, Math.ceil(summary.slots.length / Math.max(1, plot)))
  const slots = groupSlots(summary.slots, size)
  const values = slots.map((slot) => (usage.metric === "tokens" ? slot.tokens : slot.cost))
  const totals = values.map(sum)
  usage.columns = slots.length
  usage.at = Math.min(usage.at, slots.length - 1)
  const each = size === 1 ? usage.each() : size === 7 ? "week" : `${size} ${usage.each()}s`
  usage.unit = each

  let peak = 0
  for (let index = 1; index < totals.length; index++) {
    if ((totals[index] ?? 0) > (totals[peak] ?? 0)) {
      peak = index
    }
  }
  let next = x
  const write = (value: string, style: number) => {
    const shown = cut(value, x + width - next)
    page.put(next, top, shown, style)
    next += widthOf(shown)
  }
  // The mouse only looks: a press, or the arrows, choose a column to stay on.
  const over = page.app.over.startsWith("column:") ? Number(page.app.over.slice(7)) : -1
  const shown = over >= 0 && over < slots.length ? over : usage.at
  const chosen = shown < 0 ? undefined : slots[shown]
  if (chosen) {
    const parts = values[shown] ?? []
    write(chosen.label, look.accentBold)
    write(`  ${say(usage, totals[shown] ?? 0)}`, look.bold)
    const present = parts.map((value, index) => ({ value, index })).filter((part) => part.value > 0)
    if (present.length > 1) {
      for (const part of present) {
        write("  ● ", hue(look, part.index))
        write(`${AGENTS[part.index]?.name ?? ""} ${say(usage, part.value)}`, look.dim)
      }
    }
  } else {
    write(`${usage.metric === "tokens" ? "Tokens" : "Cost"} by ${each}`, look.bold)
    write(`  ${say(usage, sum(totals) / Math.max(1, slots.length))} on average, ${say(usage, totals[peak] ?? 0)} at most, ${size > 1 ? "in" : usage.days === 1 ? "at" : "on"} ${slots[peak]?.label ?? ""}`, look.dim)
  }

  const y = top + 2
  const axis = scale(totals[peak] ?? 0, most >= 10 ? 4 : most >= 7 ? 3 : 2, usage.metric === "tokens" ? 1 : 0.01)
  // As many rows between one mark and the next, and as many columns for each bar.
  const height = Math.max(1, axis.ticks.length) * Math.max(1, Math.floor(most / Math.max(1, axis.ticks.length)))
  const slotWidth = Math.max(1, Math.floor(plot / Math.max(1, slots.length)))
  plot = Math.min(plot, slotWidth * slots.length)
  for (const tick of axis.ticks) {
    const row = y + height - Math.round((tick / axis.max) * height)
    const label = usage.metric === "tokens" ? amount(tick) : tick >= 1000 ? `$${amount(tick)}` : axis.max < 10 ? `$${tick.toFixed(2)}` : `$${Math.round(tick)}`
    page.tail(x + gutter - 1, row, label, look.dim)
    // The top edge of the cell is where that much ends.
    page.put(x + gutter, row, "▔".repeat(plot), look.faint)
  }
  const wide = Math.min(6, slotWidth >= 6 ? slotWidth - 2 : slotWidth >= 2 ? slotWidth - 1 : 1)
  slots.forEach((_, index) => {
    const left = x + gutter + index * slotWidth
    drawColumn(page, values[index] ?? [], axis.max, left, y, wide, height)
    for (let row = 0; row < height + 2; row++) {
      page.press(left, y + row, slotWidth, () => {
        usage.at = usage.at === index ? -1 : index
      }, `column:${index}`)
    }
  })
  const base = y + height
  page.put(x + gutter, base, "▔".repeat(plot), look.faint)
  page.tail(x + gutter - 1, base, "0", look.dim)
  // Counted from the newest, so that one always says when it is.
  const names = slots.map((slot) => (size === 1 ? slot.label : (slot.label.split(" – ")[0] ?? "")))
  let free = x + width + 1
  for (let index = slots.length - 1; index >= 0; index--) {
    const name = names[index] ?? ""
    const columns = widthOf(name)
    const middle = x + gutter + index * slotWidth + Math.floor(wide / 2)
    const at = Math.max(x + gutter, Math.min(x + width - columns, middle - Math.floor(columns / 2)))
    if (at + columns + 2 <= free) {
      page.put(at, base + 1, name, index === usage.at ? look.accentBold : look.dim)
      free = at
    }
  }
  if (usage.at >= 0) {
    page.put(x + gutter + usage.at * slotWidth, base, "▔".repeat(wide), look.accentBold)
  }
  return base + 2
}

/** One bar, from the bottom up, each agent on top of the one before. */
function drawColumn(page: Page, parts: number[], max: number, x: number, top: number, wide: number, height: number): void {
  const total = sum(parts)
  if (total <= 0 || max <= 0) {
    return
  }
  const { look } = page
  const all = height * 8
  const tall = Math.max(1, Math.round((total / max) * all))
  // Where each agent's part ends, in eighths of a row.
  const ends: { index: number; end: number }[] = []
  let passed = 0
  parts.forEach((value, index) => {
    if (value > 0) {
      passed += value
      ends.push({ index, end: Math.round((passed / total) * tall) })
    }
  })
  const at = (eighth: number) => ends.find((item) => eighth < item.end)?.index ?? -1
  for (let row = 0; row * 8 < tall; row++) {
    const y = top + height - 1 - row
    const from = row * 8
    const upTo = Math.min(tall, from + 8)
    if (upTo < from + 8) {
      // The end of the bar: one color, the one there is most of.
      page.put(x, y, (UP[upTo - from] ?? "█").repeat(wide), hue(look, at(from + Math.floor((upTo - from) / 2))))
      continue
    }
    const lower = at(from)
    const upper = at(from + 7)
    if (lower === upper) {
      page.put(x, y, "█".repeat(wide), hue(look, lower, lower))
      continue
    }
    const end = ends.find((item) => item.index === lower)?.end ?? from
    page.put(x, y, (UP[Math.max(1, Math.min(7, end - from))] ?? "▄").repeat(wide), hue(look, lower, upper))
  }
}

function drawTotals(page: Page, usage: Usage, summary: Summary, top: number): number {
  const { look } = page
  const { x, columns: width } = page.rect
  const saved = summary.savingsKnown === "none" ? "unknown" : `${usd(summary.savings)}${summary.savingsKnown === "some" ? "+" : ""}`
  const items: [string, string][] = [
    [usage.metric === "tokens" ? "Cost" : "Tokens", usage.metric === "tokens" ? usd(summary.cost) : amount(summary.tokens)],
    ["Cached input", amount(summary.cached)],
    ["Uncached input", amount(summary.input)],
    ["Output", amount(summary.output)],
    ["Saved by caching", saved],
  ]
  if (summary.fast > 0) {
    items.push(["In a fast mode", usd(summary.fast)])
  }
  const across = Math.max(1, Math.min(items.length, Math.floor(width / 18)))
  const column = Math.floor(width / across)
  items.forEach(([label, value], index) => {
    const y = top + Math.floor(index / across) * 3
    const left = x + (index % across) * column
    page.put(left, y, label, look.dim)
    page.put(left, y + 1, value, look.bold)
  })
  return top + Math.ceil(items.length / across) * 3 - 1
}

/** Which agents' files T3 Code may read: its own question, asked before anything is read. */
function drawAsked(page: Page, usage: Usage, asked: Asked[], top: number): void {
  const { look } = page
  const { x, columns: width } = page.rect
  let y = top
  page.put(x, y, "Show agent usage?", look.bold)
  y += 2
  for (const line of wrap("T3 Code reads these from each agent, everywhere on the server's machine. Pick which agents to allow.", Math.min(width, 90))) {
    page.put(x, y++, line, look.dim)
  }
  y++
  usage.choice = Math.max(0, Math.min(asked.length - 1, usage.choice))
  asked.forEach((item, index) => {
    const on = !usage.declined.has(item.id)
    const here = index === usage.choice
    page.put(x, y, here ? "›" : " ", look.accent)
    page.put(x + 2, y, on ? "[x]" : "[ ]", on ? look.accent : look.dim)
    page.put(x + 6, y, cut(item.name, 18), here ? look.bold : look.plain)
    page.put(x + 26, y, cut(item.reads, width - 26), look.dim)
    page.press(x, y, Math.min(width, 60), () => {
      usage.choice = index
      usage.toggle(item.id)
    })
    y++
  })
  y++
  if (usage.answering) {
    page.put(x, y, `${spinner(look.frame)} Saving`, look.dim)
    return
  }
  page.put(x, y, "enter", look.plain)
  page.put(x + 6, y, "allow", look.dim)
  page.press(x, y, 11, () => void usage.answer(true))
  page.put(x + 14, y, "n", look.plain)
  page.put(x + 16, y, "don't allow any", look.dim)
  page.press(x + 14, y, 17, () => void usage.answer(false))
}

/** What the money or the tokens went to. */
function drawKinds(page: Page, usage: Usage, summary: Summary, x: number, top: number, width: number): number {
  const { look } = page
  const { costs } = summary
  const kinds: [string, number][] =
    usage.metric === "tokens"
      ? [
          ["Cache read", summary.cached],
          ["Cache write", summary.written],
          ["Input", summary.input],
          ["Thinking", summary.thinking],
          [summary.thinking > 0 ? "Other output" : "Output", summary.output - summary.thinking],
        ]
      : [
          ["Cache read", costs.cached],
          ["Cache write", costs.written],
          ["Input", costs.input],
          ["Output", costs.output],
          ["Not split", costs.rest],
        ]
  let y = top
  page.put(x, y, usage.metric === "tokens" ? "Tokens by kind" : "Cost by kind", look.bold)
  y += 2
  const total = kinds.reduce((all, kind) => all + kind[1], 0)
  const most = Math.max(...kinds.map((kind) => kind[1]), 1e-9)
  const room = Math.min(40, width - 13 - 7)
  for (const [label, value] of kinds) {
    if (value <= 0) {
      continue
    }
    page.put(x, y, label, look.dim)
    page.bar(x + 13, y, room, value / most, look.accent)
    page.tail(x + 13 + room + 7, y++, percent(value / total), look.plain)
  }
  return y
}

/** Which table it is, and the other one. */
function drawSwitch(page: Page, usage: Usage, y: number): void {
  const { look } = page
  const { x } = page.rect
  const each = `By ${usage.each()}`
  page.put(x, y, "By model", usage.byTime ? look.dim : look.bold)
  page.put(x + 10, y, each, usage.byTime ? look.bold : look.dim)
  page.press(x, y, 9, () => usage.setByTime(false))
  page.press(x + 10, y, each.length, () => usage.setByTime(true))
}

function drawModels(page: Page, usage: Usage, summary: Summary, total: number, top: number, width: number): number {
  const { look } = page
  const { x } = page.rect
  const models = [...summary.models].sort((left, right) => valueOf(usage, right) - valueOf(usage, left) || right.tokens - left.tokens)
  const right = x + width
  // Columns from the right, as many as leave the names room.
  const columns: { label: string; width: number; of: (model: ModelUse) => string }[] = []
  const unknown = (model: ModelUse) => model.records > 0 && model.unpriced >= model.records
  const cost = { label: "Cost", width: 11, of: (model: ModelUse) => (unknown(model) ? "no price" : usd(model.cost)) }
  const tokens = { label: "Tokens", width: 8, of: (model: ModelUse) => amount(model.tokens) }
  const share = { label: "Share", width: 8, of: (model: ModelUse) => (usage.metric === "cost" && unknown(model) ? "" : percent(valueOf(usage, model) / total)) }
  const cached = { label: "Cached", width: 8, of: (model: ModelUse) => (model.input === 0 ? "" : percent(model.cached / model.input)) }
  columns.push(usage.metric === "cost" ? cost : tokens, share, usage.metric === "cost" ? tokens : cost)
  if (width >= 84) {
    columns.push(cached)
  }
  const taken = columns.reduce((all, column) => all + column.width, 0)
  // The bars take what the names leave.
  const longest = Math.max(...models.map((model) => widthOf(model.model)), 12) + 5
  const bars = width - taken - Math.min(30, longest) >= 14 ? Math.max(12, Math.min(60, width - taken - longest - 2)) : 0
  const names = width - taken - (bars === 0 ? 0 : bars + 2)
  let y = top
  drawSwitch(page, usage, y)
  let at = right - taken
  for (const column of columns) {
    at += column.width
    page.tail(at, y, column.label, look.dim)
  }
  y += 2
  const most = Math.max(...models.map((model) => valueOf(usage, model)), 0)
  for (const model of models) {
    page.put(x, y, "●", hue(look, model.index))
    page.put(x + 2, y, cut(model.model, names - 3), look.plain)
    if (bars > 0) {
      page.bar(x + names, y, bars, most === 0 ? 0 : valueOf(usage, model) / most, hue(look, model.index))
    }
    at = right - taken
    columns.forEach((column, index) => {
      at += column.width
      page.tail(at, y, column.of(model), index === 0 ? look.plain : look.dim)
    })
    y++
  }
  return y
}

function drawTimes(page: Page, usage: Usage, summary: Summary, agents: AgentUse[], top: number, width: number): number {
  const { look } = page
  const { x } = page.rect
  const right = x + width
  const numbers = (slot: Slot) => (usage.metric === "tokens" ? slot.tokens : slot.cost)
  const other = (slot: Slot) => (usage.metric === "tokens" ? usd(sum(slot.cost)) : amount(sum(slot.tokens)))
  // The total and the other measure always, and the agents that fit beside them.
  const fit = Math.max(0, Math.floor((width - 8 - 24) / 13))
  const shown: { name: string; of: number[] }[] = []
  if (agents.length > 1 && fit > 0) {
    const alone = agents.length <= fit ? agents.length : fit - 1
    for (const agent of agents.slice(0, alone)) {
      shown.push({ name: AGENTS[agent.index]?.name ?? "", of: [agent.index] })
    }
    if (alone < agents.length) {
      shown.push({ name: "The others", of: agents.slice(alone).map((agent) => agent.index) })
    }
  }
  let y = top
  drawSwitch(page, usage, y)
  let at = right - 24 - shown.length * 13
  for (const agent of shown) {
    at += 13
    page.tail(at, y, cut(agent.name, 12), look.dim)
  }
  page.tail(right - 12, y, usage.metric === "tokens" ? "Tokens" : "Cost", look.dim)
  page.tail(right, y, usage.metric === "tokens" ? "Cost" : "Tokens", look.dim)
  y += 2
  for (let index = summary.slots.length - 1; index >= 0; index--) {
    const slot = summary.slots[index]
    if (!slot || sum(slot.tokens) + sum(slot.cost) === 0) {
      continue
    }
    page.put(x, y, slot.label, look.plain)
    at = right - 24 - shown.length * 13
    for (const agent of shown) {
      at += 13
      const value = sum(agent.of.map((part) => numbers(slot)[part] ?? 0))
      page.tail(at, y, value === 0 ? "–" : say(usage, value), look.dim)
    }
    page.tail(right - 12, y, say(usage, sum(numbers(slot))), look.plain)
    page.tail(right, y++, other(slot), look.dim)
  }
  return y
}

function drawNotes(page: Page, summary: Summary, top: number): void {
  const { look } = page
  const { x, columns: width } = page.rect
  const notes = [...summary.notes]
  if (summary.unpriced > 0) {
    notes.unshift(`${percent(summary.unpriced / Math.max(1, summary.records))} of the records have no known price, so the cost leaves them out.`)
  }
  let y = top
  for (const note of notes) {
    for (const line of wrap(note, Math.min(100, width))) {
      page.put(x, y++, line, look.dim)
    }
  }
}

// Limits

function drawLimits(page: Page, usage: Usage): void {
  const { app, look } = page
  const { x, columns: width } = page.rect
  let y = 0
  if (usage.error !== "") {
    for (const line of wrap(usage.error, width)) {
      page.put(x, y++, line, look.bad)
    }
    y++
  }
  const now = Date.now()
  const accounts = limitAccounts(app.session?.providers ?? [])
  if (accounts.length === 0) {
    page.put(x, y, usage.loading() ? `${spinner(look.frame)} Reading the limits` : "None of the server's agents report a limit.", look.dim)
    return
  }
  for (const { names, provider } of accounts) {
    page.put(x, y, clean(names), look.bold)
    const plan = clean(provider.plan)
    if (plan !== "" && plan !== names) {
      page.put(x + widthOf(clean(names)) + 2, y, cut(plan, width - widthOf(clean(names)) - 18), look.dim)
    }
    if (provider.limitsAt > 0 && width >= 60) {
      const age = ago(provider.limitsAt, now)
      page.tail(x + Math.min(width, 110), y, age === "now" ? "just now" : `${age} ago`, look.faint)
    }
    y += 2
    for (const limit of provider.limits) {
      y = drawLimit(page, limit, y, Math.min(width, 110), now) + 1
    }
    if (provider.resets > 0) {
      page.put(x, y, `${plural(provider.resets, "reset")} set aside, to use in T3 Code`, look.dim)
      y += 2
    }
    if (provider.limitsNote !== "") {
      for (const line of wrap(clean(provider.limitsNote), Math.min(width, 100))) {
        page.put(x, y++, line, look.dim)
      }
      y++
    }
  }
}

/** How long until then: `41m`, `2h 53m`, `3d 5h`. */
export function until(at: number, now: number): string {
  const minutes = Math.max(1, Math.ceil((at - now) / 60_000))
  if (minutes < 48 * 60) {
    return took(minutes * 60_000)
  }
  const hours = Math.round(minutes / 60)
  return hours % 24 === 0 ? `${hours / 24}d` : `${Math.floor(hours / 24)}d ${hours % 24}h`
}

/** A limit as a bar, with a mark where even use would be by now. */
function drawLimit(page: Page, limit: Limit, top: number, width: number, now: number): number {
  const { look } = page
  const { x } = page.rect
  const { pace, passed, fullAt } = paceOf(limit.used, limit.resetsAt, limit.minutes, now)
  const style = limit.used >= 90 ? look.bad : limit.used >= 75 ? look.warn : look.good
  const used = `${Math.round(limit.used)}% used`
  const end = page.tail(x + width, top, used, limit.used >= 90 ? look.bad : look.plain)
  page.put(x, top, cut(clean(limit.label), end - x - 2), look.plain)
  const y = top + 1
  page.put(x, y, "━".repeat(width), look.faint)
  page.bar(x, y, width, limit.used / 100, style)
  if (passed >= 0) {
    page.put(x + Math.max(0, Math.min(width - 1, Math.round(passed * width))), y, "┃", look.bold)
  }
  const left = limit.resetsAt === 0 ? "" : limit.resetsAt <= now ? "resets now" : `resets in ${until(limit.resetsAt, now)}`
  const start = left === "" ? x + width : page.tail(x + width, y + 1, left, look.dim)
  const words =
    limit.used >= 100
      ? "Used up"
      : fullAt > 0
        ? `Full in about ${until(fullAt, now)} at this rate`
        : pace === "ahead"
          ? "Ahead of an even pace"
          : pace === "on"
            ? "On an even pace"
            : pace === "under"
              ? "Under an even pace"
              : ""
  page.put(x, y + 1, cut(words, start - x - 2), limit.used >= 100 ? look.bad : fullAt > 0 ? look.warn : look.dim)
  return y + 2
}

/** The way in from the sidebar, with what is used of the limits of the thread's provider. */
export function drawUsageButton(app: App, look: Look, rect: Rect): void {
  const frame = look.frame
  const glance = app.usage.glance(Date.now())
  const right = rightText(frame, rect.x + rect.columns - 1, rect.y, "alt+s", look.dim) - 2
  if (glance === null) {
    text(frame, rect.x + 1, rect.y, "Usage", look.plain)
  } else {
    const value = `${Math.round(glance.used)}%`.padStart(4)
    // The name gives way to the bar, and the bar to the numbers.
    const spare = right - rect.x - 1 - value.length - 1 - glance.widest - 1
    const columns = Math.max(0, Math.min(10, spare - 1 - Math.min(8, widthOf(glance.name)) - 1))
    const bar = columns >= 4 ? columns : 0
    const name = cut(glance.name, spare - 1 - (bar > 0 ? bar + 1 : 0))
    const next = text(frame, rect.x + 1, rect.y, name, look.plain)
    text(frame, next + 1, rect.y, glance.label, look.dim)
    text(frame, right - value.length, rect.y, value, look.dim)
    if (bar > 0) {
      const at = right - value.length - 1 - bar
      const style = glance.used >= 90 ? look.bad : glance.used >= 75 ? look.warn : look.good
      text(frame, at, rect.y, "━".repeat(bar), look.faint)
      text(frame, at, rect.y, "━".repeat(Math.round((glance.used / 100) * bar)), style)
    }
  }
  hit(app, rect.x, rect.y, rect.columns, 1, () => app.usage.show(), "", { tip: "What it cost, and how much of each limit is left", keys: "alt+s" })
}
