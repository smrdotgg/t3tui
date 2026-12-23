import { drawBox, fill, type Frame, Input, type Line, type Rect, text, widthOf, wrap } from "tui"
import type { App, Choice } from "./app.ts"
import { LEAST_ASIDE, modeLabel, NARROWEST } from "./app.ts"
import { drawAside, drawTerminal } from "./aside-view.ts"
import type { Browser, Row } from "./browse.ts"
import { diffMark, diffStyle } from "./diff.ts"
import { sizeOf } from "./clipboard.ts"
import { cover, drawOver, drawTip, drawUpdate, hit, overlay, rightText, spinner, spinnerDrawn } from "./draw.ts"
import { drawLine, EditorField } from "./editor.ts"
import { editorName } from "./open.ts"
import { ends, partOf, passes, plainOf } from "./pick.ts"
import { ASIDE } from "./config.ts"
import { ago, baseName, clean, oneLine, plural, shortPath, took } from "./format.ts"
import { num, str, time } from "./json.ts"
import { type Look, lookOf, theme } from "./look.ts"
import { wakesIn } from "./snooze.ts"
import { MenuStage, Stage } from "./stage.ts"
import type { Attention, Section, ThreadRow } from "./store.ts"
import { type Block, blockAt, boxes, cut, tokens } from "./transcript.ts"
import { drawUsage, drawUsageButton } from "./usage-view.ts"

const WIDE = 100
const WIDEST = 116
/** The least a thread is squeezed to by the panel over it. */
const NARROW = 40
/** What a dragged sidebar leaves of the window. */
const MAIN = 60
/** What the thread keeps when the panel sits beside it. */
const THREAD = 64

export function draw(app: App, frame: Frame): void {
  const look = lookOf(frame)
  app.hits = []
  app.transcriptShown = false
  frame.mouse = app.mouse
  if (app.toast !== null && app.toast.until < Date.now()) {
    app.toast = null
  }
  Stage.Root(
    frame,
    { id: "app", first: (key) => app.key(key), pointed: (key, from) => app.pointed(key, from) },
    (stage) =>
      Stage.Layer(stage, frame.rect, () => {
        if (app.connect !== null) {
          drawConnect(app, look, frame.rect)
        } else {
          drawMain(app, look, frame.rect)
        }
      }),
  )
  if (app.picker !== null || app.browser !== null || app.menu !== null) {
    app.hits = []
    const cursor = frame.cursor
    const Over = app.menu !== null ? MenuStage : Stage
    Over.Root(
      frame,
      { id: app.menu !== null ? "menu" : "over", first: (key) => app.key(key), pointed: (key, from) => app.pointed(key, from) },
      (stage) =>
        Over.Layer(stage, frame.rect, () => {
          // The field under this one no longer has the focus, nor the cursor.
          if (frame.cursor === cursor) {
            frame.cursor = null
          }
          drawPicker(app, look, frame.rect)
          drawBrowser(app, look, frame.rect)
          drawMenu(app, look, frame.rect)
        }),
    )
  }
  drawNoMouse(app, look)
  drawOver(app, frame)
  drawTip(app, look)
  app.spins = spinnerDrawn()
  app.updateTitle()
}

/** Says that the mouse does not get here, and where it would. In colors that nobody misses: it looks broken otherwise. */
function drawNoMouse(app: App, look: Look): void {
  if (!app.warns()) {
    return
  }
  const frame = look.frame
  const { columns, rows } = frame.rect
  const lines: [string, string][] =
    app.noMouse === "tmux"
      ? [
          ["", "tmux keeps clicks, the wheel and drags to itself."],
          ["", "To let them through, run:"],
          ["tmux set -g mouse on", ""],
          ["", "The same line in ~/.tmux.conf, without the first"],
          ["", "word, keeps it on."],
        ]
      : [
          ["", "This terminal keeps clicks, the wheel and drags to"],
          ["", "itself. They work in Windows Terminal, which is free"],
          ["", `in the Microsoft Store${app.hasWindow ? ", and in T3TUI's window." : "."}`],
        ]
  lines.push(["", ""])
  if (app.noMouse === "terminal" && app.hasWindow) {
    lines.push(["alt+m", "Open T3TUI in its own window"])
  }
  lines.push(["f1", "Every action has a key"], ["esc", "Hide this"])
  const style = (bold: boolean) => frame.styles.style({ fg: 0, bg: 11, bold })
  const width = Math.min(56, columns)
  const height = lines.length + 4
  const keys = Math.max(...lines.map(([key, said]) => (said === "" ? 0 : widthOf(key))))
  const area = { x: Math.max(0, columns - width - 1), y: Math.max(0, rows - height - 6), columns: width, rows: height }
  fill(frame.cells, area, style(false))
  drawBox(frame.cells, area, { border: "rounded", style: style(false) })
  text(frame, area.x + 2, area.y + 1, cut("The mouse does not work in this terminal", width - 4), style(true))
  for (const [index, [key, said]] of lines.entries()) {
    const y = area.y + 3 + index
    text(frame, area.x + 2, y, key, style(true))
    const from = area.x + 2 + (key === "" ? 0 : keys + 2)
    text(frame, from, y, cut(said, area.x + width - 2 - from), style(false))
  }
}

// Connecting

function drawConnect(app: App, look: Look, rect: Rect): void {
  const connect = app.connect
  if (connect === null) {
    return
  }
  const frame = look.frame
  const width = Math.min(72, rect.columns - 4)
  const x = Math.max(2, Math.floor((rect.columns - width) / 2))
  let y = Math.max(1, Math.floor(rect.rows / 2) - 6)
  const say = (value: string, style: number) => {
    for (const line of wrap(value, width)) {
      text(frame, x, y++, line, style)
    }
  }
  const tunnel = connect.link !== ""
  if (tunnel) {
    say("Where is that server?", look.accentBold)
    y++
    say("The link names an address only the server's own machine can reach. Enter the SSH host you use for that machine.", look.plain)
  } else {
    say("Connect to a T3 Code server", look.accentBold)
    y++
    say("Enter an SSH host such as you@server, and t3tui pairs through it.", look.plain)
    y++
    say("Or run `t3 pair` on the server and paste the link it prints.", look.plain)
  }
  y++
  const box = drawBox(frame.cells, { x, y, columns: width, rows: 3 }, {
    border: "rounded",
    style: connect.busy ? look.dim : look.accent,
  })
  Input.Root(
    frame,
    {
      id: tunnel ? "connect-ssh" : "connect",
      label: tunnel ? "SSH host" : "SSH host or pairing link",
      agent: "secret",
      value: connect.text,
      placeholder: tunnel ? "you@server" : "you@server or http://…/pair#token=…",
      onValueChange: (value) => {
        connect.text = value
        connect.error = ""
      },
    },
    (root) => Input.Field(root, { x: box.x + 1, y: box.y, columns: box.columns - 2, rows: 1 }),
  )
  y += 3
  if (connect.busy) {
    text(frame, x, y, `${spinner(frame)} Connecting`, look.dim)
  } else if (connect.error !== "") {
    say(connect.error, look.bad)
  } else {
    const back = tunnel || app.session !== null ? "   esc back" : ""
    text(frame, x, y, `enter connect${back}`, look.dim)
  }
}

// The main screen

function drawMain(app: App, look: Look, rect: Rect): void {
  const frame = look.frame
  if (app.usage.open) {
    drawUsage(app, look, rect)
    return
  }
  app.wide = rect.columns >= WIDE
  const beside = app.wide && app.config.sidebar
  const over = !app.wide && app.sidebarFocus
  app.sidebarShown = beside || over
  if (!app.sidebarShown) {
    app.renaming = null
  }
  app.sidebarMost = rect.columns - MAIN
  const wanted = Math.max(NARROWEST, app.config.sidebarColumns)
  const side = beside ? Math.min(wanted, app.sidebarMost) : 0
  const aside = app.aside
  aside.fits = rect.columns - side >= THREAD + ASIDE
  aside.beside = aside.fits && app.config.aside
  aside.shown = aside.beside || aside.focus
  // As wide as it was dragged, as long as that leaves the thread its room.
  aside.most = aside.fits ? rect.columns - side - THREAD : Math.max(ASIDE, rect.columns - side - NARROW)
  const panel = Math.min(Math.max(LEAST_ASIDE, app.config.asideColumns), aside.most, rect.columns)
  // Over a thread it still pushes the text aside where there is room. A terminal keeps its size.
  const pushes = aside.shown && app.terminal === null && rect.columns - side - panel >= NARROW
  const edge = aside.beside || pushes ? panel : 0
  const main = { x: side, y: 0, columns: rect.columns - side - edge, rows: rect.rows }
  aside.follow()
  if (app.viewer !== null) {
    drawViewer(app, look, main)
  } else if (app.help) {
    drawHelp(app, look, main)
  } else if (app.terminal !== null) {
    drawTerminal(app, look, main)
  } else {
    drawThread(app, look, main)
  }
  if (app.sidebarShown) {
    const columns = beside ? side : Math.min(wanted + 4, rect.columns - 4)
    app.sidebarColumns = columns
    const area = { x: 0, y: 0, columns, rows: rect.rows }
    if (over) {
      fill(frame.cells, area, look.plain)
      cover(app, 0, 0, rect.columns, rect.rows, () => app.focusSidebar(false))
      frame.cursor = null
    }
    for (let y = 0; y < rect.rows; y++) {
      text(frame, columns - 1, y, "│", app.resizing === "divider" ? look.accent : look.faint)
    }
    drawSidebar(app, look, { x: 0, y: 0, columns: columns - 1, rows: rect.rows })
    if (beside) {
      hit(app, columns - 1, 0, 1, rect.rows, () => {}, "divider")
    }
  }
  if (aside.shown) {
    const columns = panel
    aside.x = rect.columns - columns
    if (!aside.beside) {
      fill(frame.cells, { x: aside.x, y: 0, columns, rows: rect.rows }, look.plain)
      cover(app, 0, 0, aside.x, rect.rows, () => {
        aside.focus = false
      })
    }
    cover(app, aside.x, 0, columns, rect.rows, () => {})
    if (aside.focus) {
      frame.cursor = null
    }
    for (let y = 0; y < rect.rows; y++) {
      text(frame, aside.x, y, "│", app.resizing === "aside-divider" ? look.accent : look.faint)
    }
    drawAside(app, look, { x: aside.x + 1, y: 0, columns: columns - 1, rows: rect.rows })
    hit(app, aside.x, 0, 1, rect.rows, () => {}, "aside-divider")
  }
}

// The sidebar

interface SideLine {
  id: string
  kind: "heading" | "title" | "detail" | "gap" | "single"
  row: ThreadRow | null
  section: Section
  label: string
}

function attentionMark(look: Look, attention: Attention): { mark: string; style: number } {
  switch (attention) {
    case "approval":
      return { mark: "!", style: look.warn }
    case "input":
      return { mark: "?", style: look.warn }
    case "working":
      return { mark: spinner(look.frame), style: look.accent }
    case "waiting":
      return { mark: "○", style: look.accent }
    case "failed":
      return { mark: "×", style: look.bad }
    case "done":
      return { mark: "●", style: look.good }
    default:
      return { mark: " ", style: look.plain }
  }
}

const FOLDS = [
  ["working", "Working"],
  ["snoozed", "Snoozed"],
  ["settled", "Settled"],
] as const

const GAP: SideLine = { id: "", kind: "gap", row: null, section: "active", label: "" }

/** The sidebar's lines, spread over at least `room` rows. */
function sideLines(app: App, room: number): SideLine[] {
  const shell = app.session?.shell
  const out: SideLine[] = []
  if (!shell) {
    return out
  }
  const now = Date.now()
  const heading = (label: string, id: string) => {
    if (out.length > 0) {
      out.push(GAP)
    }
    out.push({ id, kind: "heading", row: null, section: "active", label })
  }
  const rows = (threads: ThreadRow[], section: Section) => {
    threads.forEach((row, index) => {
      if (index > 0) {
        out.push(GAP)
      }
      out.push({ id: row.id, kind: "title", row, section, label: "" }, { id: row.id, kind: "detail", row, section, label: "" })
    })
  }
  const pinned = app.inSection("pinned", now)
  if (pinned.length > 0) {
    heading("Pinned", "")
    rows(pinned, "pinned")
  }
  heading("Threads", "")
  rows(app.inSection("active", now), "active")
  const above = out.length
  for (const [section, name] of FOLDS) {
    const threads = app.inSection(section, now)
    if (threads.length === 0) {
      continue
    }
    const open = app.openSections.has(section)
    heading(`${open ? "▾" : "▸"} ${name} ${threads.length}`, `section:${section}`)
    // A folded section keeps the open thread's row, so a person can see where they are.
    const shown = open ? threads : threads.filter((row) => row.id === app.listedId())
    if (section === "working") {
      rows(shown, section)
    } else {
      for (const row of shown) {
        out.push({ id: row.id, kind: "single", row, section, label: "" })
      }
    }
  }
  // The folded sections sit at the bottom, as in T3 Code.
  for (let spare = room - out.length; spare > 0 && out.length > above; spare--) {
    out.splice(above, 0, GAP)
  }
  return out
}

function drawSidebar(app: App, look: Look, rect: Rect): void {
  const frame = look.frame
  const session = app.session
  const width = rect.columns
  const online = session?.phase === "online"
  const name = session?.server.name ?? ""
  text(frame, rect.x + 1, rect.y, cut(name, width - 8), look.bold)
  const mark = online ? "●" : session?.phase === "blocked" ? "×" : spinner(frame)
  text(frame, width - 5, rect.y, mark, online ? look.good : session?.phase === "blocked" ? look.bad : look.warn)
  hit(app, rect.x, rect.y, width - 3, 1, () => app.pickServer(), "", { tip: "Switch server" })
  text(frame, width - 2, rect.y, "«", look.dim)
  hit(app, width - 3, rect.y, 3, 1, () => app.toggleSidebar(), "", { tip: "Hide the sidebar", keys: "ctrl+b" })

  // Not where every row is needed for threads.
  const button = rect.rows >= 16 ? 2 : 0
  if (button > 0) {
    drawUsageButton(app, look, { x: rect.x, y: rect.y + rect.rows - 1, columns: width, rows: 1 })
  }
  const lines = sideLines(app, rect.rows - 2 - button)
  const ids: string[] = []
  for (const line of lines) {
    if (line.id !== "" && line.kind !== "detail") {
      ids.push(line.id)
    }
  }
  app.sidebarIds = ids
  if (app.sidebarFocus && !ids.includes(app.sidebarAt)) {
    app.sidebarAt = ids[0] ?? ""
  }
  const view = { x: rect.x, y: rect.y + 2, columns: width, rows: rect.rows - 2 - button }
  app.sidebarRows = view.rows
  app.sideView = { y: view.y, rows: view.rows }
  if (app.renaming !== null && !ids.includes(app.renaming.id)) {
    app.renaming = null
  }
  const carried = app.carried?.id ?? ""
  const chosen = carried !== "" ? carried : app.renaming !== null ? app.renaming.id : app.sidebarFocus ? app.sidebarAt : app.listedId()
  const most = Math.max(0, lines.length - view.rows)
  if (carried === "" && (app.sidebarFocus || !app.sidebarHeld)) {
    const at = lines.findIndex((line) => line.id === chosen && chosen !== "")
    if (at >= 0) {
      const end = lines[at + 1]?.kind === "detail" ? at + 1 : at
      if (at < app.sidebarTop) {
        app.sidebarTop = at <= 1 ? 0 : at
      } else if (end >= app.sidebarTop + view.rows) {
        app.sidebarTop = end - view.rows + 1
      }
    }
  }
  app.sidebarTop = Math.max(0, Math.min(most, app.sidebarTop))
  const now = Date.now()
  // The thread under the mouse has buttons in place of the end of its title.
  const { x: pointerX, y: pointerY } = frame.pointer
  const free = app.mouse && app.focused && app.menu === null && app.picker === null && app.browser === null && !app.choosing() && app.resizing === "" && carried === "" && app.renaming === null
  const under = free && pointerX >= view.x && pointerX < view.x + width && pointerY >= view.y && pointerY < view.y + view.rows ? (lines[app.sidebarTop + pointerY - view.y]?.id ?? "") : ""
  app.tiles = []
  for (let row = 0; row < view.rows; row++) {
    const line = lines[app.sidebarTop + row]
    if (!line) {
      break
    }
    const y = view.y + row
    if (line.row !== null) {
      app.tiles.push({ id: line.id, section: line.section, y })
    }
    // Without a tint, only an inverse row can show where the keys are: too loud while they are not.
    const on = line.id !== "" && line.id === chosen && (app.sidebarFocus || carried !== "" || look.raised >= 0)
    const current = line.id !== "" && line.id === app.listedId()
    if (on) {
      fill(frame.cells, { x: view.x, y, columns: width, rows: 1 }, look.chosen)
    }
    if (line.id !== "") {
      const id = line.id
      hit(app, view.x, y, width, 1, () => {
        app.sidebarHeld = false
        app.pressSidebar(id)
      }, `side:${id}`)
    }
    if (current) {
      text(frame, view.x, y, "▌", on ? look.chosen : look.accent)
    }
    if (carried !== "" && line.id === carried) {
      // In the hand of the mouse.
      text(frame, view.x, y, "▌", overlay(look, look.warn, look.chosen))
    }
    const plain = on ? look.chosen : look.plain
    const dim = on ? look.chosenDim : look.dim
    if (line.kind === "heading") {
      text(frame, view.x + 1, y, line.label, dim)
      if (line.id === "section:working") {
        text(frame, view.x + width - 2, y, spinner(frame), on ? dim : look.accent)
      }
    } else if (line.row !== null && line.kind !== "gap") {
      drawSideRow(app, look, line, line.row, view.x, y, width, now, plain, dim, line.id === under ? pointerX : -1, pointerY)
    }
  }
  if (app.sidebarTop < most) {
    text(frame, width - 2, rect.y + rect.rows - 1 - button, "↓", look.dim)
  }
}

function drawSideRow(
  app: App,
  look: Look,
  line: SideLine,
  row: ThreadRow,
  x: number,
  y: number,
  width: number,
  now: number,
  plain: number,
  dim: number,
  /** The column of the mouse where it is on this thread, or -1, and its row. */
  overX: number,
  overY: number,
): void {
  const frame = look.frame
  const attention = row.attention()
  const right = x + width - 1
  const within = `side:${row.id}`
  if (line.kind === "detail") {
    const project = app.projectName(row.projectId)
    const branch = str(row.raw, "branch")
    const state =
      attention === "approval"
        ? "Needs approval"
        : attention === "input"
          ? row.needsPerson()
            ? "Needs you"
            : "Has a question"
          : attention === "waiting"
            ? row.waitsFor()
            : attention === "failed"
              ? "Failed"
              : ""
    const end = rightText(frame, right, y, ago(row.activity(), now), dim)
    const room = end - x - 4
    const both = clean(state !== "" ? `${project} · ${state}` : branch === "" ? project : `${project} · ${branch}`)
    // What a thread waits for matters more than where it is.
    text(frame, x + 3, y, cut(state !== "" && widthOf(both) > room ? state : both, room), dim)
    return
  }
  const { mark, style } = attentionMark(look, attention)
  // An inverse row keeps its own colors, or the mark would sit on a hole in it.
  text(frame, x + 1, y, mark, look.raised < 0 && plain === look.chosen ? plain : overlay(look, style, plain))
  const button = (at: number, label: string, tip: string, key: string, run: () => void) => {
    const columns = widthOf(label)
    const on = overY === y && overX >= at && overX < at + columns
    text(frame, at, y, label, on ? overlay(look, look.accent, plain) : dim)
    hit(app, at, y, columns, 1, run, `${label.trim()}:${row.id}`, { within, tip, keys: `${key} in the sidebar` })
  }
  let end = right
  if (line.kind === "single") {
    const snoozed = time(row.raw, "snoozedUntil")
    if (overX >= 0) {
      const label = snoozed > now ? " Wake " : row.section(now) === "settled" ? " Unsettle " : " Settle "
      end = right + 1 - label.length
      button(end, label, snoozed > now ? "Bring this thread back now" : row.section(now) === "settled" ? "Bring this thread back" : "Settle this thread", snoozed > now ? "z" : "s", () => (snoozed > now ? app.wake(row.id) : app.toggleSettled(row.id)))
    } else {
      end = rightText(frame, right, y, snoozed > now ? wakesIn(snoozed, now) : ago(row.activity(), now), dim)
    }
  } else if (overX >= 0) {
    end = right - 2
    button(end, " ✓ ", "Settle this thread", "s", () => app.toggleSettled(row.id))
    if (row.canSnooze()) {
      const at = right - 6
      end = at
      button(at, " zz ", "Snooze this thread until later", "z", () => app.menuSnooze(row.id, at, y))
    }
  }
  const renaming = app.renaming
  if (renaming !== null && renaming.id === row.id) {
    const field = { x: x + 3, y, columns: Math.max(1, end - x - 4), rows: 1 }
    renaming.x = field.x
    const cursor = drawLine(frame, renaming.editor, field, plain, look.selected)
    frame.cursor = { x: cursor, y }
    hit(app, field.x, y, field.columns, 1, () => {}, "rename", { within })
    return
  }
  const strong = attention !== "idle" && plain === look.plain ? look.bold : plain
  text(frame, x + 3, y, cut(clean(row.title), end - x - (end === right ? 3 : 4)), line.kind === "single" ? dim : strong)
}

// A thread

function drawThread(app: App, look: Look, rect: Rect): void {
  const session = app.session
  const pad = rect.columns >= 60 ? 2 : 1
  const x = rect.x + pad
  const width = Math.min(WIDEST, rect.columns - pad * 2)
  drawHeader(app, look, x, rect.y, rect.columns - pad * 2)

  const status = rect.y + rect.rows - 1
  drawStatus(app, look, x, status, rect.columns - pad * 2)
  const bottom =
    app.panel !== null
      ? drawPanel(app, look, { x, y: rect.y + 2, columns: width, rows: status - rect.y - 2 })
      : drawComposer(app, look, { x, y: rect.y + 2, columns: width, rows: status - rect.y - 2 })
  const view = { x, y: rect.y + 2, columns: width, rows: Math.max(0, bottom - rect.y - 3) }
  if (app.draft !== null) {
    drawDraft(app, look, view)
  } else if (session !== null && (!session.shell.ready || !app.thread?.loaded)) {
    drawWaiting(app, look, view)
  } else {
    drawTranscript(app, look, view)
  }
  drawCompletions(app, look, { x, y: rect.y + 1, columns: width, rows: bottom - rect.y - 2 })
}

function drawHeader(app: App, look: Look, x: number, y: number, width: number): void {
  const frame = look.frame
  const aside = app.aside
  const draft = app.draft !== null
  let right = x + width
  /** What is on the right gives way to the title before it gets too short to tell threads apart. */
  const least = x + Math.min(24, Math.floor(width / 3))
  const add = (parts: { text: string; style: number }[], tip: string, keys: string, run: () => void) => {
    const columns = parts.reduce((sum, part) => sum + widthOf(part.text) + 1, -1)
    const at = right - columns
    if (at - 3 < least) {
      return
    }
    let next = at
    for (const part of parts) {
      next = text(frame, next, y, part.text, part.style) + 1
    }
    hit(app, at, y, columns, 1, run, "", { tip, keys })
    right = at - 3
  }
  const parts: string[] = []
  const project = app.projectName(app.projectId())
  if (project !== "") {
    parts.push(project)
  }
  const branch = aside.branch()
  if (branch !== "") {
    parts.push(branch)
  }
  const where = cut(clean(parts.join(" · ")), Math.max(12, Math.floor(width / 3)))
  // Each side has its button beside its line, and it points where the side goes.
  text(frame, right - 1, y, aside.shown ? "»" : "«", look.dim)
  hit(app, right - 2, y, 3, 1, () => app.clickAside(), "", {
    tip: aside.shown ? "Hide the panel" : "Show the panel",
    // The first press of the key goes to a panel that is open, and does not hide it yet.
    keys: aside.shown && !aside.focus ? "ctrl+r ctrl+r" : "ctrl+r",
  })
  right -= 4
  if (where !== "") {
    add([{ text: where, style: look.dim }], draft ? "Change the project" : "Commit, push, or switch branch", "", () => (draft ? app.pickProject() : aside.pickGit()))
  }
  if (!aside.shown) {
    const changes = aside.changes()
    if (changes !== null) {
      add(
        [
          { text: `+${changes.added}`, style: look.good },
          { text: `-${changes.removed}`, style: look.bad },
        ],
        "See what is not committed yet",
        "",
        () => app.showDiff("files"),
      )
    }
    const agents = aside.runningAgents()
    if (agents > 0) {
      add([{ text: spinner(frame), style: look.accent }, { text: plural(agents, "agent"), style: look.plain }], "See the agents at work", "ctrl+r", () => app.toggleAside())
    }
    const background = draft ? [] : aside.background()
    if (background.length > 0) {
      const asks = background.some((task) => task.needsPerson)
      const waits = background.some((task) => task.awaited)
      add([{ text: asks ? "!" : waits ? spinner(frame) : "●", style: asks ? look.warn : waits ? look.accent : look.good }, { text: `${background.length} in background`, style: look.plain }], "See what runs in the background", "ctrl+r", () => app.toggleAside())
    }
    const terminals = draft ? 0 : aside.ownTerminals().length
    if (terminals > 0) {
      add([{ text: plural(terminals, "terminal"), style: look.dim }], "Go to the terminal", "ctrl+t", () => app.toggleTerminal())
    }
    if (app.folder() !== "") {
      add([{ text: editorName(aside.editor()), style: look.dim }, { text: "↗", style: look.dim }], "Open the folder in your editor", "alt+o", () => aside.openEditor())
    }
  }
  if (!app.sidebarShown && app.session !== null) {
    let waiting = 0
    for (const row of app.session.shell.threads.values()) {
      const attention = row.listed && row.id !== app.listedId() ? row.attention() : "idle"
      if (attention === "approval" || attention === "input" || attention === "done" || attention === "failed") {
        waiting++
      }
    }
    if (waiting > 0) {
      add([{ text: `● ${waiting}`, style: look.good }], "Threads that are done, or need you", "", () => app.focusSidebar(true))
    }
  }
  const title = draft ? "New thread" : app.thread === null ? "" : app.threadTitle()
  const parent = app.parent()
  let at = x
  if (!app.sidebarShown && app.session !== null) {
    at = text(frame, x, y, "»", look.dim) + 1
    hit(app, x, y, 2, 1, () => app.toggleSidebar(), "", { tip: "Show the sidebar", keys: "ctrl+b" })
  }
  if (parent !== "") {
    const above = cut(clean(app.titleOf(parent)) || "Main thread", Math.max(8, Math.floor((right - x) / 2)))
    const from = at
    at = text(frame, from, y, `‹ ${above}`, look.accent)
    hit(app, from, y, at - from, 1, () => app.openThread(parent), "", { tip: "Back to its thread", keys: "alt+u" })
    at = text(frame, at + 1, y, "/", look.faint) + 1
  }
  text(frame, at, y, cut(clean(title), right - at + 1), look.bold)
}

function drawWaiting(app: App, look: Look, rect: Rect): void {
  const session = app.session
  if (session === null) {
    return
  }
  const frame = look.frame
  const y = rect.y + Math.max(0, Math.floor(rect.rows / 2) - 1)
  const said =
    session.phase === "blocked" || session.phase === "offline"
      ? session.problem
      : app.thread !== null && app.thread.error !== ""
        ? app.thread.error
        : ""
  const lines = said === "" ? [`${spinner(frame)} ${session.phase === "online" ? "Loading" : `Connecting to ${session.server.name}`}`] : wrap(said, Math.min(70, rect.columns))
  lines.forEach((line, index) => {
    text(frame, rect.x + Math.max(0, Math.floor((rect.columns - widthOf(line)) / 2)), y + index, line, said === "" ? look.dim : look.bad, rect)
  })
  if (session.phase === "blocked") {
    const label = "[ Pair again ]"
    const at = rect.x + Math.max(0, Math.floor((rect.columns - label.length) / 2))
    text(frame, at, y + lines.length + 1, label, look.accent, rect)
    hit(app, at, y + lines.length + 1, label.length, 1, () => app.askServer(""))
  }
}

function drawDraft(app: App, look: Look, rect: Rect): void {
  const draft = app.draft
  const session = app.session
  if (draft === null || session === null || rect.rows < 3) {
    return
  }
  const frame = look.frame
  if (app.sending.length > 0) {
    text(frame, rect.x, rect.y + rect.rows - 1, `${spinner(frame)} Starting the thread`, look.dim)
    return
  }
  const project = session.shell.projects.get(draft.projectId)
  const root = project ? shortPath(project.root, "", app.remoteHome()) : ""
  const y = rect.y + Math.max(0, rect.rows - 4)
  const field = (at: number, label: string, value: string, detail: string, key: string, run: () => void) => {
    text(frame, rect.x, at, label, look.dim, rect)
    let next = text(frame, rect.x + 11, at, value, look.plain, rect)
    if (detail !== "") {
      next = text(frame, next + 2, at, detail, look.dim, rect)
    }
    text(frame, next + 3, at, key, look.faint, rect)
    hit(app, rect.x, at, rect.columns, 1, run)
  }
  field(y, "Project", project?.title ?? "Choose a project", root, "ctrl+n", () => app.pickProject())
  field(y + 1, "Workspace", draft.worktree ? "New worktree" : "Current checkout", "", "alt+w", () => {
    draft.worktree = !draft.worktree
  })
}

function drawTranscript(app: App, look: Look, rect: Rect): void {
  const thread = app.thread
  if (thread === null || rect.rows <= 0) {
    return
  }
  const frame = look.frame
  const blocks = app.transcript.blocks(thread, look, rect.columns - 1, app.folder(), app.remoteHome(), app.shown())
  drawTail(app, look, blocks, rect.columns - 1)

  const starts: number[] = []
  let total = thread.hasMore ? 2 : 0
  blocks.forEach((block, index) => {
    const before = blocks[index - 1]
    if (before && !(before.tight && block.tight)) {
      total++
    }
    starts.push(total)
    total += block.rows.length
  })
  const end = Math.max(0, total - rect.rows)
  let top = end
  const turned = app.turned === "" ? -1 : blockAt(blocks, app.turned)
  app.turned = ""
  if (turned >= 0 && app.anchor === null && (starts[turned] ?? 0) < end) {
    // What was opened is longer than the view: its first row stays in sight.
    app.anchor = { id: blocks[turned]?.id ?? "", row: 0 }
  }
  const anchor = app.anchor
  if (anchor !== null) {
    const at = blockAt(blocks, anchor.id)
    if (at < 0) {
      app.anchor = null
    } else {
      top = Math.min(end, (starts[at] ?? 0) + Math.min(anchor.row, blocks[at]?.rows.length ?? 0))
      if (turned >= 0 && top >= end && !app.choosing()) {
        app.anchor = null
      }
    }
  }
  // A short thread sits on the composer, where the next message will be written.
  const shift = Math.max(0, rect.rows - total)
  app.layout = { x: rect.x, y: rect.y, columns: rect.columns - 1, shift, blocks, starts, total, rows: rect.rows, top }
  app.transcriptShown = true
  const pick = app.pick()
  const range = pick === null ? null : ends(app.layout, pick)
  /** Where chosen text starts on screen. */
  let chosenAt: { x: number; y: number } | null = null

  if (thread.hasMore && top < 2) {
    const label = thread.loadingHistory ? `${spinner(frame)} Loading earlier messages` : "↑ Earlier messages"
    text(frame, rect.x, rect.y - top, label, look.dim, rect)
    hit(app, rect.x, rect.y - top, rect.columns, 1, () => app.scrollTo(0))
  }
  for (let index = 0; index < blocks.length; index++) {
    const block = blocks[index]
    const start = (starts[index] ?? 0) - top + shift
    if (!block || start + block.rows.length <= 0) {
      continue
    }
    if (start >= rect.rows) {
      break
    }
    for (let at = Math.max(0, -start); at < block.rows.length && start + at < rect.rows; at++) {
      const row = block.rows[at]
      if (!row) {
        continue
      }
      const y = rect.y + start + at
      if (row.raised && look.raised >= 0) {
        fill(frame.cells, { x: rect.x, y, columns: rect.columns - 1, rows: 1 }, look.raised)
      }
      const links: [number, number, string][] = []
      let x = rect.x
      for (const span of row.line) {
        const next = text(frame, x, y, span.text, span.style, rect)
        const url = frame.styles.links[span.style] ?? ""
        if (url !== "" && next > x) {
          links.push([x, next, url])
        }
        x = next
      }
      if (row.spins) {
        text(frame, rect.x + Math.max(0, row.lead - 2), y, spinner(frame), look.accent)
      }
      if (row.item !== "") {
        const item = row.item
        hit(app, rect.x, y, rect.columns, 1, () => app.toggleItem(item), `item:${item}`, { text: true })
      }
      if (row.image !== undefined) {
        const { id, name, from, columns, unread } = row.image
        if (unread) {
          app.wantSwatches(id)
        }
        hit(app, rect.x + from, y, columns, 1, () => app.openSent(id, name), `image:${id}`, { text: true, tip: "Open the image" })
      }
      if (row.thread !== "") {
        const child = row.thread
        hit(app, rect.x, y, rect.columns, 1, () => app.openThread(child), `child:${child}`, { text: true })
      }
      for (const [from, to, url] of links) {
        hit(app, from, y, Math.min(to, rect.x + rect.columns) - from, 1, () => app.aside.visit(url), `link:${block.id}:${url}`, { text: true, link: url, tip: url })
      }
      const part = pick === null || range === null || passes(pick, block) ? null : partOf(row, index, at, range.first, range.last)
      if (part !== null) {
        const said = plainOf(row)
        // A chosen empty line shows as a space.
        const from = rect.x + widthOf(said.slice(0, part.from))
        const to = said.trimEnd().length <= row.lead ? from + 1 : rect.x + widthOf(said.slice(0, part.to))
        chosenAt ??= { x: from, y }
        for (let column = from; column < Math.min(to, rect.x + rect.columns - 1); column++) {
          frame.cells.styles[y * frame.cells.columns + column] = look.selected
        }
      }
      if (block.bar && at === block.rows.length - 1) {
        drawActions(app, look, block.id, rect.x + 2, y)
      }
    }
  }
  for (const item of thread.items) {
    if (item.raw["outputOmitted"] === true && app.details !== app.toggled.has(item.id)) {
      app.wantOutput(item)
    }
  }
  if (total > rect.rows) {
    drawScrollbar(look, rect, top, total)
  }
  if (chosenAt !== null) {
    drawPopup(app, look, chosenAt, rect)
  }
  if (app.anchor !== null) {
    const label = " ↓ Latest "
    const at = rect.x + rect.columns - label.length - 2
    text(frame, at, rect.y + rect.rows - 1, label, look.chosen)
    hit(
      app,
      at,
      rect.y + rect.rows - 1,
      label.length,
      1,
      () => {
        app.anchor = null
      },
      "",
      { tip: "Go to the newest message", keys: "ctrl+end" },
    )
  }
}

/** Buttons on the row above chosen text. The transcript has an empty row above it, so there is always one. */
function drawPopup(app: App, look: Look, from: { x: number; y: number }, rect: Rect): void {
  const actions = app.popup()
  const width = actions.reduce((sum, action) => sum + action.short.length + 2, 0)
  let at = Math.max(rect.x, Math.min(from.x, rect.x + rect.columns - 1 - width))
  for (const action of actions) {
    const next = text(look.frame, at, from.y - 1, ` ${action.short} `, look.raised < 0 ? look.chosen : look.raisedAccent)
    hit(app, at, from.y - 1, next - at, 1, action.run, `popup:${action.short}`, { tip: action.label, keys: action.key })
    at = next
  }
}

/** What can be done with a message, below it. */
function drawActions(app: App, look: Look, id: string, x: number, y: number): void {
  const item = app.thread?.items.find((entry) => entry.id === id)
  let at = x
  for (const action of item ? app.actions(item) : []) {
    const next = text(look.frame, at, y, action.short, look.faint)
    hit(app, at, y, next - at, 1, action.run, `action:${id}:${action.short}`, { tip: action.label, keys: action.key })
    at = next + 2
  }
}

/** The menu of the right button, by the mouse and inside the window. */
function drawMenu(app: App, look: Look, rect: Rect): void {
  const menu = app.menu
  if (menu === null) {
    return
  }
  const frame = look.frame
  let widest = 0
  for (const action of menu.actions) {
    widest = Math.max(widest, widthOf(action.label) + (action.key === "" ? 0 : widthOf(action.key) + 3))
  }
  const width = Math.min(rect.columns, widest + 6)
  const height = menu.actions.length + 2
  const x = Math.max(0, Math.min(rect.columns - width, menu.x + 1))
  const y = menu.y + 1 + height <= rect.rows ? menu.y + 1 : Math.max(0, menu.y - height)
  const area = { x, y, columns: width, rows: height }
  cover(app, 0, 0, rect.columns, rect.rows, () => {
    app.menu = null
  })
  cover(app, x, y, width, height, () => {})
  fill(frame.cells, area, look.plain)
  drawBox(frame.cells, area, { border: "rounded", style: look.accent })
  menu.actions.forEach((action, index) => {
    const row = y + 1 + index
    const on = index === menu.at
    if (on) {
      fill(frame.cells, { x: x + 1, y: row, columns: width - 2, rows: 1 }, look.chosen)
    }
    text(frame, x + 3, row, action.label, on ? look.chosen : look.plain)
    rightText(frame, x + width - 3, row, action.key, on ? look.chosenDim : look.dim)
    hit(app, x + 1, row, width - 2, 1, () => app.chooseAction(index))
  })
}

function drawScrollbar(look: Look, rect: Rect, top: number, total: number): void {
  const size = Math.max(1, Math.round((rect.rows * rect.rows) / total))
  const at = Math.round((top / Math.max(1, total - rect.rows)) * (rect.rows - size))
  for (let row = 0; row < size; row++) {
    text(look.frame, rect.x + rect.columns - 1, rect.y + at + row, "▕", look.faint)
  }
}

/** What follows the timeline: what the agent is doing now, and messages still on their way. */
function drawTail(app: App, look: Look, blocks: Block[], width: number): void {
  const thread = app.thread
  if (thread === null) {
    return
  }
  const add = (id: string, value: string, style: number, spins: boolean) => {
    blocks.push({
      id,
      tight: false,
      rows: [{ line: [{ text: spins ? `  ${value}` : value, style }], raised: false, spins, item: "", thread: "", lead: -1 }],
    })
  }
  const run = thread.activeRun()
  if (run !== null && app.panel === null) {
    const since = time(run, "startedAt") || time(run, "requestedAt")
    const status = str(run, "status")
    const doing = status === "preparing" ? "Preparing" : status === "starting" ? "Starting" : status === "waiting" ? "Waiting" : "Working"
    add("~run", since > 0 ? `${doing} ${took(Date.now() - since)}` : doing, look.dim, true)
  }
  const row = app.row()
  if (run === null && row !== null && row.attention() === "waiting") {
    add("~waits", row.waitsFor(), look.dim, true)
  }
  if (run === null && app.planReady() !== null) {
    add("~plan", "enter builds this plan · write below to change it", look.accent, false)
  }
  const queued = thread.queued()
  // Stopping the agent holds its queue, so say how to let it go on.
  const held = run === null && queued.length > 0 ? "Held" : "Queued"
  for (const item of queued) {
    add(`~queued${item.runId}`, cut(`${held}  ${oneLine(item.text)}  alt+q`, width), look.dim, false)
  }
  for (const entry of app.sending) {
    if (entry.threadId === thread.id) {
      add(`~sending${entry.text}`, cut(`Sending  ${oneLine(entry.text)}`, width - 2), look.dim, true)
    }
  }
  if (thread.error !== "") {
    add("~error", cut(thread.error, width), look.bad, false)
  }
}

// The composer, and what takes its place

/** Draws the composer at the bottom of `rect`, and returns the row it starts on. */
function drawComposer(app: App, look: Look, rect: Rect): number {
  const frame = look.frame
  const thread = app.thread
  const running = (thread?.activeRun() ?? null) !== null
  const planning = app.planning()
  const files = app.files()
  const head = files.length > 0 || app.reading > 0 ? 1 : 0
  const columns = rect.columns - 6
  const most = Math.max(1, Math.min(10, Math.floor(rect.rows / 2) - 2 - head))
  const rows = Math.max(1, Math.min(most, app.editor.rows(columns).length))
  const top = rect.y + rect.rows - rows - head - 2
  const shell = app.shelling()
  const style = app.sidebarFocus || app.aside.focus || app.readOnly() ? look.faint : shell ? look.good : planning ? look.warn : look.accent
  drawBox(frame.cells, { x: rect.x, y: top, columns: rect.columns, rows: rows + head + 2 }, { border: "rounded", style, ...(shell ? { title: "Shell command", titleStyle: style } : {}) })
  if (head > 0) {
    drawAttached(app, look, { x: rect.x + 4, y: top + 1, columns, rows: 1 })
  }
  text(frame, rect.x + 2, top + head + 1, "›", style)
  EditorField.Root(
    frame,
    {
      id: "composer",
      label: "Message",
      editor: app.editor,
      plain: look.plain,
      dim: look.dim,
      chosen: look.selected,
      placeholder: app.readOnly()
        ? "This agent takes no messages"
        : running
        ? "Steer the agent, or press tab to queue"
        : app.draft !== null || thread === null
          ? "What should the agent do?"
          : planning
            ? "Plan something"
            : "Reply, @ for files, / for commands",
      onSubmit: () => app.submit(false),
    },
    (root) => {
      EditorField.Field(root, { x: rect.x + 4, y: top + head + 1, columns, rows })
    },
  )
  if (app.sidebarFocus) {
    frame.cursor = null
  }
  return top
}

/** The files that go with the message: a click on an image opens it, and one on its × takes it out. */
function drawAttached(app: App, look: Look, rect: Rect): void {
  const frame = look.frame
  const files = app.files()
  let x = rect.x
  const raised = look.raised < 0 ? look.accent : look.raised
  for (let at = 0; at < files.length; at++) {
    const file = files[at]
    if (!file) {
      break
    }
    const left = files.length - at
    const name = cut(clean(file.name), 28)
    // Dim until the colors are read, so that nothing moves when they are.
    const swatches = file.swatches ?? (file.image ? [0, 0, 0, 0, 0] : [])
    const row: Line = [{ text: " ", style: raised }]
    if (file.swatches) {
      row.push(...boxes(look, swatches, look.raised >= 0))
    } else {
      row.push({ text: "■".repeat(swatches.length), style: look.raisedDim })
    }
    row.push({ text: `${swatches.length > 0 ? " " : ""}${name} `, style: raised }, { text: `${sizeOf(file.bytes.length)} `, style: look.raisedDim })
    const columns = row.reduce((total, span) => total + widthOf(span.text), 0)
    // Its button and the space around that, and one cell before the next.
    const wide = columns + 4
    if (x + wide + (left > 1 ? 8 : 0) > rect.x + rect.columns && at > 0) {
      text(frame, x, rect.y, `${left} more`, look.dim, rect)
      return
    }
    let next = x
    for (const span of row) {
      next = text(frame, next, rect.y, span.text, span.style, rect)
    }
    text(frame, next, rect.y, " × ", look.raisedDim, rect)
    if (file.image) {
      hit(app, x, rect.y, columns, 1, () => app.openImage(file.name, file.bytes), "", { tip: "Open the image" })
    }
    const index = at
    hit(app, next, rect.y, 3, 1, () => app.detach(index), "", { tip: "Take it off the message" })
    x += wide
  }
  if (app.reading > 0) {
    text(frame, x, rect.y, `${spinner(frame)} Reading the clipboard`, look.dim, rect)
  }
}

function drawCompletions(app: App, look: Look, rect: Rect): void {
  const count = app.completions.length
  if (count === 0 || rect.rows < 3) {
    return
  }
  const frame = look.frame
  const rows = Math.min(8, count, rect.rows - 2)
  const top = Math.max(0, Math.min(count - rows, app.completionAt - rows + 1))
  const y = rect.y + rect.rows - rows
  const width = Math.min(rect.columns, 84)
  let labels = 12
  for (let row = 0; row < rows; row++) {
    labels = Math.max(labels, widthOf(app.completions[top + row]?.label ?? ""))
  }
  labels = Math.min(labels, Math.floor(width * 0.6))
  const area = { x: rect.x, y: y - 1, columns: width, rows: rows + 2 }
  fill(frame.cells, area, look.plain)
  drawBox(frame.cells, area, { border: "rounded", style: look.faint })
  for (let row = 0; row < rows; row++) {
    const at = top + row
    const item = app.completions[at]
    if (!item) {
      continue
    }
    const on = at === app.completionAt
    if (on) {
      fill(frame.cells, { x: rect.x + 1, y: y + row, columns: width - 2, rows: 1 }, look.chosen)
    }
    const detail = oneLine(item.detail)
    const room = detail === "" ? width - 4 : labels
    text(frame, rect.x + 2, y + row, cut(clean(item.label), room), on ? look.chosen : look.plain)
    if (detail !== "") {
      text(frame, rect.x + 4 + labels, y + row, cut(detail, width - labels - 6), on ? look.chosenDim : look.dim)
    }
    hit(app, rect.x, y + row, width, 1, () => app.acceptCompletion(at))
  }
}

/** Draws what the agent asks for at the bottom of `rect`, and returns the row it starts on. */
function drawPanel(app: App, look: Look, rect: Rect): number {
  const panel = app.panel
  const pending = app.thread?.pendingRequest() ?? null
  if (panel === null || pending === null) {
    return rect.y + rect.rows
  }
  const frame = look.frame
  const width = rect.columns - 4
  const lines: { text: string; style: number; mark: string; run: (() => void) | null; on: boolean }[] = []
  const add = (value: string, style: number, most: number) => {
    const wrapped: string[] = []
    for (const line of clean(value).split("\n")) {
      for (const part of line === "" ? [""] : wrap(line, width)) {
        wrapped.push(part)
      }
    }
    for (const line of wrapped.slice(0, most)) {
      lines.push({ text: line, style, mark: "", run: null, on: false })
    }
    if (wrapped.length > most) {
      lines.push({ text: `… ${plural(wrapped.length - most, "more line")}`, style: look.dim, mark: "", run: null, on: false })
    }
  }
  const gap = () => lines.push({ text: "", style: look.plain, mark: "", run: null, on: false })
  let title = ""
  let field = false
  if (panel.kind === "approval") {
    const raw = pending.item.raw
    const kind = str(raw, "requestKind")
    title =
      kind === "command" ? "Run this command?" : kind === "file-change" ? "Make this change?" : kind === "file-read" ? "Read this?" : "Allow this?"
    // All of a request is worth its room: the part cut off could be the part that matters.
    const room = Math.max(3, rect.rows - 10)
    add(str(raw, "prompt") || str(raw, "title") || "The agent asks for permission.", look.plain, room)
    if (str(raw, "reason") !== "") {
      add(str(raw, "reason"), look.dim, 3)
    }
    gap()
    app.decisions().forEach((decision, index) => {
      const warning = decision.warning === "" ? "" : `  ${decision.warning}`
      lines.push({
        text: cut(`${decision.label}${warning}`, width - 5),
        style: look.plain,
        mark: String(index + 1),
        run: () => app.decide(index),
        on: panel.at === index,
      })
    })
  } else {
    const questions = app.questions()
    const question = questions[panel.step]
    if (question) {
      title = questions.length > 1 ? `${question.header} (${panel.step + 1} of ${questions.length})` : question.header
      add(question.text, look.plain, Math.max(2, Math.floor(rect.rows / 3)))
      gap()
      question.options.forEach((option, index) => {
        const box = question.multi ? (panel.picked.has(option.value) ? "[x] " : "[ ] ") : ""
        const detail = oneLine(option.detail)
        lines.push({
          text: cut(`${box}${oneLine(option.label)}${detail === "" || detail === option.label ? "" : `  ${detail}`}`, width - 5),
          style: look.plain,
          mark: String(index + 1),
          run: () => app.pickOption(index),
          on: panel.at === index && panel.custom === "",
        })
      })
      field = question.custom
    }
  }
  const height = Math.min(rect.rows, lines.length + (field ? 1 : 0) + 2)
  const y = rect.y + rect.rows - height
  // On a short screen the choices stay, and the top of the request goes.
  const skipped = Math.max(0, lines.length + (field ? 1 : 0) + 2 - height)
  const style = app.sidebarFocus || app.aside.focus ? look.faint : look.warn
  drawBox(frame.cells, { x: rect.x, y, columns: rect.columns, rows: height }, { border: "rounded", title: clean(title), style, titleStyle: look.bold })
  lines.slice(skipped).forEach((line, index) => {
    const at = y + 1 + index
    const x = rect.x + 2
    if (line.run === null) {
      text(frame, x, at, line.text, line.style)
      return
    }
    if (line.on) {
      fill(frame.cells, { x: rect.x + 1, y: at, columns: rect.columns - 2, rows: 1 }, look.chosen)
    }
    text(frame, x, at, line.mark, line.on ? look.chosenDim : look.dim)
    text(frame, x + 3, at, line.text, line.on ? look.chosen : line.style)
    hit(app, rect.x, at, rect.columns, 1, line.run)
  })
  if (field) {
    const at = y + height - 2
    text(frame, rect.x + 2, at, "›", look.warn)
    Input.Root(
      frame,
      {
        id: `answer-${panel.requestId}-${panel.step}`,
        label: "Answer",
        value: panel.custom,
        placeholder: "Or type an answer",
        onValueChange: (value) => {
          panel.custom = value
        },
      },
      (root) => Input.Field(root, { x: rect.x + 5, y: at, columns: rect.columns - 8, rows: 1 }),
    )
  } else {
    frame.cursor = null
  }
  if (app.sidebarFocus) {
    frame.cursor = null
  }
  return y
}

// The status line

function drawStatus(app: App, look: Look, x: number, y: number, width: number): void {
  const frame = look.frame
  const session = app.session
  if (app.toast !== null) {
    text(frame, x, y, cut(oneLine(app.toast.text), width), app.toast.bad ? look.bad : look.plain)
    return
  }
  let right = x + width
  // At the end of the panel where that is there: always the corner of the window.
  if (!app.aside.shown) {
    const from = drawUpdate(app, look, right, y)
    right = from < right ? from - 3 : right
  }
  if (session !== null && session.phase !== "online" && session.shell.ready) {
    const wait = Math.max(0, Math.ceil((session.retryAt - Date.now()) / 1000))
    const label =
      session.phase === "blocked" ? "Disconnected · pair again" : session.phase === "offline" ? `Offline · retrying in ${wait}s` : "Reconnecting"
    right = rightText(frame, right, y, label, session.phase === "blocked" ? look.bad : look.warn)
    const at = right
    hit(app, at, y, widthOf(label), 1, () => (session.phase === "blocked" ? app.askServer("") : session.reconnect()))
  } else if (session !== null && app.thread !== null) {
    const used = session.contextUsed(app.thread)
    if (used >= 0) {
      const label =
        width >= 70 ? `${tokens(num(app.thread.context, "usedTokens"))} · ${Math.round(used * 100)}% context` : `${Math.round(used * 100)}%`
      right = rightText(frame, right, y, label, used > 0.85 ? look.warn : look.dim)
    }
  }
  if (session === null || !session.shell.ready) {
    return
  }
  let at = x
  const add = (label: string, style: number, tip: string, keys: string, run: () => void) => {
    if (label === "") {
      return
    }
    const shown = clean(label)
    const gap = at === x ? 0 : 3
    if (at + gap + widthOf(shown) > right - 1) {
      return
    }
    if (gap > 0) {
      text(frame, at + 1, y, "·", look.faint)
      at += gap
    }
    const start = at
    at = text(frame, at, y, shown, style)
    hit(app, start, y, at - start, 1, run, "", { tip, keys })
  }
  add(app.modelLabel(), look.dim, "Change the model", "ctrl+l", () => app.pickModel())
  const effort = app.effort()
  if (effort !== null) {
    add(app.optionLabel(effort), look.dim, "Change how hard the model thinks", "alt+e", () => app.pickEffort())
  }
  add(modeLabel(app.runtimeMode()), look.dim, "Change what the agent may do without asking", "alt+p", () => app.pickMode())
  if (app.planning()) {
    add("Plan mode", look.warn, "Leave plan mode", "shift+tab", () => app.setPlanning(false))
  }
  if (at + 12 < right) {
    add("? help", look.faint, "Every keyboard shortcut", "f1", () => {
      app.help = true
    })
  }
}

// What opens over a thread

function drawPicker(app: App, look: Look, rect: Rect): void {
  const picker = app.picker
  if (picker === null) {
    return
  }
  const frame = look.frame
  const choices = app.picked()
  if (picker.at >= choices.length) {
    picker.at = Math.max(0, choices.length - 1)
  }
  const width = Math.min(76, rect.columns - 4)
  const free = picker.submit !== null && choices.length === 0
  const rows = free ? 0 : Math.max(1, Math.min(14, rect.rows - 8, choices.length))
  const height = rows + (free ? 3 : 4)
  const x = Math.floor((rect.columns - width) / 2)
  const y = Math.max(1, Math.floor((rect.rows - 18) / 3))
  const area = { x, y, columns: width, rows: height }
  cover(app, 0, 0, rect.columns, rect.rows, () => {
    app.picker = null
  })
  cover(app, x, y, width, height, () => {})
  fill(frame.cells, area, look.plain)
  drawBox(frame.cells, area, { border: "rounded", title: picker.title, style: look.accent, titleStyle: look.bold })
  const field = { x: x + 3, y: y + 1, columns: width - 6, rows: 1 }
  const label = picker.title || "Search"
  if (picker.editor !== null) {
    EditorField.Root(
      frame,
      { id: "picker-text", autoFocus: true, label, editor: picker.editor, placeholder: picker.placeholder, plain: look.plain, dim: look.dim, chosen: look.selected, onSubmit: () => app.choose(0) },
      (root) => EditorField.Field(root, field),
    )
  } else {
    Input.Root(
      frame,
      {
        id: "picker",
        autoFocus: true,
        label,
        value: picker.query,
        placeholder: picker.placeholder,
        onValueChange: (value) => {
          picker.query = value
          picker.at = 0
        },
      },
      (root) => Input.Field(root, field),
    )
  }
  if (free) {
    return
  }
  const list = y + 3
  if (choices.length === 0) {
    text(frame, x + 3, list, "Nothing matches.", look.dim)
    return
  }
  const top = Math.max(0, Math.min(choices.length - rows, picker.at - rows + 1))
  for (let row = 0; row < rows; row++) {
    const at = top + row
    const choice = choices[at]
    if (choice) {
      drawChoice(look, choice, { x: x + 1, y: list + row, columns: width - 2, rows: 1 }, at === picker.at)
      hit(app, x, list + row, width, 1, () => app.choose(at))
    }
  }
}

const FOLDER_ROWS = 12

/** The end of a path, when all of it does not fit. */
function cutStart(value: string, columns: number): string {
  if (widthOf(value) <= columns) {
    return value
  }
  let from = value.length - Math.max(0, columns - 1)
  while (from < value.length && widthOf(value.slice(from)) > columns - 1) {
    from++
  }
  return columns < 1 ? "" : `…${value.slice(from)}`
}

/** The server's folders, to make a project of one. It keeps its height, so nothing jumps. */
function drawBrowser(app: App, look: Look, rect: Rect): void {
  const browser = app.browser
  if (browser === null || app.picker !== null) {
    return
  }
  const frame = look.frame
  const rows = Math.max(1, Math.min(FOLDER_ROWS, rect.rows - 8))
  const width = Math.min(76, rect.columns - 4)
  const x = Math.floor((rect.columns - width) / 2)
  const y = Math.max(0, Math.floor((rect.rows - rows - 6) / 3))
  const area = { x, y, columns: width, rows: rows + 6 }
  cover(app, 0, 0, rect.columns, rect.rows, () => {
    app.browser = null
  })
  cover(app, x, y, width, area.rows, () => {})
  fill(frame.cells, area, look.plain)
  drawBox(frame.cells, area, { border: "rounded", title: cut(`${browser.naming ? "New folder" : "Add a project"} on ${app.session?.server.name ?? ""}`, width - 6), style: look.accent, titleStyle: look.bold })
  EditorField.Root(
    frame,
    {
      id: "browse",
      label: "Folder",
      // It can follow a picker in the same layer, and then nothing else gives it the focus.
      autoFocus: true,
      editor: browser.editor,
      plain: look.plain,
      dim: look.dim,
      chosen: look.selected,
      placeholder: "Pick a place to start, or type a path",
      onSubmit: () => {},
    },
    (root) => EditorField.Field(root, { x: x + 3, y: y + 1, columns: width - 6, rows: 1 }),
  )
  const list = y + 3
  const inner = { x: x + 1, columns: width - 2 }
  const note = browser.note()
  const top = Math.max(0, Math.min(browser.rows.length - rows, browser.at - rows + 1))
  if (browser.loading) {
    // Drawing one that does not show yet keeps the frames coming.
    const mark = spinner(frame)
    text(frame, x + 3, list, browser.slow ? mark : "", look.dim)
  }
  for (let row = 0; row < rows; row++) {
    const at = top + row
    const item = browser.rows[at]
    if (item) {
      drawFolder(app, browser, look, item, { ...inner, y: list + row, rows: 1 }, at === browser.at)
      hit(app, x, list + row, width, 1, () => browser.choose(at))
    }
  }
  if (note !== "" && browser.rows.length < rows) {
    text(frame, x + 3, list + browser.rows.length, cut(note, width - 6), browser.failed ? look.bad : look.dim)
  }
  const foot = y + area.rows - 2
  if (browser.busy) {
    text(frame, x + 3, foot, `${spinner(frame)} Adding`, look.dim)
  } else if (browser.error !== "") {
    text(frame, x + 3, foot, cut(oneLine(browser.error), width - 6), look.bad)
  } else {
    drawBrowserKeys(app, browser, look, { ...inner, y: foot, rows: 1 })
  }
}

function drawFolder(app: App, browser: Browser, look: Look, item: Row, rect: Rect, on: boolean): void {
  const frame = look.frame
  if (on) {
    fill(frame.cells, rect, look.chosen)
  }
  const plain = on ? look.chosen : look.plain
  const dim = on ? look.chosenDim : look.dim
  const right = rect.x + rect.columns - 2
  const known = item.kind === "add" || item.kind === "folder" ? app.projectAt(item.path) : ""
  const name = clean(baseName(item.path))
  if (item.kind === "folder" || item.kind === "place") {
    const mark = known !== "" ? "project" : browser.repositories.has(item.path) ? "git" : item.detail
    const end = mark === "" ? right : rightText(frame, right, rect.y, mark, dim) - 2
    text(frame, rect.x + 2, rect.y, cut(item.kind === "folder" ? `${clean(item.label)}/` : clean(item.label), end - rect.x - 2), plain)
    return
  }
  if (item.kind === "new") {
    text(frame, text(frame, rect.x, rect.y, "+ ", on ? look.chosen : look.accent), rect.y, cut(item.label, right - rect.x - 2), plain)
    return
  }
  const label = known !== "" ? `New thread in ${clean(app.projectName(known))}` : item.kind === "create" ? `Create ${name}` : `Add ${name}`
  text(frame, rect.x, rect.y, "+", on ? look.chosen : look.accent)
  const next = text(frame, rect.x + 2, rect.y, cut(label, right - rect.x - 2), on ? look.chosen : look.bold)
  const detail = known !== "" ? "already a project" : clean(item.path)
  if (next + 6 < right) {
    text(frame, next + 2, rect.y, cutStart(detail, right - next - 2), dim)
  }
}

function drawBrowserKeys(app: App, browser: Browser, look: Look, rect: Rect): void {
  const frame = look.frame
  const row = browser.rows[browser.at]
  const right = rect.x + rect.columns - 2
  let at = rect.x + 2
  const add = (key: string, label: string, run: () => void) => {
    const columns = widthOf(key) + 1 + widthOf(label)
    if (at + columns > right) {
      return
    }
    hit(app, at, rect.y, columns, 1, run)
    text(frame, text(frame, at, rect.y, key, look.plain) + 1, rect.y, label, look.dim)
    at += columns + 3
  }
  if (row) {
    const known = row.kind === "add" && app.projectAt(row.path) !== ""
    const does = row.kind === "new" ? "name it" : row.kind === "folder" || row.kind === "place" ? "open" : known ? "start a thread" : row.kind === "create" ? "create and add" : "add"
    add("enter", does, () => browser.choose(browser.at))
  } else if (browser.failed) {
    add("enter", "try again", () => browser.choose(browser.at))
  }
  if (browser.canRise) {
    add("←", "up", () => browser.rise())
  }
  if (browser.canCreate) {
    add("alt+n", "new folder", () => browser.name())
  }
  if (browser.naming) {
    add("esc", "back", () => browser.unname())
  } else {
    add("esc", "close", () => {
      app.browser = null
    })
  }
  const folders = browser.rows.filter((item) => item.kind === "folder").length
  const count = folders > 0 ? plural(folders, "folder") : ""
  if (count !== "" && at + count.length <= right) {
    rightText(frame, right, rect.y, count, look.faint)
  }
}

function drawChoice(look: Look, choice: Choice, rect: Rect, on: boolean): void {
  const frame = look.frame
  if (on) {
    fill(frame.cells, rect, look.chosen)
  }
  const dim = on ? look.chosenDim : look.dim
  if (choice.current) {
    text(frame, rect.x + 0, rect.y, "•", on ? look.chosen : look.accent)
  }
  let right = rect.x + rect.columns - 2
  if (choice.end !== "") {
    right = rightText(frame, right, rect.y, choice.end, dim) - 2
  }
  const next = text(frame, rect.x + 2, rect.y, cut(choice.label, right - rect.x - 2), on ? look.chosen : look.plain)
  if (choice.detail !== "" && next + 6 < right) {
    text(frame, next + 2, rect.y, cut(clean(choice.detail), right - next - 2), dim)
  }
}

function drawViewer(app: App, look: Look, rect: Rect): void {
  const viewer = app.viewer
  if (viewer === null) {
    return
  }
  const frame = look.frame
  frame.cursor = null
  const x = rect.x + 2
  const width = rect.columns - 4
  const view = { x, y: rect.y + 2, columns: width, rows: rect.rows - 4 }
  app.layout = { ...app.layout, rows: view.rows }
  text(frame, x, rect.y, viewer.title, look.bold)
  const diff = viewer.diff
  const footer = rect.y + rect.rows - 1
  text(frame, x, footer, cut(`esc close   n/p file   t ${viewer.what === "thread" ? "last turn" : viewer.what === "turn" ? "uncommitted" : "whole thread"}   space page`, width), look.dim)
  if (diff === null || diff.lines.length === 0) {
    const label = viewer.error !== "" ? viewer.error : diff === null ? `${spinner(frame)} Loading` : "No changes."
    text(frame, x, view.y, cut(label, width), viewer.error !== "" ? look.bad : look.dim)
    return
  }
  let added = 0
  let removed = 0
  for (const file of diff.files) {
    added += file.added
    removed += file.removed
  }
  let at = rightText(frame, x + width, rect.y, `-${removed}`, look.bad)
  at = rightText(frame, at - 1, rect.y, `+${added}`, look.good)
  rightText(frame, at - 2, rect.y, plural(diff.files.length, "file"), look.dim)

  viewer.top = Math.min(viewer.top, Math.max(0, diff.lines.length - view.rows))
  for (let row = 0; row < view.rows; row++) {
    const index = viewer.top + row
    const line = diff.lines[index]
    if (!line) {
      break
    }
    const y = view.y + row
    if (line.kind === "file") {
      const file = diff.files.find((item) => item.row === index)
      if (look.raised >= 0) {
        fill(frame.cells, { x, y, columns: width, rows: 1 }, look.raised)
      }
      const counts = `+${file?.added ?? 0} -${file?.removed ?? 0}`
      text(frame, x + 1, y, cut(line.text, width - counts.length - 4), look.raisedBold)
      rightText(frame, x + width - 1, y, counts, look.raisedDim)
    } else if (line.kind === "hunk") {
      text(frame, x + 6, y, cut(line.text === "" ? "⋯" : `⋯ ${line.text}`, width - 6), look.dim)
    } else {
      const number = line.number > 0 ? String(line.number) : ""
      text(frame, x + 5 - Math.min(5, number.length), y, number, look.faint)
      text(frame, x + 6, y, cut(`${diffMark(line.kind)} ${line.text}`, width - 6), diffStyle(look, line.kind))
    }
  }
}

const KEYS: [string, string][] = [
  ["", "Threads"],
  ["ctrl+k", "Search threads and commands"],
  ["ctrl+n", "New thread; again to choose or add its project"],
  ["alt+↑ alt+↓", "Previous and next thread"],
  ["tab", "Move to the sidebar"],
  ["ctrl+b", "Show or hide the sidebar"],
  ["ctrl+s", "Settle the thread"],
  ["alt+s", "Usage: cost, tokens and limits; again to close it"],
  ["", "Around the thread"],
  ["ctrl+r", "The panel: branch, agents, side chats, terminals; again to hide it"],
  ["enter  x", "In the panel: open; stop, close, or choose"],
  ["alt+o", "Open the folder in your editor"],
  ["ctrl+t", "Terminal, and back to the thread"],
  ["alt+n", "In a terminal: another one; ctrl+pgup and ctrl+pgdn switch"],
  ["shift+pgup", "In a terminal: look back; drag to copy"],
  ["alt+u", "From a side chat or an agent, back to its thread"],
  ["", "Writing"],
  ["enter", "Send; steers the agent while it works"],
  ["tab", "Queue the message until the agent is done"],
  ["shift+enter", "New line; alt+enter and ctrl+j too"],
  ["@  /  $", "Mention a file, run a command, use a skill"],
  ["!", "First in a message: run the rest as a shell command, in a terminal"],
  ["ctrl+v", "Paste an image or a file; alt+v where the terminal keeps ctrl+v"],
  ["drop files", "Attach them; ctrl+z right after writes their paths instead"],
  ["shift+arrows", "Select; a drag or a double click does too"],
  ["ctrl+c ctrl+x", "Copy or cut what is selected; alt+a selects all"],
  ["↑", "Earlier messages, from an empty composer"],
  ["esc esc", "Stop the agent"],
  ["", "Agent"],
  ["ctrl+l", "Model"],
  ["alt+e", "Reasoning effort"],
  ["alt+p", "Permissions"],
  ["shift+tab", "Plan mode"],
  ["alt+q", "Queued messages"],
  ["alt+w", "New worktree or current checkout, for a new thread"],
  ["", "Reading"],
  ["drag", "Select in a message; two clicks take a word, three a line"],
  ["ctrl+c", "Copy what is selected"],
  ["right click", "Copy, quote, and what else a message or a link offers"],
  ["pgup pgdn", "Scroll; shift+↑ and shift+↓ by a row, from an empty composer"],
  ["ctrl+end", "Back to the latest"],
  ["ctrl+o", "Show or hide the details of work"],
  ["ctrl+g", "Changes in the thread; t for the last turn, or what is not committed"],
  ["", "Adding a project"],
  ["type", "Narrow the folders; / goes in, // and ~ start over"],
  ["enter  →", "Open a folder; on the first row, enter adds this one"],
  ["←", "Up a folder; backspace too"],
  ["alt+n", "Create a folder in the open one, and add it"],
  ["", "In the sidebar"],
  ["enter", "Open"],
  ["n  s  z  p  m", "New thread, settle, snooze, pin, move to a project"],
  ["r", "Rename; two clicks do too"],
  ["shift+↑ shift+↓", "Move the thread up or down; a drag does too"],
  ["right click", "What else can be done with a thread"],
  ["drag", "Its divider or the panel's, for the width; two clicks put it back"],
  ["", ""],
  ["ctrl+c ctrl+c", "Quit; agents keep working on the server"],
]

function drawHelp(app: App, look: Look, rect: Rect): void {
  const frame = look.frame
  frame.cursor = null
  const x = rect.x + 2
  text(frame, x, rect.y, "Keyboard shortcuts", look.bold)
  const lines: { key: string; label: string }[] = []
  for (const [key, label] of KEYS) {
    if (key === "" && label !== "" && lines.length > 0) {
      lines.push({ key: "", label: "" })
    }
    lines.push({ key, label })
  }
  const rows = rect.rows - 4
  app.helpTop = Math.max(0, Math.min(app.helpTop, lines.length - rows))
  for (let row = 0; row < rows; row++) {
    const line = lines[app.helpTop + row]
    if (!line) {
      break
    }
    const y = rect.y + 2 + row
    if (line.key === "") {
      text(frame, x, y, line.label, look.accentBold)
    } else {
      text(frame, x, y, line.key, look.plain)
      text(frame, x + 16, y, cut(line.label, rect.columns - 20), look.dim)
    }
  }
  const more = app.helpTop + rows < lines.length ? "   ↓ more" : ""
  text(frame, x, rect.y + rect.rows - 1, `esc close${more}`, look.dim)
}

export { theme }
