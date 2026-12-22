import { createMarkdown, type Line, widthOf, wrap } from "tui"
import { diffMark, diffStyle, type DiffLine, readDiff, replaceDiff } from "./diff.ts"
import { FOLD, goesOn, isWork, sentence, tally, wentWrong } from "./fold.ts"
import { baseName, clean, oneLine, plural, shortPath, took } from "./format.ts"
import { bool, get, isObj, list, num, obj, str, time } from "./json.ts"
import { linkParts, withLinks } from "./links.ts"
import { type Look, theme } from "./look.ts"
import type { Item, ThreadModel } from "./store.ts"

/** One drawn row. */
export interface Row {
  line: Line
  /** Drawn on the raised background, the full width. */
  raised: boolean
  /** Its first cell turns while the work it names goes on. */
  spins: boolean
  /** The item a click on it opens or closes, or "". */
  item: string
  /** The thread a click on it goes to, or "". */
  thread: string
  /** The columns before its text, which are not part of what it says, or -1 where nothing is. */
  lead: number
  /** The image it names, over these columns, and whether its colors are yet to be read. */
  image?: { id: string; name: string; from: number; columns: number; unread: boolean }
}

export interface Block {
  id: string
  rows: Row[]
  /** Whether it is a message, or a plan. */
  said?: boolean
  /** One row of work: such blocks sit together without a blank row between. */
  tight: boolean
  /** Whether its last row is for what can be done with it. */
  bar?: boolean
  /** The steps of the batch it stands for. */
  steps?: string[]
}

/** How much of the work shows. */
export interface Shown {
  /** Whether a batch of steps is one row until it is opened. */
  fold: boolean
  /** Whether steps are open, with what they wrote, unless they are in `toggled`. */
  details: boolean
  toggled: Set<string>
  /** Steps whose batch is the other way around than `details` has it. */
  folds: Set<string>
  /** Whether messages have a row for what can be done with them. */
  bars: boolean
  /** The colors of the images that were sent, by their ids. */
  swatches: Map<string, number[]>
}

/** Whether a batch shows its steps: one that has a step of its own open does. */
function unfolded(steps: string[], shown: Shown): boolean {
  const turned = steps.some((id) => shown.folds.has(id))
  return shown.details ? !turned : turned || steps.some((id) => shown.toggled.has(id))
}

/** Shows the steps of a batch, or puts them away with all that was open in them. */
export function turnFold(steps: string[], shown: Shown): void {
  const open = unfolded(steps, shown)
  for (const id of steps) {
    shown.folds.delete(id)
    if (open && !shown.details) {
      shown.toggled.delete(id)
    }
  }
  if (open === shown.details) {
    shown.folds.add(steps[0] ?? "")
  }
}

/** Where a block is, or the one it is folded into, or -1. */
export function blockAt(blocks: Block[], id: string): number {
  const at = blocks.findIndex((block) => block.id === id)
  if (at >= 0) {
    return at
  }
  const step = id.startsWith(FOLD) ? id.slice(FOLD.length) : id
  const own = blocks.findIndex((block) => block.id === step)
  return own >= 0 ? own : blocks.findIndex((block) => block.steps?.includes(step) === true)
}

const SAID = new Set(["user_message", "assistant_message", "sent_message", "proposed_plan"])
const LONGEST = 400
const OUTPUT_ROWS = 40

/** Wide enough that a line is whole. */
const WHOLE = 4000

function row(line: Line, item = "", lead = 0): Row {
  return { line, raised: false, spins: false, item, thread: "", lead }
}

/** Lays a thread out as rows, keeping each item's until what it draws from changes. */
export class Transcript {
  private look: Look | null = null
  private markdown: ReturnType<typeof createMarkdown> | null = null
  private cache = new Map<string, { key: string; block: Block | null }>()
  private generation = -1
  private threadId = ""
  private width = 80
  private root = ""
  private home = ""
  private bars = false
  private swatches = new Map<string, number[]>()

  blocks(
    model: ThreadModel,
    look: Look,
    width: number,
    root: string,
    home: string,
    shown: Shown,
  ): Block[] {
    const generation = look.frame.styles.generation()
    if (generation !== this.generation || model.id !== this.threadId || root !== this.root) {
      this.cache.clear()
      this.generation = generation
      this.threadId = model.id
    }
    if (this.markdown === null) {
      this.markdown = createMarkdown(look.frame.styles, theme, { tables: { border: "open" } })
    }
    this.look = look
    this.root = root
    this.home = home
    this.bars = shown.bars
    this.swatches = shown.swatches
    const out: Block[] = []
    let batch: Item[] = []
    const flush = (last: boolean) => {
      if (batch.length > 0) {
        this.batch(model, look, width, batch, shown, last, out)
        batch = []
      }
    }
    for (const item of model.items) {
      if (!model.shows(item)) {
        continue
      }
      if (shown.fold && isWork(item)) {
        if (!this.blank(model, item)) {
          batch.push(item)
        }
        continue
      }
      const block = this.drawn(model, look, item, shown.details !== shown.toggled.has(item.id), width)
      if (block !== null) {
        flush(false)
        out.push(block)
      }
    }
    flush(true)
    return out
  }

  /** Whether a step has nothing to show yet, or shows elsewhere. */
  private blank(model: ThreadModel, item: Item): boolean {
    if (item.type === "reasoning") {
      return str(item.raw, "text").trim() === "" && !(bool(item.raw, "streaming") && item.status === "running")
    }
    return item.type === "approval_request" && awaits(item, model.requests.get(str(item.raw, "requestId")))
  }

  /** An item as it was drawn, or drawn again when what it shows changed. */
  private drawn(model: ThreadModel, look: Look, item: Item, open: boolean, width: number, inset = 0): Block | null {
    const request = model.requests.get(str(item.raw, "requestId"))
    const answered = request ? `${str(request, "status")}${str(request, "decision")}` : ""
    const key = `${item.rev}|${width}|${inset}|${open}|${answered}|${look.raised}|${this.bars}${item.type === "user_message" ? this.painted(item) : ""}`
    const known = this.cache.get(item.id)
    if (known && known.key === key) {
      return known.block
    }
    this.width = width - inset
    const block = this.block(item, open, request)
    if (block !== null) {
      block.said = SAID.has(item.type)
      this.link(look, block, item)
      for (const line of inset > 0 ? block.rows : []) {
        line.line.unshift({ text: " ".repeat(inset), style: look.plain })
        line.lead += inset
      }
    }
    this.cache.set(item.id, { key, block })
    return block
  }

  private painted(item: Item): string {
    let out = ""
    for (const attachment of list(item.raw, "attachments")) {
      out += `|${this.swatches.get(str(attachment, "id"))?.join() ?? ""}`
    }
    return out
  }

  /** The steps between two things that are said: one row, with a row for each below it while open. */
  private batch(model: ThreadModel, look: Look, width: number, items: Item[], shown: Shown, last: boolean, out: Block[]): void {
    const first = items[0]
    if (!first) {
      return
    }
    const openly = (item: Item) => shown.details !== shown.toggled.has(item.id)
    if (items.length === 1) {
      const block = this.drawn(model, look, first, openly(first), width)
      if (block !== null) {
        out.push(block)
      }
      return
    }
    const steps = items.map((item) => item.id)
    const open = unfolded(steps, shown)
    const id = FOLD + first.id
    if (!open && ((last && model.activeRun() !== null) || items.some(goesOn))) {
      out.push(this.current(model, look, width, items, id, steps))
      return
    }
    let rev = 0
    for (const item of items) {
      rev += item.rev
    }
    const key = `${items.length}|${rev}|${items.at(-1)?.id}|${width}|${open}`
    const known = this.cache.get(id)
    if (known && known.key === key && known.block !== null) {
      out.push(known.block)
    } else {
      const sum = tally(items)
      const line: Line = [{ text: open ? "▾ " : "▸ ", style: look.dim }]
      const ends: Line = []
      if (sum.added + sum.removed > 0) {
        ends.push({ text: `  +${sum.added}`, style: look.good }, { text: ` -${sum.removed}`, style: look.bad })
      }
      if (sum.failed > 0) {
        // One that was put right since is only worth a mention.
        ends.push({ text: `  ${sum.failed} failed`, style: wentWrong(items.at(-1) ?? first) ? look.bad : look.dim })
      }
      const room = width - 2 - ends.reduce((total, span) => total + widthOf(span.text), 0)
      line.push({ text: cut(sentence(sum.parts, room), Math.max(8, room)), style: look.dim }, ...ends)
      const block = { id, rows: [row(line, id, 2)], tight: true, steps }
      this.cache.set(id, { key, block })
      out.push(block)
    }
    for (const item of open ? items : []) {
      const block = this.drawn(model, look, item, openly(item), width, 2)
      if (block !== null) {
        out.push(block)
      }
    }
  }

  /** While the agent works, the row of a batch is what it does now. */
  private current(model: ThreadModel, look: Look, width: number, items: Item[], id: string, steps: string[]): Block {
    const now = items.findLast(goesOn) ?? items.at(-1)
    const count = `  ${items.length} steps`
    const own = now ? this.drawn(model, look, now, false, width - count.length)?.rows[0] : undefined
    const line: Line = [...(own?.line ?? []), { text: count, style: look.dim }]
    if (own?.spins !== true) {
      line[0] = { text: "▸ ", style: look.dim }
    }
    const head = row(line, id, 2)
    head.spins = own?.spins === true
    return { id, rows: [head], tight: true, steps }
  }

  /** What an item says, in whole lines as they are drawn. */
  whole(item: Item): string[] {
    const raw = item.raw
    if (item.type === "assistant_message" || item.type === "sent_message" || item.type === "proposed_plan") {
      const source = clean(str(raw, item.type === "proposed_plan" ? "markdown" : "text"))
      return (this.markdown?.lines(source, WHOLE) ?? []).map((line) => line.map((span) => span.text).join(""))
    }
    return clean(["text", "input", "output", "message", "summary", "result", "progress", "prompt"].map((name) => str(raw, name)).join("\n")).replaceAll("**", item.type === "reasoning" ? "" : "**").split("\n")
  }

  /** Makes the web addresses in what an item says into links. */
  private link(look: Look, block: Block, item: Item): void {
    const raw = item.raw
    // A row that opens and closes its item does only that; what it shows below may have links.
    const rows = block.rows.filter((line, index) => index > 0 || line.item === "")
    const source = ["text", "markdown", "output", "input", "message", "summary"].map((name) => str(raw, name)).join("\n") + list(raw, "results").map((result) => ` ${str(result, "url")}`).join("")
    if (!source.includes("://")) {
      return
    }
    const parts = linkParts(rows.map((line) => line.line.map((span) => span.text).join("")), clean(source))
    for (const [index, line] of rows.entries()) {
      const own = parts.filter((part) => part.row === index)
      if (own.length > 0) {
        const style = (url: string) => look.frame.styles.style({ ...(line.raised ? (look.frame.tint ?? {}) : {}), ...theme.link, link: url })
        line.line = withLinks(line.line, own, look.frame.styles, style)
      }
    }
  }

  private block(item: Item, open: boolean, request: unknown): Block | null {
    const look = this.look
    if (look === null) {
      return null
    }
    const raw = item.raw
    const type = item.type
    if (type === "user_message") {
      return this.userMessage(look, item)
    }
    if (type === "assistant_message" || type === "sent_message") {
      const text = str(raw, "text")
      return text.trim() === "" ? null : { id: item.id, rows: this.prose(text), tight: false }
    }
    if (type === "proposed_plan") {
      const rows = [row([{ text: "Plan", style: look.accentBold }]), row([])]
      for (const line of this.prose(str(raw, "markdown"), 2)) {
        line.line.unshift({ text: "│ ", style: look.accent })
        line.lead += 2
        rows.push(line)
      }
      return { id: item.id, rows, tight: false }
    }
    if (type === "todo_list") {
      return this.steps(look, item)
    }
    if (type === "reasoning") {
      return this.reasoning(look, item, open)
    }
    if (type === "command_execution") {
      return this.command(look, item, open)
    }
    if (type === "file_change") {
      return this.fileChange(look, item, open)
    }
    if (type === "dynamic_tool") {
      return this.tool(look, item, open)
    }
    if (type === "file_search") {
      const found = list(raw, "results")
      const lines: string[] = []
      for (const result of found) {
        const line = num(result, "line")
        const at = line > 0 ? `:${line}` : ""
        const preview = oneLine(str(result, "preview"))
        lines.push(`${this.path(str(result, "fileName"))}${at}${preview === "" ? "" : `  ${preview}`}`)
      }
      const what = str(raw, "pattern") || str(raw, "title") || "files"
      return this.work(look, item, "Search", what, found.length > 0 ? plural(found.length, "result") : "", open, lines)
    }
    if (type === "web_search") {
      const patterns: string[] = []
      for (const pattern of list(raw, "patterns")) {
        patterns.push(String(pattern))
      }
      const lines: string[] = []
      for (const result of list(raw, "results")) {
        lines.push(`${str(result, "title")}  ${str(result, "url")}`.trim())
      }
      const what = patterns.join(", ") || str(raw, "title")
      return this.work(look, item, "Web", what, lines.length > 0 ? plural(lines.length, "result") : "", open, lines)
    }
    if (type === "subagent") {
      return this.subagent(look, item, open)
    }
    if (type === "approval_request") {
      return this.approval(look, item, request)
    }
    if (type === "user_input_request") {
      return this.answered(look, item, request)
    }
    if (type === "checkpoint") {
      return this.checkpoint(look, item, open)
    }
    if (type === "compaction") {
      const before = num(raw, "beforeTokenCount")
      const after = num(raw, "afterTokenCount")
      const saved = before > 0 && after > 0 ? ` · ${tokens(before)} → ${tokens(after)}` : ""
      return this.rule(look, item, `${item.status === "running" ? "Compacting context" : "Context compacted"}${saved}`)
    }
    if (type === "error") {
      const failure = obj(raw, "failure")
      const retry = obj(raw, "retry")
      const attempt = num(retry, "attempt")
      const text = str(failure, "message") || "The agent failed."
      return this.note(look, item, "×", look.bad, attempt > 0 ? `${text} Retrying (${attempt}).` : text)
    }
    if (type === "system_notice") {
      const level = str(raw, "level")
      const style = level === "error" ? look.bad : level === "info" ? look.dim : look.warn
      return this.note(look, item, level === "info" ? "·" : "!", style, str(raw, "message"))
    }
    if (type === "notification") {
      const outcome = str(raw, "outcome")
      const good = outcome === "completed"
      return this.note(look, item, good ? "·" : "!", good ? look.dim : look.warn, str(raw, "summary"))
    }
    if (type === "run_interrupt_result") {
      return this.note(look, item, "■", look.dim, "Stopped")
    }
    if (type === "run_interrupt_request") {
      return null
    }
    if (type === "handoff") {
      const model = str(raw, "toModel") || str(raw, "toProviderInstanceId")
      return this.rule(look, item, `Switched to ${model}`)
    }
    if (type === "fork") {
      return this.rule(look, item, "Forked from here")
    }
    if (type === "thread_created") {
      const block = this.note(look, item, "→", look.dim, `Started a thread with ${str(raw, "targetModel")}`)
      for (const line of block.rows) {
        line.thread = str(raw, "targetThreadId")
      }
      return block
    }
    if (type === "secret_request" || type === "link_request" || type === "feedback_request" || type === "handoff_request") {
      return this.elsewhere(look, item)
    }
    // An item this version does not know still says that something happened.
    const title = str(raw, "title") || type.replaceAll("_", " ")
    return this.work(look, item, "", title, "", open, [])
  }

  /** Markdown, `less` cells narrower than the transcript. */
  private prose(source: string, less = 0): Row[] {
    const rows: Row[] = []
    // Drawn from the cache, so its spans are copied before any row is changed.
    for (const line of this.markdown?.lines(clean(source), Math.max(10, this.width - less)) ?? []) {
      rows.push(row([...line], "", this.codeAt(line)))
    }
    return rows
  }

  /** How far in a line of a code block is drawn, which is not part of the code. */
  private codeAt(line: Line): number {
    const code = line.at(-1)
    const before = line.slice(0, -1).map((span) => span.text).join("")
    return code !== undefined && code.style === this.look?.code && before.trim() === "" ? before.length : 0
  }

  private path(path: string): string {
    return shortPath(path, this.root, this.home)
  }

  private wrapped(text: string, width: number): string[] {
    const out: string[] = []
    for (const line of text.split("\n")) {
      if (line === "") {
        out.push("")
        continue
      }
      for (const part of wrap(line, Math.max(1, width))) {
        out.push(part)
      }
    }
    return out
  }

  private userMessage(look: Look, item: Item): Block {
    const raw = item.raw
    const base = look.raised < 0 ? look.plain : look.raised
    const rows: Row[] = []
    const add = (line: Line) => {
      const next = row(line, "", 2)
      next.raised = true
      rows.push(next)
      return next
    }
    const from = str(raw, "createdBy")
    if (from === "agent" || from === "system") {
      const who = str(raw, "scheduledTaskId") !== "" ? "Scheduled task" : from === "agent" ? "Another thread" : "T3 Code"
      add([{ text: "┃ ", style: look.raisedDim }, { text: who, style: look.raisedDim }]).lead = -1
    }
    const bar = from === "user" || from === "" ? look.raisedAccent : look.raisedDim
    const lines = this.wrapped(clean(str(raw, "text")).trimEnd(), this.width - 3)
    const shown = lines.length > LONGEST ? lines.slice(0, LONGEST) : lines
    for (const line of shown) {
      add([{ text: "┃ ", style: bar }, { text: line, style: base }])
    }
    if (shown.length < lines.length) {
      add([{ text: "┃ ", style: bar }, { text: `${lines.length - shown.length} more lines`, style: look.raisedDim }]).lead = -1
    }
    for (const attachment of list(raw, "attachments")) {
      const name = str(attachment, "name") || str(attachment, "type") || "file"
      const id = str(attachment, "type") === "image" ? str(attachment, "id") : ""
      const swatches = this.swatches.get(id) ?? []
      if (id === "") {
        add([{ text: "┃ ", style: bar }, { text: `+ ${clean(name)}`, style: look.raisedDim }])
        continue
      }
      // The background of the window shows through, as a pill in the message.
      const said = cut(clean(name), this.width - 12)
      const line = add([{ text: "┃ ", style: bar }, { text: " ", style: look.plain }, ...boxes(look, swatches), { text: `${swatches.length > 0 ? " " : ""}${said} `, style: look.plain }])
      line.lead = swatches.length > 0 ? 4 + swatches.length : 3
      line.image = { id, name, from: 2, columns: line.lead + widthOf(said) - 1, unread: !this.swatches.has(id) }
    }
    if (this.bars && (from === "user" || from === "")) {
      rows.push(row([], "", -1))
      return { id: item.id, rows, tight: false, bar: true }
    }
    return { id: item.id, rows, tight: false }
  }

  private steps(look: Look, item: Item): Block {
    const rows: Row[] = [row([{ text: "Steps", style: look.bold }])]
    for (const step of list(item.raw, "steps")) {
      const status = str(step, "status")
      const done = status === "completed"
      const now = status === "running"
      const mark = done ? "✓" : now ? "▸" : "○"
      const lines = this.wrapped(oneLine(str(step, "text")), this.width - 4)
      lines.forEach((line, index) => {
        rows.push(
          row([
            { text: index === 0 ? `  ${mark} ` : "    ", style: done ? look.good : now ? look.accent : look.dim },
            { text: line, style: done ? look.dim : now ? look.bold : look.plain },
          ], "", 4),
        )
      })
    }
    return { id: item.id, rows, tight: false }
  }

  /** One row for a piece of work, and its details under it while it is open. */
  private work(
    look: Look,
    item: Item,
    verb: string,
    what: string,
    end: string,
    open: boolean,
    details: string[],
    failed = false,
  ): Block {
    const status = item.status
    const running = status === "running" || status === "pending"
    const bad = failed || status === "failed"
    const stopped = status === "interrupted" || status === "cancelled"
    const mark = running ? " " : bad ? "×" : stopped ? "■" : "✓"
    const line: Line = [
      { text: `${mark} `, style: running ? look.accent : bad ? look.bad : look.dim },
    ]
    if (verb !== "") {
      line.push({ text: `${verb} `, style: look.dim })
    }
    const room = this.width - 2 - (verb === "" ? 0 : widthOf(verb) + 1) - (end === "" ? 0 : widthOf(end) + 2)
    line.push({ text: cut(what, Math.max(8, room)), style: running ? look.plain : look.dim })
    if (end !== "") {
      line.push({ text: `  ${end}`, style: bad ? look.bad : look.dim })
    }
    const first = row(line, item.id, 2)
    first.spins = running
    const rows = [first]
    if (open) {
      for (const detail of this.tail(details)) {
        rows.push(row([{ text: "  │ ", style: look.faint }, { text: detail, style: look.dim }], item.id, 4))
      }
    }
    return { id: item.id, rows, tight: true }
  }

  /** Output lines cut to the width, the last of them when there are many. */
  private tail(lines: string[]): string[] {
    const room = Math.max(8, this.width - 4)
    const kept = lines.length > OUTPUT_ROWS ? lines.slice(-OUTPUT_ROWS) : lines
    const out = kept.map((line) => cut(line, room))
    if (kept.length < lines.length) {
      out.unshift(`… ${lines.length - kept.length} lines above`)
    }
    return out
  }

  private command(look: Look, item: Item, open: boolean): Block {
    const raw = item.raw
    const input = clean(str(raw, "input")).trim()
    const exit = get(raw, "exitCode")
    const spent = time(raw, "completedAt") - time(raw, "startedAt")
    const ends: string[] = []
    if (typeof exit === "number" && exit !== 0) {
      ends.push(`exit ${exit}`)
    }
    if (time(raw, "completedAt") > 0 && spent >= 2000) {
      ends.push(took(spent))
    }
    const lines: string[] = []
    if (open) {
      if (input.includes("\n") || widthOf(input) > this.width - 16) {
        for (const line of this.wrapped(input, this.width - 6)) {
          lines.push(line)
        }
        lines.push("")
      }
      if (bool(raw, "outputOmitted")) {
        lines.push("Loading output…")
      }
      const output = clean(str(raw, "output")).trimEnd()
      if (output !== "") {
        for (const line of output.split("\n")) {
          lines.push(line)
        }
      }
    }
    const description = oneLine(str(raw, "description"))
    const what = description !== "" ? description : oneLine(input)
    // T3 Code reports its own steps, such as preparing a worktree, as commands with no command.
    const own = input.startsWith("Preparing ")
    return this.work(look, item, own ? "" : "$", what, ends.join(" · "), open, lines, wentWrong(item))
  }

  private fileChange(look: Look, item: Item, open: boolean): Block {
    const raw = item.raw
    const changes = list(raw, "changes")
    const named = str(raw, "fileName")
    const name = changes.length > 1 ? plural(changes.length, "file") : this.path(named)
    const block = this.work(look, item, "Edit", name, "", false, [])
    const added = num(raw, "additions")
    const removed = num(raw, "deletions")
    const line = block.rows[0]?.line
    if (line && added + removed > 0) {
      line.push({ text: `  +${added}`, style: look.good }, { text: ` -${removed}`, style: look.bad })
    }
    if (!open) {
      return block
    }
    for (const change of changes.length > 1 ? changes : []) {
      const what = `${str(change, "operation")} ${this.path(str(change, "path"))}`
      block.rows.push(row([{ text: "  │ ", style: look.faint }, { text: what, style: look.dim }], item.id, 4))
    }
    const source = str(raw, "diffStr")
    let lines: DiffLine[] = []
    if (source !== "") {
      lines = readDiff(clean(source)).lines.filter((entry) => entry.kind !== "file")
    }
    if (lines.length === 0) {
      lines = replaceDiff(clean(str(raw, "oldStr")), clean(str(raw, "newStr")))
    }
    const kept = lines.slice(0, OUTPUT_ROWS * 2)
    for (const entry of kept) {
      const text = entry.kind === "hunk" ? "⋯" : `${diffMark(entry.kind)} ${entry.text}`
      block.rows.push(
        row(
          [{ text: "  │ ", style: look.faint }, { text: cut(text, this.width - 4), style: diffStyle(look, entry.kind) }],
          item.id,
          4,
        ),
      )
    }
    if (kept.length < lines.length) {
      const more = `… ${lines.length - kept.length} more lines`
      block.rows.push(row([{ text: "  │ ", style: look.faint }, { text: more, style: look.dim }], item.id, 4))
    }
    return block
  }

  private tool(look: Look, item: Item, open: boolean): Block {
    const raw = item.raw
    const name = str(raw, "toolName")
    const title = oneLine(str(raw, "title"))
    const input = get(raw, "input")
    const subject = this.subject(input)
    const verb = title !== "" && title.length < 40 ? title : (name.split("__").pop() ?? name) || "Tool"
    const lines: string[] = []
    if (open) {
      const given = typeof input === "string" ? input : input === undefined || input === null ? "" : JSON.stringify(input, null, 2)
      for (const line of given === "" || given === "{}" ? [] : clean(given).split("\n")) {
        lines.push(line)
      }
      if (bool(raw, "outputOmitted")) {
        lines.push("Loading output…")
      }
      const output = textOf(get(raw, "output"))
      if (output !== "") {
        lines.push("")
        for (const line of clean(output).trimEnd().split("\n")) {
          lines.push(line)
        }
      }
    }
    return subject === ""
      ? this.work(look, item, "", verb, "", open, lines)
      : this.work(look, item, verb, subject, "", open, lines)
  }

  /** What a tool worked on: its input's path, query, or other short text. */
  private subject(input: unknown): string {
    if (typeof input === "string") {
      return oneLine(input)
    }
    for (const key of ["file_path", "path", "filePath", "pattern", "query", "url", "command", "description", "name"]) {
      const value = str(input, key)
      if (value !== "") {
        return this.path(oneLine(value))
      }
    }
    if (isObj(input)) {
      for (const key of Object.keys(input)) {
        const value = str(input, key)
        if (value !== "") {
          return oneLine(value)
        }
      }
    }
    return ""
  }

  private reasoning(look: Look, item: Item, open: boolean): Block | null {
    const text = clean(str(item.raw, "text")).trim()
    const streaming = bool(item.raw, "streaming") && item.status === "running"
    if (text === "" && !streaming) {
      return null
    }
    const plain = text.replaceAll("**", "")
    const lines = plain.split("\n").filter((line) => line.trim() !== "")
    const line = lines.length === 0 ? "" : (lines[streaming ? lines.length - 1 : 0] ?? "")
    const block = this.work(look, item, streaming ? "Thinking" : "", oneLine(line), "", false, [])
    const first = block.rows[0]
    if (first && !streaming) {
      first.spins = false
      first.line[0] = { text: "∴ ", style: look.dim }
    }
    if (open) {
      for (const part of this.wrapped(plain, this.width - 4)) {
        block.rows.push(row([{ text: "  │ ", style: look.faint }, { text: part, style: look.italic }], item.id, 4))
      }
    }
    return block
  }

  private subagent(look: Look, item: Item, open: boolean): Block {
    const raw = item.raw
    const title = oneLine(str(raw, "title")) || oneLine(str(raw, "prompt"))
    const lines: string[] = []
    if (open) {
      const said = clean(str(raw, "result") || str(raw, "progress") || str(raw, "prompt")).trim()
      for (const line of this.wrapped(said, this.width - 4)) {
        lines.push(line)
      }
    }
    const child = str(raw, "childThreadId")
    const block = this.work(look, item, "Agent", title, child === "" ? "" : "→", open, lines)
    const first = block.rows[0]
    if (first) {
      first.thread = child
    }
    return block
  }

  private approval(look: Look, item: Item, request: unknown): Block | null {
    if (awaits(item, request)) {
      return null
    }
    const status = str(request, "status")
    const decision = str(request, "decision")
    const refused = decision === "decline" || decision === "cancel" || status === "cancelled"
    const what = oneLine(str(item.raw, "prompt")) || str(item.raw, "requestKind").replaceAll("-", " ")
    const verb = refused ? "Declined" : status === "expired" ? "Expired" : "Allowed"
    const block = this.work(look, item, verb, what, "", false, [])
    const first = block.rows[0]
    if (first) {
      first.spins = false
      first.line[0] = { text: refused ? "× " : "✓ ", style: look.dim }
      first.item = ""
    }
    return block
  }

  private answered(look: Look, item: Item, request: unknown): Block | null {
    if (str(request, "status") === "pending") {
      return null
    }
    const answers = obj(request, "answers")
    const rows: Row[] = []
    for (const question of list(item.raw, "questions")) {
      const answer = get(answers, str(question, "id"))
      const said = Array.isArray(answer) ? (answer as unknown[]).map((part) => String(part)).join(", ") : typeof answer === "string" ? answer : ""
      const asked = this.wrapped(oneLine(str(question, "question")), this.width - 2)
      asked.forEach((line, index) => {
        rows.push(row([{ text: index === 0 ? "? " : "  ", style: look.dim }, { text: line, style: look.dim }], "", 2))
      })
      for (const line of this.wrapped(said === "" ? "No answer" : clean(said), this.width - 2)) {
        rows.push(row([{ text: "  ", style: look.plain }, { text: line, style: said === "" ? look.dim : look.plain }], "", 2))
      }
    }
    return rows.length === 0 ? null : { id: item.id, rows, tight: false }
  }

  private checkpoint(look: Look, item: Item, open: boolean): Block | null {
    const files = list(item.raw, "files")
    const totals = obj(item.raw, "filesTotal")
    const count = num(totals, "count") || files.length
    if (count === 0) {
      return null
    }
    let added = num(totals, "additions")
    let removed = num(totals, "deletions")
    if (num(totals, "count") === 0) {
      for (const file of files) {
        added += num(file, "additions")
        removed += num(file, "deletions")
      }
    }
    const rows = [
      row(
        [
          { text: "± ", style: look.dim },
          { text: `${plural(count, "file")} changed`, style: look.plain },
          { text: `  +${added}`, style: look.good },
          { text: ` -${removed}`, style: look.bad },
          { text: "  ctrl+g", style: look.dim },
        ],
        item.id,
        2,
      ),
    ]
    for (const file of open ? files : []) {
      rows.push(
        row(
          [
            { text: "  │ ", style: look.faint },
            { text: cut(str(file, "path"), Math.max(8, this.width - 18)), style: look.dim },
            { text: `  +${num(file, "additions")}`, style: look.good },
            { text: ` -${num(file, "deletions")}`, style: look.bad },
          ],
          item.id,
          4,
        ),
      )
    }
    return { id: item.id, rows, tight: false }
  }

  private note(look: Look, item: Item, mark: string, style: number, text: string): Block {
    const rows: Row[] = []
    this.wrapped(clean(text), this.width - 2).forEach((line, index) => {
      rows.push(row([{ text: index === 0 ? `${mark} ` : "  ", style }, { text: line, style }], "", 2))
    })
    return { id: item.id, rows, tight: false }
  }

  private rule(look: Look, item: Item, label: string): Block {
    const text = ` ${cut(label, this.width - 6)} `
    const after = Math.max(0, this.width - 3 - widthOf(text))
    const line: Line = [
      { text: "───", style: look.faint },
      { text, style: look.dim },
      { text: "─".repeat(after), style: look.faint },
    ]
    return { id: item.id, rows: [row(line, "", 4)], tight: false }
  }

  /** A card only T3 Code's own apps can answer. */
  private elsewhere(look: Look, item: Item): Block {
    const raw = item.raw
    const status =
      str(raw, "secretStatus") || str(raw, "linkStatus") || str(raw, "handoffStatus") || str(raw, "feedbackStatus")
    const label = str(raw, "label") || str(raw, "reason")
    const what = item.type.replace("_request", "").replace("link", "environment link")
    const open = status === "pending"
    const said = `The agent asked for a ${what}${label === "" ? "" : `: ${label}`}.`
    const next = open ? " Answer it in the T3 Code app." : ` ${status.charAt(0).toUpperCase()}${status.slice(1)}.`
    return this.note(look, item, open ? "!" : "·", open ? look.warn : look.dim, said + next)
  }
}

/** A color as it is, or a step away from a background it would not show on. */
function visible(color: number, back: string): number {
  const under = Number.parseInt(back.slice(1), 16)
  if (Number.isNaN(under) || [16, 8, 0].some((shift) => Math.abs(((color >> shift) & 255) - ((under >> shift) & 255)) > 24)) {
    return color
  }
  const dark = ((under >> 8) & 255) < 128
  return [16, 8, 0].reduce((out, shift) => out | (Math.max(0, Math.min(255, ((under >> shift) & 255) + (dark ? 32 : -32))) << shift), 0)
}

/** An image as a row of boxes in its colors. */
export function boxes(look: Look, swatches: number[], raised = false): Line {
  const back = raised ? String(look.frame.tint?.bg ?? "") : (look.frame.background ?? "")
  return swatches.map((own) => {
    const color = visible(own, back)
    const fg: `#${string}` = `#${color.toString(16).padStart(6, "0")}`
    return { text: "■", style: look.frame.styles.style({ ...(raised ? (look.frame.tint ?? {}) : {}), fg }) }
  })
}

/** Whether an approval has yet to be answered. */
function awaits(item: Item, request: unknown): boolean {
  const status = str(request, "status")
  return status === "pending" || (status === "" && item.status !== "completed")
}

/** `value` in at most `room` cells, ending in an ellipsis when some of it is left out. */
export function cut(value: string, room: number): string {
  if (room <= 0) {
    return ""
  }
  // Most lines are plain and short: their length is their width.
  if (value.length <= room && !/[^\x20-\x7e]/.test(value)) {
    return value
  }
  if (widthOf(value) <= room) {
    return value
  }
  let out = ""
  let width = 0
  for (const char of value) {
    const next = widthOf(char)
    if (width + next > room - 1) {
      break
    }
    out += char
    width += next
  }
  return `${out}…`
}

export function tokens(count: number): string {
  return count < 1000 ? String(count) : count < 1_000_000 ? `${Math.round(count / 1000)}k` : `${(count / 1_000_000).toFixed(1)}M`
}

/** The text in a tool's output, whichever of the usual shapes it has. */
function textOf(value: unknown): string {
  if (typeof value === "string") {
    return value
  }
  if (Array.isArray(value)) {
    return (value as unknown[]).map((part) => textOf(part)).filter((part) => part !== "").join("\n")
  }
  for (const key of ["text", "output", "content", "stdout", "result"]) {
    const found = get(value, key)
    if (typeof found === "string" || Array.isArray(found)) {
      return textOf(found)
    }
  }
  return value === undefined || value === null ? "" : JSON.stringify(value, null, 2)
}

/** A file mention as T3 Code writes one: its name, linked to its encoded path. */
export function mention(path: string): string {
  const name = baseName(path).replace(/[\\[\]]/g, "\\$&")
  const target = encodeURI(path)
    .replaceAll("(", "%28")
    .replaceAll(")", "%29")
    .replaceAll("&", "%26")
    .replaceAll("#", "%23")
    .replaceAll("?", "%3F")
    .replaceAll("\\", "%5C")
  return `[${name}](${target.includes("/") || target.includes(".") ? target : `./${target}`})`
}
