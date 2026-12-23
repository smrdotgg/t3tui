import { fill, type Rect, text, widthOf } from "tui"
import type { App } from "./app.ts"
import type { AsideRow } from "./aside.ts"
import { drawUpdate, hit, overlay, rightText, spinner, toneOf } from "./draw.ts"
import { clean } from "./format.ts"
import type { Look } from "./look.ts"
import { TerminalField, type TerminalRow } from "./terminal.ts"
import { cut } from "./transcript.ts"

/** The panel at the right: the folder, its branch, and what goes on around the thread. */
export function drawAside(app: App, look: Look, rect: Rect): void {
  const frame = look.frame
  const aside = app.aside
  const rows = aside.rows()
  const foot = aside.focus || (app.updates?.state ?? "") !== "" ? 2 : 0
  const view = { x: rect.x, y: rect.y, columns: rect.columns, rows: Math.max(0, rect.rows - foot) }
  if (aside.focus && !rows.some((row) => row.id !== "" && row.id === aside.at)) {
    aside.at = rows.find((row) => row.id !== "")?.id ?? ""
  }
  const at = rows.findIndex((row) => row.id !== "" && row.id === aside.at)
  if (aside.focus && !aside.held && at >= 0) {
    if (at < aside.top) {
      // The heading above the first row of a section comes along.
      aside.top = rows[at - 1]?.kind === "heading" ? at - 1 : at
    } else if (at >= aside.top + view.rows) {
      aside.top = at - view.rows + 1
    }
  }
  const most = Math.max(0, rows.length - view.rows)
  aside.top = Math.max(0, Math.min(most, aside.top))
  for (let line = 0; line < view.rows; line++) {
    const row = rows[aside.top + line]
    if (!row) {
      break
    }
    drawRow(app, look, row, { x: view.x, y: view.y + line, columns: view.columns, rows: 1 }, aside.focus && row.id !== "" && row.id === aside.at)
  }
  if (aside.top < most) {
    text(frame, rect.x + rect.columns - 2, view.y + view.rows - 1, "↓", look.dim)
  }
  const end = drawUpdate(app, look, rect.x + rect.columns - 1, rect.y + rect.rows - 1)
  if (aside.focus) {
    const row = rows[at]
    const other = row?.other ? `   x ${row.other.word}` : ""
    text(frame, rect.x + 1, rect.y + rect.rows - 1, cut(`enter ${row?.id.startsWith("script:") ? "run" : "open"}${other}   esc back`, end - rect.x - 2), look.dim)
  }
}

function drawRow(app: App, look: Look, row: AsideRow, rect: Rect, on: boolean): void {
  const frame = look.frame
  const { x, y, columns } = rect
  if (row.kind === "gap") {
    return
  }
  const right = x + columns - 1
  if (row.kind === "heading") {
    text(frame, x + 1, y, row.label, look.dim)
    if (row.end !== "") {
      rightText(frame, right, y, row.end, toneOf(look, row.tone))
    }
    return
  }
  if (on) {
    fill(frame.cells, rect, look.chosen)
  }
  const plain = on ? look.chosen : look.plain
  const dim = on ? look.chosenDim : look.dim
  const mark = row.spins ? spinner(frame) : row.mark
  if (mark !== "") {
    const style = toneOf(look, row.tone)
    text(frame, x + 1, y, mark, on ? (look.raised < 0 ? plain : overlay(look, style, plain)) : style)
  }
  let end = right
  if (row.tone === "add" && row.end !== "" && !on) {
    const [added = "", removed = ""] = row.end.split(" ")
    end = rightText(frame, end, y, removed, look.bad)
    end = rightText(frame, end - 1, y, added, look.good) - 1
  } else if (row.end !== "") {
    const colored = row.mark === "" && !on && row.tone !== "plain"
    end = rightText(frame, end, y, row.end, colored ? toneOf(look, row.tone) : dim) - 1
  }
  // Rows without a mark keep the column, so every label starts in one place.
  const next = text(frame, x + 3, y, cut(row.label, end - x - 3), row.run === null && !on ? (row.mark === "✓" ? look.dim : look.plain) : plain)
  if (row.detail !== "" && next + 5 < end) {
    text(frame, next + 1, y, cut(row.detail, end - next - 1), dim)
  }
  if (row.run !== null) {
    hit(app, x, y, columns, 1, () => app.pressAside(row))
  }
}

/** A terminal, in the thread's place: its tabs above it, and its keys below. */
export function drawTerminal(app: App, look: Look, rect: Rect): void {
  const terminal = app.terminal
  if (terminal === null) {
    return
  }
  const frame = look.frame
  const x = rect.x + 1
  const right = rect.x + rect.columns - 1
  const screen = { x, y: rect.y + 1, columns: Math.max(1, rect.columns - 2), rows: Math.max(1, rect.rows - 2) }
  app.room = { columns: screen.columns, rows: screen.rows }

  const rows = app.aside.ownTerminals()
  const back = "ctrl+t back"
  const edge = right - widthOf(back) - 2
  hit(app, edge + 2, rect.y, widthOf(back), 1, () => app.hideTerminal(), "", { tip: "Back to the thread", keys: "ctrl+t" })
  text(frame, edge + 2, rect.y, back, look.dim)
  let at = x
  const tabs: TerminalRow[] = rows.length > 0 ? rows : [{ threadId: terminal.threadId, id: terminal.id, label: "Terminal", busy: false, ended: false, exitCode: 0 }]
  for (const row of tabs) {
    const on = row.id === terminal.id
    const label = ` ${cut(clean(row.label), 22)} `
    const wide = widthOf(label) + (on ? 2 : 0)
    if (at + wide + 4 > edge) {
      text(frame, at, rect.y, "…", look.dim)
      break
    }
    const next = text(frame, at, rect.y, label, on ? look.chosen : row.busy ? look.plain : look.dim)
    hit(app, at, rect.y, next - at, 1, () => app.openTerminal(row.id))
    if (on) {
      const close = text(frame, next, rect.y, "× ", look.chosenDim)
      hit(app, next, rect.y, close - next, 1, () => app.closeTerminal(row.id), "", { tip: "Close this terminal" })
      at = close + 1
    } else {
      at = next + 1
    }
  }
  if (at + 3 < edge) {
    text(frame, at, rect.y, " + ", look.accent)
    hit(app, at, rect.y, 3, 1, () => app.newTerminal(), "", { tip: "New terminal", keys: "alt+n" })
  }

  TerminalField.Root(
    frame,
    {
      // Each has a field of its own, which takes the focus when it opens.
      id: `terminal-${terminal.id}`,
      autoFocus: true,
      terminal,
      chosen: look.selected,
      onSelect: (value) => {
        app.saveName()
        if (value !== "") {
          app.copyText(value, "Copied")
        }
      },
      onLink: (url) => app.aside.visit(url),
    },
    (root) => TerminalField.Screen(root, screen),
  )
  if (terminal.vt.mouse === 0) {
    // The field takes the press. These light up under the mouse.
    for (const link of terminal.links(screen.rows)) {
      hit(app, screen.x + link.x, screen.y + link.y, Math.min(link.columns, screen.columns - link.x), 1, () => app.aside.visit(link.url), `link:${link.url}`)
    }
  }
  if (!app.typing()) {
    frame.cursor = null
  }

  const foot = rect.y + rect.rows - 1
  const problem = app.session?.watchProblem("terminal") ?? ""
  if (app.toast !== null) {
    text(frame, x, foot, cut(clean(app.toast.text).replaceAll("\n", " "), screen.columns), app.toast.bad ? look.bad : look.plain)
  } else if (problem !== "" || terminal.problem !== "") {
    text(frame, x, foot, cut(clean(problem || terminal.problem).replaceAll("\n", " "), screen.columns), look.bad)
  } else if (terminal.ended) {
    text(frame, x, foot, cut(`Ended with ${terminal.exitCode}   enter start again   esc close it`, screen.columns), look.warn)
  } else if (app.panel !== null) {
    text(frame, x, foot, "The agent needs an answer.   ctrl+t back to the thread", look.warn)
  } else if (!terminal.ready) {
    text(frame, x, foot, `${spinner(frame)} Opening`, look.dim)
  } else if (terminal.back > 0) {
    text(frame, x, foot, cut(`${terminal.back} rows back   shift+pgdn down   type to return`, screen.columns), look.dim)
  } else {
    text(frame, x, foot, cut("alt+n new   ctrl+pgup/pgdn next   shift+pgup look back   drag to copy", screen.columns), look.faint)
  }
}
