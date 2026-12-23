import { homedir } from "node:os"
import { capturePointer, type Frame, type Key, matchesShortcut, type Mouse, widthOf } from "tui"
import { messageOf, pair } from "./api.ts"
import { Aside, type AsideRow } from "./aside.ts"
import { above, Browser, inside, rooted, type Row, trimmed } from "./browse.ts"
import { type Attached, type Clip, droppedFiles, readClipboard, shelve } from "./clipboard.ts"
import { ASIDE, type Config, SIDEBAR, rememberServer, saveConfig, type Server } from "./config.ts"
import { type Diff, readDiff } from "./diff.ts"
import { Editor } from "./editor.ts"
import { endsTurn, forkAfter, forkBefore, forkPlaces, forks, gist } from "./fork.ts"
import { isWork } from "./fold.ts"
import { ago, baseName, clean, oneLine, plural, score, shortPath } from "./format.ts"
import { bool, get, isObj, list, type Obj, obj, str, time } from "./json.ts"
import { parsePairing } from "./link.ts"
import type { NoMouse } from "./mouse.ts"
import { Notices } from "./notice.ts"
import { editorName, openable, openUrl } from "./open.ts"
import { placeAt, placeBetween, rearranged } from "./order.ts"
import { ends, partOf, passes, type Pick, plainOf, seamsOf, type Spot, spotAt, wordAt } from "./pick.ts"
import { isLoopback, pairOverSsh, pairThroughTunnel } from "./remote.ts"
import { Session, type SessionEvents } from "./session.ts"
import { type Item, type Model, MOVABLE, type Provider, type Queued, type Section, SKEW_MS, type ThreadModel, type ThreadRow } from "./store.ts"
import { type Snooze, snoozes } from "./snooze.ts"
import { swatchesOf } from "./swatch.ts"
import { Terminal } from "./terminal.ts"
import { type Block, blockAt, mention, type Shown, Transcript, turnFold } from "./transcript.ts"
import type { Updates } from "./update.ts"
import { PERIODS, Usage } from "./usage.ts"

/** The least columns of the sidebar, and how near its edge a divider hides what it is of. */
export const NARROWEST = 24
const HIDES = 12
/** The least columns of the panel. */
export const LEAST_ASIDE = 26
/** The empty columns before the transcript. */
const MARGIN = 2

export interface Choice {
  label: string
  detail: string
  /** Shown at the right: a shortcut, or when a thread last changed. */
  end: string
  /** What is set now. */
  current: boolean
  /** Listed last, whatever was typed. */
  stays?: boolean
  /** The list stays open, to change more than one thing. */
  keeps?: boolean
  run: () => void
}

/** `rows` with one of them moved to right before another, or to the end for "". */
function movedTo(rows: ThreadRow[], id: string, before: string): ThreadRow[] {
  const row = rows.find((item) => item.id === id)
  if (!row || before === id) {
    return rows
  }
  const rest = rows.filter((item) => item !== row)
  const at = before === "" ? -1 : rest.findIndex((item) => item.id === before)
  rest.splice(at < 0 ? rest.length : at, 0, row)
  return rest
}

/** Whose a model is: the provider's, and the service behind it where the name does not say both. */
function sourceOf(provider: Provider, model: Model): string {
  const both = model.from.toLowerCase().startsWith(provider.name.toLowerCase())
  return model.from === "" ? provider.name : both ? model.from : `${provider.name} · ${model.from}`
}

/** A list to filter and pick from, or one line of text to give when it has no choices. */
export interface Picker {
  title: string
  placeholder: string
  query: string
  at: number
  /** What it lists for what was typed; asked again on each draw, so it follows the server. */
  choices: () => Choice[]
  /** Takes the typed text when nothing listed is picked. */
  submit: ((text: string) => void) | null
  /** Holds the text instead of `query`, where it starts with something to change. */
  editor: Editor | null
}

/** Whose changes: the last turn's, the whole thread's, or the folder's that are not committed. */
export type Changes = "turn" | "thread" | "files"

const CHANGES: { [what in Changes]: string } = {
  turn: "Changes in the last turn",
  thread: "Changes in this thread",
  files: "Uncommitted changes",
}

export interface Viewer {
  title: string
  diff: Diff | null
  error: string
  what: Changes
  top: number
  threadId: string
}

export interface Draft {
  projectId: string
  worktree: boolean
  model: Obj
  runtimeMode: string
  interactionMode: string
}

export interface Connect {
  text: string
  /** The pairing link given first, when it needs an SSH host to be reached. */
  link: string
  busy: boolean
  error: string
}

export interface Completion {
  label: string
  detail: string
  /** What replaces the draft, or "" for a command that `run`s. */
  text: string
  run: (() => void) | null
}

/** How long the mouse rests on a button before it says what it does. */
export const TIP_MS = 600

/** A place on the screen that a press acts on. The last one drawn is on top. */
export interface Hit {
  x: number
  y: number
  columns: number
  rows: number
  run: () => void
  /** What it is part of: its places light up together under the mouse. "" for one alone. */
  group: string
  /** Whether it shows that it can be pressed. What only closes something behind it does not. */
  shows: boolean
  /** Whether it is on text that a drag chooses, so that it waits for the button to go up. */
  text: boolean
  /** The address it opens, or "". */
  link: string
  /** The group of a larger place it lies on, which stays lit with it. */
  within: string
  /** What it does, said where the mouse rests on it, and the shortcut that does the same. */
  tip: string
  keys: string
}

/** Something to do with a message: a word for the bar below it, and a line for the menu. */
export interface Action {
  short: string
  label: string
  key: string
  run: () => void
}

/** What a press of the right button opens, where it was pressed. */
export interface Menu {
  x: number
  y: number
  at: number
  actions: Action[]
}

/** Where the transcript was last drawn, and what is in it. */
export interface Layout {
  x: number
  y: number
  columns: number
  /** Empty rows above a thread too short to fill the view. */
  shift: number
  blocks: Block[]
  /** The row each block starts on, from the top of the transcript. */
  starts: number[]
  total: number
  rows: number
  top: number
}

export interface Question {
  id: string
  header: string
  text: string
  options: { label: string; detail: string; value: string }[]
  multi: boolean
  custom: boolean
  required: boolean
}

/** What the agent waits for, as the panel that takes the composer's place shows it. */
export interface Panel {
  requestId: string
  kind: "approval" | "input"
  /** Which question is on screen, and the row of it the keys are on. */
  step: number
  at: number
  picked: Set<string>
  custom: string
  answers: Obj
  /** Keys before this are left over from typing, and must not answer. */
  armedAt: number
  sending: boolean
}

export const MODES: { id: string; label: string; detail: string }[] = [
  { id: "approval-required", label: "Supervised", detail: "Ask before commands and edits" },
  { id: "auto-accept-edits", label: "Auto-accept edits", detail: "Ask before commands" },
  { id: "auto", label: "Auto", detail: "The provider decides what to ask about" },
  { id: "full-access", label: "Full access", detail: "Never ask" },
]

export function modeLabel(id: string): string {
  for (const mode of MODES) {
    if (mode.id === id) {
      return mode.label
    }
  }
  return id
}

const PLAN_PREFIX = "PLEASE IMPLEMENT THIS PLAN:\n"
const TOAST_MS = 5000
const AGAIN_MS = 1500
/** Longer than a terminal takes between the letters it types itself, and shorter than anyone does. */
const BURST_MS = 60
/** The most files T3 Code takes with one message. */
const MOST_FILES = 100
const ARM_MS = 500
/** Clicks closer than this are one double click. */
const CLICK_MS = 400

export interface AppDeps {
  redraw: () => void
  quit: () => void
  /** Writes a control sequence to the terminal: its title, or the bell. */
  terminal: (sequence: string) => void
  copy: (text: string) => void
  openSession: (server: Server, events: SessionEvents) => Session
  clipboard?: () => Promise<Clip>
  /** Opens a link on this machine. False when it cannot. */
  open?: (url: string) => Promise<boolean>
  /** Opens t3tui in its own window. False when it cannot. Not there where t3tui has none. */
  window?: () => boolean
  /** Starts the installed t3tui in this one's place, with what `resume` takes. Not there for one that is not installed. */
  restart?: (left: Obj) => void
}

/** Everything on screen as plain state, and what each key and click does to it. */
export class App {
  config: Config
  session: Session | null = null
  connect: Connect | null = null
  /** The thread on screen, or null while a new one is being written. */
  thread: ThreadModel | null = null
  draft: Draft | null = null
  picker: Picker | null = null
  browser: Browser | null = null
  viewer: Viewer | null = null
  help = false
  helpTop = 0
  panel: Panel | null = null
  hits: Hit[] = []
  /** What the mouse was over when the screen was last drawn, as `overAt` names it. */
  over = ""
  layout: Layout = { x: 0, y: 0, columns: 0, shift: 0, blocks: [], starts: [], total: 0, rows: 0, top: 0 }
  /** Whether the transcript is on screen, and not something in its place. */
  transcriptShown = false
  menu: Menu | null = null
  /** The text chosen in the transcript, and the thread and width it was chosen at. */
  private choice: { pick: Pick; threadId: string; columns: number } | null = null
  /** Set while the button is down over the transcript. */
  private picking: ReturnType<typeof setInterval> | null = null
  private pressed = { x: -1, y: -1, at: 0, clicks: 0 }
  /** Holds the view still under a choice made while the agent writes. */
  private held: { id: string; row: number } | null = null
  transcript = new Transcript()

  /** What is written but not sent, for each thread, and under "" for a new one. */
  drafts = new Map<string, string>()
  /** Changes when the app sets the composer's text, which puts its cursor at the end. */
  editor = new Editor((value) => this.typed(value))
  /** The files each draft will be sent with, by thread. */
  attached = new Map<string, Attached[]>()
  /** How many pastes are still being read from the clipboard. */
  reading = 0
  completions: Completion[] = []
  completionAt = 0
  private completionFor = ""
  private completionTimer: ReturnType<typeof setTimeout> | null = null
  private recall = -1
  private recalled = ""
  sending: { threadId: string; text: string; queued: boolean }[] = []

  sidebarFocus = false
  sidebarAt = ""
  sidebarTop = 0
  sidebarRows = 0
  /** The thread that is dragged there, and the one it would come before: "" at the end of its section. */
  carried: { id: string; section: Section; before: string } | null = null
  /** The threads in view there: the section and the row of each of their lines. */
  tiles: { id: string; section: Section; y: number }[] = []
  /** The rows the threads are in. */
  sideView = { y: 0, rows: 0 }
  /** The thread whose name is being changed there. */
  renaming: { id: string; editor: Editor; x: number } | null = null
  openSections: Set<string>
  wide = true
  sidebarShown = false

  details = false
  toggled = new Set<string>()
  private folds = new Set<string>()
  /** The batch of steps that was just opened or closed, or "". */
  turned = ""
  private asked = new Set<string>()
  /** The block and the row in it at the top of the view, or null to follow the end. */
  anchor: { id: string; row: number } | null = null

  aside: Aside
  usage: Usage
  /** The terminal on screen in the thread's place, or null. */
  terminal: Terminal | null = null
  /** The cells a terminal gets, as last drawn. */
  room = { columns: 80, rows: 24 }
  /** The terminal used last, by thread. */
  private terminals = new Map<string, string>()
  /** Side chats started here that nothing was sent in yet. */
  private unused = new Set<string>()

  /** Says when there is a newer t3tui, or null where it is run from its source. */
  updates: Updates | null = null
  toast: { text: string; bad: boolean; until: number } | null = null
  mouse: boolean
  /** Whether the terminal has said anything of the mouse. */
  heard = false
  /** Why it will not. */
  noMouse: NoMouse = ""
  focused = true
  private escapeAt = 0
  private forking = false
  /** What to open first, when this t3tui goes on where another was. */
  private resuming = { thread: "", terminal: "" }
  /** The last files that were dropped, and what the terminal pasted for them. */
  private dropped: { key: string; files: Attached[]; text: string } | null = null
  /** What came too fast to be typed by hand, and where in the message it begins. */
  private burst: { from: number; text: string; at: number } | null = null
  private burstTimer: ReturnType<typeof setTimeout> | null = null
  private quitAt = 0
  private title = ""
  readonly home = homedir()
  private notices = new Notices(
    (id) => this.session?.shell.threads.get(id) ?? null,
    (row) => {
      if (!this.onScreen(row)) {
        this.deps.terminal("\x07")
      }
    },
  )
  private deps: AppDeps

  constructor(config: Config, deps: AppDeps, mouse = true) {
    this.config = config
    this.editor.onPress = () => this.saveName()
    this.openSections = new Set(config.open)
    this.deps = deps
    this.mouse = mouse
    this.aside = new Aside(this)
    this.usage = new Usage(this, () => this.deps.redraw())
  }

  // Connecting

  start(server: Server | null): void {
    if (server === null) {
      this.askServer("")
    } else {
      this.useServer(server)
    }
  }

  askServer(error: string): void {
    this.connect = { text: "", link: "", busy: false, error }
    this.picker = null
    this.browser = null
    this.deps.redraw()
  }

  useServer(server: Server): void {
    this.session?.stop()
    this.notices.stop()
    this.connect = null
    this.browser = null
    this.thread = null
    this.terminal = null
    this.aside.reset()
    this.usage.open = false
    this.panel = null
    this.anchor = null
    this.draft = null
    this.sidebarAt = ""
    this.toggled.clear()
    this.folds.clear()
    this.asked.clear()
    if (this.config.last !== server.id) {
      this.config.last = server.id
      saveConfig(this.config)
    }
    const session = this.deps.openSession(server, {
      changed: () => {
        this.settle()
        this.deps.redraw()
      },
      row: (row) => this.noticed(row),
    })
    this.session = session
    session.start()
    this.deps.redraw()
  }

  /** Pairs from what was given: a link, an address and a code, or an SSH host. */
  async submitConnect(): Promise<void> {
    const connect = this.connect
    if (connect === null || connect.busy) {
      return
    }
    const text = connect.text.trim()
    if (text === "") {
      return
    }
    connect.busy = true
    connect.error = ""
    this.deps.redraw()
    try {
      const server = await this.pairWith(connect, text)
      if (server !== null) {
        rememberServer(this.config, server)
        this.useServer(server)
      }
    } catch (error) {
      connect.error = messageOf(error)
    } finally {
      connect.busy = false
      this.deps.redraw()
    }
  }

  private async pairWith(connect: Connect, text: string): Promise<Server | null> {
    if (connect.link !== "") {
      const known = parsePairing(connect.link)
      return known === null ? null : await pairThroughTunnel(known, text)
    }
    const pairing = parsePairing(text)
    if (pairing === null || pairing.code === "") {
      if (text.includes("://") || text.includes(" ")) {
        throw new Error("That link has no pairing code. Run `t3 pair` on the server for a new one.")
      }
      return await pairOverSsh(text)
    }
    try {
      return await pair(pairing.base, pairing.code)
    } catch (error) {
      if (!isLoopback(pairing.base)) {
        throw error
      }
      // The address is the server's own name for itself: reach it the way the user does.
      connect.link = text
      connect.text = ""
      connect.error = ""
      return null
    }
  }

  // What the server says

  /** Brings the screen in line with what changed: the first thread, and what needs an answer. */
  private settle(): void {
    const session = this.session
    if (session === null || !session.shell.ready) {
      return
    }
    if (this.thread === null && this.draft === null) {
      const now = Date.now()
      const { thread, terminal } = this.resuming
      this.resuming = { thread: "", terminal: "" }
      const first = this.ordered()[0]
      if (session.shell.threads.has(thread)) {
        this.openThread(thread)
        if (terminal !== "") {
          this.openTerminal(terminal)
        }
      } else if (first) {
        this.openThread(first.id)
      } else {
        this.newThread("")
      }
    }
    if (this.draft !== null && str(this.draft.model, "instanceId") === "") {
      this.draft.model = this.defaultModel(this.draft.projectId)
      this.draft.runtimeMode ||= str(session.settings, "defaultRuntimeMode")
    }
    this.syncPanel()
  }

  private syncPanel(): void {
    const pending = this.thread?.pendingRequest() ?? null
    if (pending === null) {
      this.panel = null
      return
    }
    const requestId = str(pending.request, "id")
    if (this.panel?.requestId === requestId) {
      return
    }
    this.panel = {
      requestId,
      kind: pending.item.type === "approval_request" ? "approval" : "input",
      step: 0,
      at: 0,
      picked: new Set<string>(),
      custom: "",
      answers: {},
      armedAt: Date.now() + ARM_MS,
      sending: false,
    }
    this.closeCompletions()
  }

  private onScreen(row: ThreadRow): boolean {
    return this.focused && !this.usage.open && this.thread?.id === row.id
  }

  private noticed(row: ThreadRow): void {
    const attention = row.attention()
    if (this.onScreen(row) && (attention === "done" || attention === "failed")) {
      this.session?.visit(row.id)
    }
    this.notices.changed(row)
  }

  setFocused(focused: boolean): void {
    this.focused = focused
    if (focused && this.thread !== null) {
      const row = this.session?.shell.threads.get(this.thread.id)
      const state = row?.attention()
      if (state === "done" || state === "failed") {
        this.session?.visit(this.thread.id)
      }
    }
  }

  /** Whether the last frame had a spinner in it. */
  spins = false

  /** Whether anything on screen is moving, so the app draws again without an event. */
  animated(): boolean {
    if (this.spins || this.toast !== null) {
      return true
    }
    // One that just stopped moves out of its section a little later.
    const now = Date.now()
    for (const row of this.sidebarShown ? (this.session?.shell.threads.values() ?? []) : []) {
      if (row.listed && row.lingers(now)) {
        return true
      }
    }
    return false
  }

  updateTitle(): void {
    const name = this.thread === null ? "New thread" : this.threadTitle()
    const next = this.connect !== null || (this.thread === null && this.draft === null) ? "t3tui" : `${name} · t3tui`
    if (next !== this.title) {
      this.title = next
      this.deps.terminal(`\x1b]0;${clean(next)}\x07`)
    }
  }

  say(text: string, bad = false): void {
    this.toast = { text, bad, until: Date.now() + TOAST_MS }
    this.deps.redraw()
  }

  redraw(): void {
    this.deps.redraw()
  }

  copyText(value: string, said: string): void {
    this.deps.copy(value)
    this.say(said)
  }

  open(url: string): Promise<boolean> {
    return (this.deps.open ?? openUrl)(url)
  }

  report(work: Promise<unknown>): void {
    work.catch((error: unknown) => this.say(messageOf(error), true))
  }

  // Threads

  row(): ThreadRow | null {
    return this.thread === null ? null : (this.session?.shell.threads.get(this.thread.id) ?? null)
  }

  /** The thread's fields: from its own stream, or from the list until that has arrived. */
  threadRaw(): Obj {
    if (this.thread?.loaded) {
      return this.thread.raw
    }
    return this.row()?.raw ?? {}
  }

  threadTitle(): string {
    return str(this.threadRaw(), "title") || "Untitled"
  }

  projectId(): string {
    return this.draft !== null ? this.draft.projectId : str(this.threadRaw(), "projectId")
  }

  projectName(id: string): string {
    return this.session?.shell.projects.get(id)?.title ?? ""
  }

  /** The folder the agent works in. */
  folder(): string {
    const own = this.draft !== null ? "" : str(this.threadRaw(), "worktreePath")
    return own || (this.session?.shell.projects.get(this.projectId())?.root ?? "")
  }

  /** The other machine's home folder, as far as its projects show it. */
  remoteHome(): string {
    const match = /^(?:\/home\/[^/]+|\/Users\/[^/]+|\/root)(?=\/|$)/.exec(this.folder())
    return match?.[0] ?? ""
  }

  /** The thread the one on screen belongs to, when it is a side chat or another's agent. */
  parent(): string {
    const lineage = this.draft !== null ? {} : obj(this.threadRaw(), "lineage")
    return bool(lineage, "sideChat") || str(lineage, "relationshipToParent") === "subagent" ? str(lineage, "parentThreadId") : ""
  }

  titleOf(id: string): string {
    return this.session?.shell.threads.get(id)?.title ?? ""
  }

  /** Whether the thread on screen is an agent its provider runs, which takes no messages. */
  readOnly(): boolean {
    return this.thread !== null && this.parent() !== "" && !bool(obj(this.threadRaw(), "lineage"), "sideChat") && str(this.threadRaw(), "creationSource") === "provider"
  }

  /** The listed thread that is on screen, itself or through one of its own. */
  listedId(): string {
    const id = this.thread?.id ?? ""
    return this.session?.shell.ancestor(id)?.id ?? (this.parent() || id)
  }

  private leave(): void {
    const id = this.thread?.id ?? ""
    this.hideTerminal()
    if (this.unused.delete(id) && this.text().trim() === "" && this.files().length === 0 && this.session?.phase === "online") {
      // The server keeps it if it was used after all.
      this.session.command("thread.delete", id, { onlyIfUnused: true }).catch(() => {})
    }
  }

  sideChat(): void {
    const session = this.session
    const thread = this.thread
    if (session === null || thread === null) {
      this.say("Start the thread first.")
      return
    }
    const source = this.parent() || thread.id
    this.say("Starting a side chat.")
    this.report(
      session.sideChat(source).then((id) => {
        this.toast = null
        this.unused.add(id)
        if (this.thread === thread) {
          this.openThread(id)
        }
        this.deps.redraw()
      }),
    )
  }

  openThread(id: string): void {
    const session = this.session
    if (session === null) {
      return
    }
    if (this.thread?.id !== id) {
      this.leave()
    } else {
      this.hideTerminal()
    }
    this.thread = session.open(id)
    this.draft = null
    this.menu = null
    this.unpick()
    this.anchor = null
    this.sidebarAt = this.listedId()
    this.toggled.clear()
    this.folds.clear()
    this.panel = null
    this.recall = -1
    this.editor.load(this.text())
    this.closeCompletions()
    this.syncPanel()
    this.deps.redraw()
  }

  /** Every listed thread, as the sidebar orders them. */
  ordered(): ThreadRow[] {
    const shell = this.session?.shell
    if (!shell) {
      return []
    }
    const now = Date.now()
    return [...shell.section("pinned", now), ...shell.section("active", now), ...shell.section("working", now)]
  }

  /** The threads of a section, with the one that is dragged where it would go. */
  inSection(section: Section, now: number): ThreadRow[] {
    const rows = this.session?.shell.section(section, now) ?? []
    return this.carried === null || this.carried.section !== section ? rows : movedTo(rows, this.carried.id, this.carried.before)
  }

  /** Puts a thread before another of its section, or at the end for "". The server keeps it, for T3 Code's own apps too. */
  moveThread(id: string, section: Section, before: string): void {
    const session = this.session
    const now = Date.now()
    if (session === null || session.shell.threads.get(id)?.section(now) !== section) {
      return
    }
    const rows = session.shell.section(section, now)
    const next = movedTo(rows, id, before)
    if (next.every((row, index) => row === rows[index])) {
      return
    }
    const pinned = section === "pinned"
    const places = rearranged(next.map((row) => ({ id: row.id, place: row.place(section) })), id, pinned ? "" : placeAt(now + SKEW_MS))
    for (const { id: each, place } of places) {
      const row = session.shell.threads.get(each)
      if (!row) {
        continue
      }
      const key = pinned ? "pinOrderKey" : "activeOrderKey"
      const was = { key: row.raw[key] ?? null, at: row.raw["activeOrderAt"] ?? null }
      // It moves at once. The server says the same a moment later.
      row.raw[key] = place
      if (!pinned) {
        row.raw["activeOrderAt"] = new Date(Math.max(now, row.since(section))).toISOString()
      }
      this.report(
        session.command(pinned ? "thread.pin.reorder" : "thread.active.reorder", each, { orderKey: place }).catch((error: unknown) => {
          if (row.raw[key] === place) {
            row.raw[key] = was.key
            if (!pinned) {
              row.raw["activeOrderAt"] = was.at
            }
          }
          throw error
        }),
      )
    }
    this.deps.redraw()
  }

  /** Moves the thread the sidebar's keys are on up or down in its section. */
  private nudge(id: string, by: number): void {
    const now = Date.now()
    const section = this.session?.shell.threads.get(id)?.section(now)
    if (section === undefined) {
      return
    }
    if (!MOVABLE.includes(section)) {
      this.say(`${section === "settled" ? "Settled" : "Snoozed"} threads stay in the order of their time.`)
      return
    }
    const ids = this.inSection(section, now).map((row) => row.id)
    const at = ids.indexOf(id)
    if (at + by >= 0 && at + by < ids.length) {
      this.moveThread(id, section, by < 0 ? (ids[at - 1] ?? "") : (ids[at + 2] ?? ""))
    }
  }

  step(by: number): void {
    const rows = this.ordered()
    if (rows.length === 0) {
      return
    }
    const at = rows.findIndex((row) => row.id === this.listedId())
    const next = at < 0 ? 0 : (at + by + rows.length) % rows.length
    const row = rows[next]
    if (row) {
      this.openThread(row.id)
    }
  }

  newThread(projectId: string): void {
    const session = this.session
    if (session === null) {
      return
    }
    const project = projectId || this.projectId() || this.recentProject()
    this.leave()
    session.close()
    this.thread = null
    this.panel = null
    this.anchor = null
    this.sidebarFocus = false
    this.editor.load(this.text())
    this.closeCompletions()
    this.draft = {
      projectId: project,
      worktree: str(session.settings, "defaultThreadEnvMode") === "worktree",
      model: this.defaultModel(project),
      runtimeMode: str(session.settings, "defaultRuntimeMode") || "full-access",
      interactionMode: "default",
    }
    this.deps.redraw()
  }

  private recentProject(): string {
    const shell = this.session?.shell
    const first = this.ordered()[0]
    if (first) {
      return first.projectId
    }
    for (const id of shell?.projects.keys() ?? []) {
      return id
    }
    return ""
  }

  // Terminals

  /** Shows a terminal of this thread: the server's own, by its id, or a new one that starts with a command. */
  openTerminal(id: string, first = "", again = false): void {
    const session = this.session
    const thread = this.thread
    if (session === null || thread === null) {
      this.say("Start the thread first. Its terminals open in its folder.")
      return
    }
    if (this.terminal?.id === id && this.terminal.threadId === thread.id && first === "") {
      this.aside.focus = false
      return
    }
    this.hideTerminal()
    const { columns, rows } = this.room
    const terminal = new Terminal(session, thread.id, id, columns, rows, () => this.deps.redraw(), first)
    const root = session.shell.projects.get(this.projectId())?.root ?? ""
    const worktree = str(this.threadRaw(), "worktreePath")
    const over = this.aside.ownTerminals().some((row) => row.id === id && row.ended)
    terminal.onEnd = () => {
      // Left with `exit` or ctrl+d. One that failed stays, with what it said.
      if (terminal.exitCode === 0 && this.terminal === terminal) {
        this.endTerminal(id, terminal.threadId)
      }
    }
    this.terminal = terminal
    this.terminals.set(thread.id, id)
    this.viewer = null
    this.help = false
    this.sidebarFocus = false
    this.aside.focus = false
    terminal.attach(this.folder(), worktree, { T3CODE_PROJECT_ROOT: root, ...(worktree === "" ? {} : { T3CODE_WORKTREE_PATH: worktree }) }, over && !again)
    this.deps.redraw()
  }

  newTerminal(first = ""): void {
    const taken = new Set(this.aside.ownTerminals().map((row) => row.id))
    let number = 1
    while (taken.has(`term-${number}`) || this.terminal?.id === `term-${number}`) {
      number++
    }
    this.openTerminal(`term-${number}`, first)
  }

  /** Runs one of the project's scripts, in a terminal where nothing else runs. */
  runScript(command: string): void {
    // The space keeps it out of the shell's history, as T3 Code does.
    this.runInTerminal(` ${command}`)
  }

  private runInTerminal(command: string): void {
    const typed = `${command.replaceAll("\n", "\r")}\r`
    const idle = this.aside.ownTerminals().find((row) => !row.busy && !row.ended)
    if (idle && this.terminal?.id === idle.id) {
      this.terminal.send(typed)
    } else if (idle) {
      this.openTerminal(idle.id, typed)
    } else {
      this.newTerminal(typed)
    }
  }

  /** Whether what is written is a command for the shell, and not a message. An image in Markdown starts alike. */
  shelling(): boolean {
    return this.text().startsWith("!") && !this.text().startsWith("![")
  }

  /** Runs the command that is written after a "!", in the thread's folder on the server. */
  private runShell(): void {
    const command = this.text().slice(1).trim()
    if (this.thread === null) {
      this.say("Start the thread first. Its commands run in its folder.")
    } else if (command !== "") {
      this.setText("")
      this.runInTerminal(command)
    }
  }

  hideTerminal(): void {
    this.terminal?.detach()
    this.terminal = null
  }

  toggleTerminal(): void {
    if (this.terminal !== null) {
      this.hideTerminal()
      return
    }
    const own = this.aside.ownTerminals()
    const last = this.terminals.get(this.thread?.id ?? "")
    const row = own.find((item) => item.id === last) ?? own[0]
    if (row) {
      this.openTerminal(row.id)
    } else {
      this.newTerminal()
    }
  }

  private stepTerminal(by: number): void {
    const own = this.aside.ownTerminals()
    const at = own.findIndex((row) => row.id === this.terminal?.id)
    const next = own[(at + by + own.length) % Math.max(1, own.length)]
    if (next) {
      this.openTerminal(next.id)
    }
  }

  closeTerminal(id: string): void {
    const row = this.aside.ownTerminals().find((item) => item.id === id)
    const threadId = this.thread?.id ?? ""
    if (row?.busy) {
      this.openPicker(`${row.label} is still running`, "Search", () => [
        this.command("Stop it and close the terminal", "", () => this.endTerminal(id, threadId)),
        this.command("Leave it running", "", () => {}),
      ])
    } else {
      this.endTerminal(id, threadId)
    }
  }

  private endTerminal(id: string, threadId: string): void {
    const session = this.session
    if (session === null || threadId === "") {
      return
    }
    if (this.terminal?.id === id && this.terminal.threadId === threadId) {
      const rest = this.aside.ownTerminals().filter((row) => row.id !== id)
      this.hideTerminal()
      if (rest[0]) {
        this.openTerminal(rest[0].id)
      }
    }
    this.report(session.call("terminal.close", { threadId, terminalId: id, deleteHistory: true }))
  }

  private terminalKey(terminal: Terminal, key: Key): boolean {
    if (matchesShortcut(key, "ctrl+t")) {
      this.hideTerminal()
    } else if (matchesShortcut(key, "ctrl+pagedown")) {
      this.stepTerminal(1)
    } else if (matchesShortcut(key, "ctrl+pageup")) {
      this.stepTerminal(-1)
    } else if (matchesShortcut(key, "alt+n")) {
      this.newTerminal()
    } else if (matchesShortcut(key, "shift+pageup")) {
      terminal.scroll(Math.max(1, this.room.rows - 2))
    } else if (matchesShortcut(key, "shift+pagedown")) {
      terminal.scroll(-Math.max(1, this.room.rows - 2))
    } else if (terminal.ended) {
      if (key.name === "enter") {
        this.hideTerminal()
        this.openTerminal(terminal.id, "", true)
      } else if (key.name === "escape") {
        this.endTerminal(terminal.id, terminal.threadId)
      }
    } else {
      return false
    }
    return true
  }

  // Models

  provider(id: string): Provider | null {
    for (const provider of this.session?.providers ?? []) {
      if (provider.id === id) {
        return provider
      }
    }
    return null
  }

  private usable(selection: unknown): Obj | null {
    if (!isObj(selection)) {
      return null
    }
    const provider = this.provider(str(selection, "instanceId"))
    if (provider === null || !provider.usable) {
      return null
    }
    return provider.models.some((model) => model.slug === str(selection, "model")) ? selection : null
  }

  private defaultModel(projectId: string): Obj {
    const session = this.session
    const project = session?.shell.projects.get(projectId)
    const known =
      this.usable(this.config.model) ??
      this.usable(get(project?.raw, "defaultModelSelection")) ??
      this.usable(get(session?.settings, "defaultModelSelection"))
    if (known !== null) {
      return known
    }
    for (const provider of session?.providers ?? []) {
      if (provider.usable) {
        const model = provider.models.find((item) => item.isDefault) ?? provider.models[0]
        if (model) {
          return { instanceId: provider.id, model: model.slug }
        }
      }
    }
    return {}
  }

  selection(): Obj {
    return this.draft !== null ? this.draft.model : obj(this.threadRaw(), "modelSelection")
  }

  model(): Model | null {
    const selection = this.selection()
    const provider = this.provider(str(selection, "instanceId"))
    return provider?.models.find((model) => model.slug === str(selection, "model")) ?? null
  }

  modelLabel(): string {
    const model = this.model()
    if (model === null) {
      return str(this.selection(), "model") || "No model"
    }
    // Two services of one provider can have the same model.
    const twin = this.provider(str(this.selection(), "instanceId"))?.models.some((other) => other !== model && other.name === model.name)
    return twin && model.from !== "" ? `${model.name} (${model.from})` : model.name
  }

  /** What one of the model's options is set to: a choice's id, or a boolean. */
  optionValue(descriptor: unknown): unknown {
    const id = str(descriptor, "id")
    for (const option of list(this.selection(), "options")) {
      if (str(option, "id") === id) {
        return get(option, "value")
      }
    }
    const current = get(descriptor, "currentValue")
    if (current !== undefined) {
      return current
    }
    for (const option of list(descriptor, "options")) {
      if (bool(option, "isDefault")) {
        return str(option, "id")
      }
    }
    return undefined
  }

  /** The option that says how hard the model thinks, or the first with choices. */
  effort(): unknown {
    const selects = (this.model()?.options ?? []).filter(
      (option) => str(option, "type") === "select" && str(option, "role") !== "mode",
    )
    return (
      selects.find((option) => str(option, "role") === "reasoning") ??
      selects.find((option) => /effort|reason|think/i.test(str(option, "id"))) ??
      selects[0] ??
      null
    )
  }

  optionLabel(descriptor: unknown): string {
    const value = this.optionValue(descriptor)
    for (const option of list(descriptor, "options")) {
      if (str(option, "id") === value) {
        return str(option, "label")
      }
    }
    return typeof value === "boolean" ? (value ? "On" : "Off") : ""
  }

  private setModel(selection: Obj): void {
    this.config.model = selection
    saveConfig(this.config)
    if (this.draft !== null) {
      this.draft.model = selection
    } else if (this.thread !== null && this.session !== null) {
      this.report(
        this.session.command("thread.model-selection.set", this.thread.id, {
          modelSelection: selection,
        }),
      )
    }
  }

  private setOption(id: string, value: unknown): void {
    const selection = this.selection()
    const options: unknown[] = []
    for (const option of list(selection, "options")) {
      if (str(option, "id") !== id) {
        options.push(option)
      }
    }
    options.push({ id, value })
    this.setModel({ ...selection, options })
  }

  runtimeMode(): string {
    return this.draft !== null ? this.draft.runtimeMode : str(this.threadRaw(), "runtimeMode")
  }

  planning(): boolean {
    const mode = this.draft !== null ? this.draft.interactionMode : str(this.threadRaw(), "interactionMode")
    return mode === "plan"
  }

  private setMode(mode: string): void {
    if (this.draft !== null) {
      this.draft.runtimeMode = mode
    } else if (this.thread !== null && this.session !== null) {
      this.report(
        this.session.command("thread.runtime-mode.set", this.thread.id, { runtimeMode: mode }),
      )
    }
  }

  setPlanning(on: boolean): void {
    const interactionMode = on ? "plan" : "default"
    if (this.draft !== null) {
      this.draft.interactionMode = interactionMode
    } else if (this.thread !== null && this.session !== null) {
      this.report(
        this.session.command("thread.interaction-mode.set", this.thread.id, { interactionMode }),
      )
    }
  }

  // The composer

  private draftKey(): string {
    return this.thread?.id ?? ""
  }

  text(): string {
    return this.drafts.get(this.draftKey()) ?? ""
  }

  /** The composer changed by typing. */
  typed(text: string): void {
    this.unpick()
    this.drafts.set(this.draftKey(), text)
    this.recall = -1
    this.complete(text)
  }

  /** Replaces what the composer holds and puts its cursor at the end. */
  setText(text: string): void {
    this.drafts.set(this.draftKey(), text)
    this.editor.load(text)
    this.closeCompletions()
  }

  files(): Attached[] {
    return this.attached.get(this.draftKey()) ?? []
  }

  private clearDraft(): void {
    this.setText("")
    this.attached.delete(this.draftKey())
  }

  detach(at: number): void {
    this.attached.set(
      this.draftKey(),
      this.files().filter((_file, index) => index !== at),
    )
  }

  /** Adds what a paste held to the draft it was pasted in, which may no longer be on screen. */
  private take(key: string, clip: Clip): void {
    const files = [...(this.attached.get(key) ?? [])]
    let problem = clip.problem
    for (const file of clip.files) {
      if (files.length >= MOST_FILES) {
        problem = `T3 Code takes ${MOST_FILES} files with one message.`
        break
      }
      // Every pasted picture is called image.png, and the agent should be able to tell them apart.
      let name = file.name
      for (let count = 2; files.some((other) => other.name === name); count++) {
        const dot = file.name.lastIndexOf(".")
        name = dot > 0 ? `${file.name.slice(0, dot)}-${count}${file.name.slice(dot)}` : `${file.name}-${count}`
      }
      const added = { ...file, name }
      files.push(added)
      if (added.image) {
        swatchesOf(added.bytes).then(
          (swatches) => {
            added.swatches = swatches
            this.deps.redraw()
          },
          () => {},
        )
      }
    }
    this.attached.set(key, files)
    if (clip.text !== "" && key === this.draftKey()) {
      this.editor.insert(clip.text)
    }
    if (problem !== "") {
      this.say(problem, true)
    }
  }

  /** Attaches the files whose paths a terminal pasted, as it does when they are dropped on it. False when it is text. */
  private drop(pasted: string): boolean {
    const clip = droppedFiles(pasted)
    if (clip === null) {
      return false
    }
    const key = this.draftKey()
    const before = this.files().length
    this.take(key, clip)
    const files = this.files().slice(before)
    this.dropped = { key, files, text: pasted }
    if (clip.problem === "" && files.length === clip.files.length && files.some((file) => !file.image)) {
      // It could have been a path that was copied, to be written about.
      this.say(`Press ctrl+z for ${files.length === 1 ? "its path" : "their paths"} instead.`)
    }
    return true
  }

  /** Writes the paths of the files that were just dropped, in place of the files. */
  private undrop(): boolean {
    const dropped = this.dropped
    this.dropped = null
    if (dropped === null || dropped.key !== this.draftKey() || !this.files().some((file) => dropped.files.includes(file))) {
      return false
    }
    this.attached.set(
      dropped.key,
      this.files().filter((file) => !dropped.files.includes(file)),
    )
    this.toast = null
    this.editor.insert(dropped.text.trimEnd())
    return true
  }

  /**
   * Some terminals, such as the one in VS Code and older Windows consoles, type the path of a dropped
   * file rather than paste it. It comes faster than anyone types, and is a file's path from end to end.
   */
  private followTyped(key: Key): void {
    const now = Date.now()
    const { from } = this.editor.range()
    const last = this.burst
    const goes = last !== null && now - last.at < BURST_MS && from === last.from + last.text.length
    const burst = { from: goes ? last.from : from, text: (goes ? last.text : "") + key.text, at: now }
    this.burst = burst
    if (this.burstTimer !== null) {
      clearTimeout(this.burstTimer)
      this.burstTimer = null
    }
    if (burst.text.length < 4 || !/^(?:["'/~]|file:|[A-Za-z]:)/.test(burst.text)) {
      return
    }
    const draft = this.draftKey()
    this.burstTimer = setTimeout(() => {
      this.burstTimer = null
      const to = burst.from + burst.text.length
      if (this.burst !== burst || draft !== this.draftKey() || this.text().slice(burst.from, to) !== burst.text || !this.drop(burst.text)) {
        return
      }
      this.editor.select(burst.from, to)
      this.editor.insert("")
      this.deps.redraw()
    }, BURST_MS)
  }

  /** Reads the clipboard itself, for what a terminal cannot paste: images and files. */
  pasteClipboard(): void {
    const key = this.draftKey()
    this.reading++
    const read = this.deps.clipboard ?? readClipboard
    read().then(
      (clip) => {
        this.reading--
        this.take(key, clip)
        if (clip.files.length === 0 && clip.text === "" && clip.problem === "") {
          this.say("The clipboard is empty.")
        }
        this.deps.redraw()
      },
      (error: unknown) => {
        this.reading--
        this.say(messageOf(error), true)
      },
    )
  }

  private closeCompletions(): void {
    this.completions = []
    this.completionAt = 0
    this.completionFor = ""
    if (this.completionTimer !== null) {
      clearTimeout(this.completionTimer)
      this.completionTimer = null
    }
  }

  /** Offers what the end of the draft could be: a command, a skill, or a file. */
  private complete(text: string): void {
    this.closeCompletions()
    if (this.shelling()) {
      return
    }
    const command = /^\/(\S*)$/.exec(text)
    const skill = /(?:^|\s)\$([\w:-]*)$/.exec(text)
    const file = /(?:^|\s)@(\S*)$/.exec(text)
    if (command !== null) {
      this.completions = this.rank(command[1] ?? "", [...this.localCommands(), ...this.agentCommands("/", text)])
    } else if (skill !== null) {
      this.completions = this.rank(skill[1] ?? "", this.agentCommands("$", text))
    } else if (file !== null) {
      this.completeFile(text, file[1] ?? "")
    }
  }

  private rank(query: string, all: Completion[]): Completion[] {
    const found: { item: Completion; score: number }[] = []
    for (const item of all) {
      const value = score(query, item.label.slice(1))
      if (value >= 0) {
        found.push({ item, score: value })
      }
    }
    if (query !== "") {
      found.sort((left, right) => right.score - left.score)
    }
    return found.map((entry) => entry.item)
  }

  private localCommands(): Completion[] {
    const make = (label: string, detail: string, run: () => void): Completion => ({ label, detail, text: "", run })
    const out = [
      make("/new", "Start a new thread", () => this.newThread("")),
      make("/editor", "Open the folder in your editor", () => this.aside.openEditor()),
      make("/model", "Change the model", () => this.pickModel()),
      make("/permissions", "Change what the agent may do", () => this.pickMode()),
      make("/plan", "Plan before building", () => this.setPlanning(true)),
      make("/build", "Leave plan mode", () => this.setPlanning(false)),
      make("/usage", "Show cost, tokens and limits", () => this.usage.show()),
      make("/settings", "Change how t3tui looks and works", () => this.pickSettings()),
    ]
    if (this.thread !== null) {
      out.push(
        make("/diff", "Show what changed", () => this.showDiff("thread")),
        make("/side", "Start a side chat", () => this.sideChat()),
        make("/fork", "Fork this thread from a message", () => this.pickFork()),
        make("/terminal", "Open a terminal", () => this.toggleTerminal()),
        make("/git", "Commit, push, or switch branch", () => this.aside.pickGit()),
        make("/rename", "Rename this thread", () => this.rename()),
        make("/move", "Move this thread to another project", () => this.pickMove(this.thread?.id ?? "")),
        make("/settle", "Settle this thread", () => this.toggleSettled(this.thread?.id ?? "")),
        make("/copy", "Copy the last reply", () => this.copyReply()),
      )
    }
    return out
  }

  private agentCommands(mark: string, text: string): Completion[] {
    const provider = this.provider(str(this.selection(), "instanceId"))
    const before = text.slice(0, text.lastIndexOf(mark))
    const local = new Set(["/new", "/model", "/permissions", "/plan", "/build", "/diff", "/rename", "/settle", "/copy", "/editor", "/side", "/fork", "/terminal", "/git", "/usage", "/settings", "/move"])
    const out: Completion[] = []
    for (const command of provider?.commands ?? []) {
      if (command.name.startsWith(mark) && !local.has(command.name)) {
        out.push({ label: command.name, detail: command.detail, text: `${before}${command.name} `, run: null })
      }
    }
    return out
  }

  private completeFile(text: string, query: string): void {
    const session = this.session
    const cwd = this.folder()
    if (session === null || cwd === "") {
      return
    }
    this.completionFor = text
    this.completionTimer = setTimeout(() => {
      this.completionTimer = null
      session.searchFiles(cwd, query).then(
        (found) => {
          // The draft may have moved on while the server looked.
          if (this.completionFor !== text || this.text() !== text) {
            return
          }
          const before = text.slice(0, text.length - query.length - 1)
          this.completions = found.map((entry) => ({
            label: entry.folder ? `${entry.path}/` : entry.path,
            detail: "",
            text: `${before}${mention(entry.path)} `,
            run: null,
          }))
          this.completionAt = 0
          this.deps.redraw()
        },
        () => {},
      )
    }, 100)
  }

  acceptCompletion(at: number): void {
    const chosen = this.completions[at]
    if (!chosen) {
      return
    }
    if (chosen.run !== null) {
      this.setText("")
      chosen.run()
    } else {
      this.setText(chosen.text)
    }
  }

  submit(queue: boolean): void {
    const session = this.session
    const text = this.text().trim()
    if (session === null) {
      return
    }
    if (this.reading > 0) {
      this.say("Still reading the clipboard.")
      return
    }
    const files = this.files()
    if (text === "" && files.length === 0) {
      if (!queue && this.planReady() !== null) {
        this.implementPlan()
      }
      return
    }
    for (const command of this.localCommands()) {
      if (command.label === text) {
        this.setText("")
        command.run?.()
        return
      }
    }
    if (session.phase !== "online") {
      this.say("Not connected. Your message is still here.", true)
      return
    }
    if (this.readOnly()) {
      this.say("This agent is run by its provider, and takes no messages.")
      return
    }
    if (this.shelling()) {
      this.runShell()
      return
    }
    this.anchor = null
    if (this.draft !== null) {
      this.launch(this.draft, text, files)
      return
    }
    const thread = this.thread
    if (thread === null) {
      return
    }
    this.unused.delete(thread.id)
    const running = thread.activeRun() !== null
    const entry = { threadId: thread.id, text, queued: queue && running }
    this.sending.push(entry)
    this.clearDraft()
    session.send(thread.id, text, queue && running, files).then(
      () => this.sent(entry),
      (error: unknown) => {
        this.sent(entry)
        this.restore(entry.threadId, text, files)
        this.say(messageOf(error), true)
      },
    )
  }

  private sent(entry: { threadId: string; text: string; queued: boolean }): void {
    this.sending = this.sending.filter((item) => item !== entry)
    this.deps.redraw()
  }

  /** Puts a message that did not go out back in the composer, over nothing written since. */
  private restore(key: string, text: string, files: Attached[] = []): void {
    const since = this.drafts.get(key) ?? ""
    this.drafts.set(key, since === "" ? text : text === "" ? since : `${text}\n${since}`)
    this.attached.set(key, [...files, ...(this.attached.get(key) ?? [])])
    if (key === this.draftKey()) {
      this.editor.load(this.text())
    }
  }

  private launch(draft: Draft, text: string, files: Attached[]): void {
    const session = this.session
    if (session === null || this.sending.length > 0) {
      return
    }
    if (draft.projectId === "") {
      this.pickProject()
      return
    }
    if (str(draft.model, "instanceId") === "") {
      this.say("No provider on this server is ready to use.", true)
      return
    }
    const entry = { threadId: "", text, queued: false }
    this.sending.push(entry)
    this.clearDraft()
    session.launch({ ...draft, text, files }).then(
      (id) => {
        this.sent(entry)
        if (this.session === session && this.draft === draft) {
          this.openThread(id)
        }
      },
      (error: unknown) => {
        this.sent(entry)
        this.restore("", text, files)
        this.say(messageOf(error), true)
      },
    )
  }

  private browseHistory(by: number): boolean {
    const prompts = this.thread?.prompts() ?? []
    if (prompts.length === 0) {
      return false
    }
    if (this.recall < 0) {
      if (by > 0) {
        return false
      }
      this.recalled = this.text()
      this.recall = prompts.length
    }
    const next = this.recall + by
    if (next < 0) {
      return true
    }
    if (next >= prompts.length) {
      this.setText(this.recalled)
      this.recall = -1
      return true
    }
    this.setText(prompts[next] ?? "")
    this.recall = next
    return true
  }

  // Plans

  /** The plan the thread ended on, while it waits for a decision. */
  planReady(): Item | null {
    const thread = this.thread
    if (thread === null || !thread.loaded || thread.activeRun() !== null || !this.planning()) {
      return null
    }
    for (let index = thread.items.length - 1; index >= 0; index--) {
      const item = thread.items[index]
      if (item?.type === "proposed_plan") {
        return item
      }
      if (item?.type === "user_message") {
        return null
      }
    }
    return null
  }

  implementPlan(): void {
    const plan = this.planReady()
    const thread = this.thread
    const session = this.session
    if (plan === null || thread === null || session === null) {
      return
    }
    const text = `${PLAN_PREFIX}${str(plan.raw, "markdown").trim()}`
    this.anchor = null
    this.report(
      session
        .command("thread.interaction-mode.set", thread.id, { interactionMode: "default" })
        .then(() => session.send(thread.id, text, false, [])),
    )
  }

  // Requests

  questions(): Question[] {
    const pending = this.thread?.pendingRequest() ?? null
    const out: Question[] = []
    for (const item of list(pending?.item.raw, "questions")) {
      const options: { label: string; detail: string; value: string }[] = []
      for (const option of list(item, "options")) {
        const label = str(option, "label")
        options.push({ label, detail: str(option, "description"), value: str(option, "value") || label })
      }
      out.push({
        id: str(item, "id"),
        header: str(item, "header"),
        text: str(item, "question"),
        options,
        multi: bool(item, "multiSelect"),
        custom: get(item, "allowCustomAnswer") !== false,
        required: get(item, "required") !== false,
      })
    }
    return out
  }

  decisions(): { id: string; label: string; warning: string }[] {
    const pending = this.thread?.pendingRequest() ?? null
    const out: { id: string; label: string; warning: string }[] = []
    for (const option of list(pending?.item.raw, "options")) {
      out.push({ id: str(option, "decision"), label: str(option, "label"), warning: str(option, "warning") })
    }
    return out.length > 0
      ? out
      : [
          { id: "accept", label: "Allow once", warning: "" },
          { id: "acceptForSession", label: "Allow for this session", warning: "" },
          { id: "decline", label: "Decline", warning: "" },
        ]
  }

  decide(at: number): void {
    const panel = this.panel
    const choice = this.decisions()[at]
    if (panel === null || !choice || panel.sending) {
      return
    }
    this.respond(panel, { decision: choice.id })
  }

  private respond(panel: Panel, fields: Obj): void {
    const thread = this.thread
    if (thread === null || this.session === null) {
      return
    }
    panel.sending = true
    this.session.command("runtime-request.respond", thread.id, { requestId: panel.requestId, ...fields }).catch(
      (error: unknown) => {
        panel.sending = false
        this.say(messageOf(error), true)
      },
    )
  }

  /** Picks an option of the question on screen, and answers it unless it takes several. */
  pickOption(at: number): void {
    const panel = this.panel
    const question = this.questions()[panel?.step ?? 0]
    const option = question?.options[at]
    if (panel === null || !question || !option || panel.sending) {
      return
    }
    panel.at = at
    if (!question.multi) {
      this.answer(option.value)
      return
    }
    if (!panel.picked.delete(option.value)) {
      panel.picked.add(option.value)
    }
  }

  /** Answers with what is typed, checked, or under the keys. */
  answerCurrent(): void {
    const panel = this.panel
    const question = this.questions()[panel?.step ?? 0]
    if (panel === null || !question || panel.sending) {
      return
    }
    const custom = panel.custom.trim()
    if (custom !== "" && question.custom) {
      this.answer(custom)
      return
    }
    if (question.multi) {
      const picked: string[] = []
      for (const option of question.options) {
        if (panel.picked.has(option.value)) {
          picked.push(option.value)
        }
      }
      if (picked.length > 0) {
        this.answer(picked)
      } else if (!question.required) {
        this.answer(null)
      } else {
        this.say("Pick at least one with Space, or type an answer.")
      }
      return
    }
    const option = question.options[panel.at]
    if (option) {
      this.answer(option.value)
    } else if (!question.required) {
      this.answer(null)
    }
  }

  private answer(value: unknown): void {
    const panel = this.panel
    const questions = this.questions()
    const question = questions[panel?.step ?? 0]
    if (panel === null || !question) {
      return
    }
    if (value === null) {
      delete panel.answers[question.id]
    } else {
      panel.answers[question.id] = value
    }
    panel.picked.clear()
    panel.custom = ""
    panel.at = 0
    if (panel.step + 1 < questions.length) {
      panel.step++
      return
    }
    this.respond(panel, { answers: panel.answers })
  }

  // Overlays

  openPicker(title: string, placeholder: string, all: () => Choice[], submit: ((text: string) => void) | null = null, editor: Editor | null = null): void {
    const picker: Picker = { title, placeholder, query: "", at: 0, choices: all, submit, editor }
    const choices = all()
    const current = choices.findIndex((choice) => choice.current)
    picker.at = Math.max(0, current)
    this.picker = picker
    this.closeCompletions()
    this.deps.redraw()
  }

  /** What an open picker lists now: all of it in order, or what matches with the best first. */
  picked(): Choice[] {
    const picker = this.picker
    if (picker === null) {
      return []
    }
    const all = picker.choices()
    if (picker.query.trim() === "") {
      return all
    }
    const found: { choice: Choice; score: number }[] = []
    for (const choice of all) {
      const label = score(picker.query, choice.label)
      const value = label >= 0 ? label + 60 : score(picker.query, `${choice.label} ${choice.detail}`)
      if (value >= 0) {
        found.push({ choice, score: value })
      }
    }
    found.sort((left, right) => right.score - left.score)
    const rest = all.filter((choice) => choice.stays === true)
    return [...found.map((entry) => entry.choice).filter((choice) => choice.stays !== true), ...rest]
  }

  choose(at: number): void {
    const picker = this.picker
    const choice = this.picked()[at]
    if (picker === null) {
      return
    }
    const typed = (picker.editor?.value ?? picker.query).trim()
    if (choice) {
      if (choice.keeps !== true) {
        this.picker = null
      }
      choice.run()
    } else if (picker.submit !== null && typed !== "") {
      this.picker = null
      picker.submit(typed)
    }
    this.deps.redraw()
  }

  /** Starts t3tui again where it was: the same thread, with everything that was written and not sent. */
  restart(): void {
    if (this.deps.restart === undefined) {
      return
    }
    if (this.sending.length > 0 || this.reading > 0) {
      this.say("Still sending. Try again in a moment.")
      return
    }
    const files: Obj = {}
    for (const [key, attached] of this.attached) {
      files[key] = attached.map((file) => ({ name: file.name, mime: file.mime, image: file.image, data: file.bytes.toString("base64") }))
    }
    const texts: Obj = {}
    for (const [key, text] of this.drafts) {
      if (text !== "") {
        texts[key] = text
      }
    }
    this.deps.restart({
      server: this.session?.server.id ?? "",
      thread: this.thread?.id ?? "",
      terminal: this.terminal?.id ?? "",
      draft: this.draft === null ? null : { ...this.draft },
      unused: [...this.unused],
      texts,
      files,
    })
  }

  /** Goes on where the t3tui before this one was left by `restart`. */
  resume(left: Obj): void {
    const texts = obj(left, "texts")
    for (const key of Object.keys(texts)) {
      this.drafts.set(key, str(texts, key))
    }
    const files = obj(left, "files")
    for (const key of Object.keys(files)) {
      this.attached.set(
        key,
        list(files, key).map((file) => ({ name: str(file, "name"), mime: str(file, "mime"), image: bool(file, "image"), bytes: Buffer.from(str(file, "data"), "base64") })),
      )
    }
    for (const id of list(left, "unused")) {
      if (typeof id === "string") {
        this.unused.add(id)
      }
    }
    const draft = get(left, "draft")
    if (isObj(draft)) {
      this.draft = {
        projectId: str(draft, "projectId"),
        worktree: bool(draft, "worktree"),
        model: obj(draft, "model"),
        runtimeMode: str(draft, "runtimeMode"),
        interactionMode: str(draft, "interactionMode"),
      }
    } else {
      this.resuming = { thread: str(left, "thread"), terminal: str(left, "terminal") }
    }
    this.editor.load(this.text())
    this.deps.redraw()
  }

  /** What the text at the end of the last row is for: a restart, or the command that updates. */
  pressUpdate(): void {
    if (this.updates?.state === "restart") {
      this.restart()
    } else {
      this.deps.copy("t3tui update")
      this.say("Copied: t3tui update. Run it in another terminal.")
    }
  }

  pickSettings(): void {
    const setting = (label: string, on: boolean, run: () => void): Choice => ({ label, detail: "", end: on ? "On" : "Off", current: false, keeps: true, run })
    this.openPicker("Settings", "Search settings", () => [
      setting("Quote and copy buttons above selected text", this.config.popup, () => {
        this.config.popup = !this.config.popup
        saveConfig(this.config)
      }),
      setting("Descriptions of buttons the mouse rests on", this.config.tips, () => {
        this.config.tips = !this.config.tips
        saveConfig(this.config)
      }),
      setting("Install updates automatically", this.config.autoUpdate, () => {
        this.config.autoUpdate = !this.config.autoUpdate
        saveConfig(this.config)
        void this.updates?.install()
      }),
      setting("Notice when the mouse does not work", this.config.mouseNotice, () => {
        this.config.mouseNotice = !this.config.mouseNotice
        saveConfig(this.config)
      }),
      setting("Fold tool calls into one line", this.config.fold, () => this.toggleFolding()),
      setting("Sidebar", this.config.sidebar, () => {
        this.config.sidebar = !this.config.sidebar
        this.sidebarFocus = false
        saveConfig(this.config)
      }),
      setting("Panel at the right", this.config.aside, () => {
        this.config.aside = !this.config.aside
        this.aside.focus = false
        saveConfig(this.config)
      }),
    ])
  }

  private command(label: string, end: string, run: () => void): Choice {
    return { label, detail: "", end, current: false, run }
  }

  openPalette(): void {
    this.openPicker("", "Search threads and commands", () => {
      const out: Choice[] = []
      const now = Date.now()
      const shell = this.session?.shell
      for (const section of ["pinned", "active", "working", "snoozed", "settled"] as const) {
        for (const row of shell?.section(section, now) ?? []) {
          out.push({
            label: clean(row.title),
            detail: this.projectName(row.projectId),
            end: section === "pinned" || section === "active" ? "" : section,
            current: false,
            run: () => this.openThread(row.id),
          })
        }
      }
      const commands = this.commands()
      // With nothing typed, the few newest threads leave the commands in reach.
      return this.picker?.query.trim() === "" || this.picker === null
        ? [...out.slice(0, 6), ...commands]
        : [...out, ...commands]
    })
  }

  private commands(): Choice[] {
    const out: Choice[] = [this.command("New thread", "ctrl+n", () => this.newThread(""))]
    const thread = this.thread
    const parent = this.parent()
    if (parent !== "") {
      out.unshift(this.command(`Back to ${clean(this.titleOf(parent)) || "the main thread"}`, "alt+u", () => this.openThread(parent)))
    }
    if (this.session !== null && this.session.shell.projects.size > 1) {
      out.push(this.command("New thread in…", "", () => this.pickProject()))
    }
    out.push(
      this.command("Change model", "ctrl+l", () => this.pickModel()),
      this.command("Change model options", "alt+e", () => this.pickOptions()),
      this.command("Change permissions", "alt+p", () => this.pickMode()),
      this.command(this.planning() ? "Leave plan mode" : "Plan mode", "shift+tab", () => this.setPlanning(!this.planning())),
    )
    if (thread !== null) {
      const row = this.row()
      if (this.planReady() !== null) {
        out.push(this.command("Implement the plan", "", () => this.implementPlan()))
      }
      if (this.busy()) {
        out.push(this.command("Stop the agent", "esc esc", () => this.stop()))
      }
      if (thread.queued().length > 0) {
        out.push(this.command("Queued messages", "alt+q", () => this.pickQueued()))
      }
      if (this.panel?.kind === "input") {
        out.push(this.command("Dismiss the question", "", () => this.dismissQuestion()))
      }
      out.push(
        this.command("Changes in this thread", "ctrl+g", () => this.showDiff("thread")),
        this.command("Changes in the last turn", "", () => this.showDiff("turn")),
        this.command("New side chat", "", () => this.sideChat()),
        this.command("Fork from a message…", "", () => this.pickFork()),
        this.command("Terminal", "ctrl+t", () => this.toggleTerminal()),
        this.command("New terminal", "", () => this.newTerminal()),
        this.command("Copy the last reply", "", () => this.copyReply()),
        this.command("Copy your last message", "", () => this.copyPrompt()),
        this.command("Rename thread", "", () => this.rename()),
        this.command(row?.section(Date.now()) === "settled" ? "Unsettle thread" : "Settle thread", "ctrl+s", () => this.toggleSettled(thread.id)),
        this.command(row?.section(Date.now()) === "snoozed" ? "Wake thread" : "Snooze thread…", "", () => this.pickSnooze(thread.id)),
        this.command(str(row?.raw, "pinnedAt") === "" ? "Pin thread" : "Unpin thread", "", () => this.togglePinned(thread.id)),
        ...(this.canMove(thread.id) ? [this.command("Move to project…", "", () => this.pickMove(thread.id))] : []),
        this.command("Archive thread", "", () => this.archive(thread.id)),
      )
    }
    out.push(
      this.command(this.config.fold ? "Always show every tool call" : "Fold tool calls into one line", "", () => this.toggleFolding()),
      this.command(this.details ? "Hide details of work" : "Show details of work", "ctrl+o", () => this.toggleDetails()),
      this.command(`Open in ${editorName(this.aside.editor())}`, "alt+o", () => this.aside.openEditor()),
      this.command("Open in another editor…", "", () => this.aside.pickEditor()),
      this.command("Git…", "", () => this.aside.pickGit()),
      this.command("Uncommitted changes", "", () => this.showDiff("files")),
      this.command("Switch branch…", "", () => this.aside.pickBranch()),
      ...(thread === null ? [] : this.aside.scripts().map((script) => ({ ...this.command(`Run ${script.name}`, "", () => this.runScript(script.command)), detail: script.command }))),
      this.command("Usage", "alt+s", () => this.usage.show()),
      this.command("Toggle sidebar", "ctrl+b", () => this.toggleSidebar()),
      this.command("Toggle panel", "ctrl+r", () => this.toggleAside()),
      this.command(this.mouse ? "Select text with the mouse" : "Click and scroll with the mouse", "", () => this.toggleMouse()),
      this.command("Settings…", "", () => this.pickSettings()),
      this.command("Add project…", "", () => this.addProject()),
      this.command("Switch server…", "", () => this.pickServer()),
      this.command("Keyboard shortcuts", "f1", () => {
        this.help = true
        this.helpTop = 0
      }),
      ...(this.deps.restart === undefined ? [] : [this.command("Restart t3tui", "", () => this.restart())]),
      this.command("Quit", "ctrl+c ctrl+c", () => this.deps.quit()),
    )
    return out
  }

  pickModel(): void {
    this.openPicker("Model", "Search models", () => {
      const out: Choice[] = []
      const selection = this.selection()
      for (const provider of this.session?.providers ?? []) {
        for (const model of provider.usable ? provider.models : []) {
          const current = provider.id === str(selection, "instanceId") && model.slug === str(selection, "model")
          out.push({
            label: model.name,
            detail: sourceOf(provider, model),
            end: "",
            current,
            run: () => {
              if (!current) {
                this.setModel({ instanceId: provider.id, model: model.slug })
              }
            },
          })
        }
      }
      return out
    })
  }

  pickOptions(): void {
    const options = this.model()?.options ?? []
    if (options.length === 0) {
      this.say(`${this.modelLabel()} has no options.`)
      return
    }
    const only = options[0]
    if (options.length === 1 && str(only, "type") === "select") {
      this.pickValue(only)
      return
    }
    this.openPicker("Model options", "Search options", () =>
      options.map((descriptor) => ({
        label: str(descriptor, "label"),
        detail: this.optionLabel(descriptor),
        end: "",
        current: false,
        run: () => {
          if (str(descriptor, "type") === "boolean") {
            this.setOption(str(descriptor, "id"), this.optionValue(descriptor) !== true)
          } else {
            this.pickValue(descriptor)
          }
        },
      })),
    )
  }

  /** The choices of one option. */
  pickValue(descriptor: unknown): void {
    this.openPicker(str(descriptor, "label"), "Search", () => {
      const value = this.optionValue(descriptor)
      return list(descriptor, "options").map((option) => ({
        label: str(option, "label"),
        detail: str(option, "description"),
        end: "",
        current: str(option, "id") === value,
        run: () => this.setOption(str(descriptor, "id"), str(option, "id")),
      }))
    })
  }

  pickEffort(): void {
    const effort = this.effort()
    if (effort === null) {
      this.pickOptions()
    } else {
      this.pickValue(effort)
    }
  }

  pickMode(): void {
    const provider = this.provider(str(this.selection(), "instanceId"))
    const offered = provider?.modes ?? []
    this.openPicker("Permissions", "Search", () =>
      MODES.filter((mode) => offered.length === 0 || offered.includes(mode.id)).map((mode) => ({
        label: mode.label,
        detail: mode.detail,
        end: "",
        current: mode.id === this.runtimeMode(),
        run: () => this.setMode(mode.id),
      })),
    )
  }

  pickProject(): void {
    if (this.session?.shell.projects.size === 0) {
      this.addProject()
      return
    }
    this.openPicker("Project", "Search projects", () => {
      const out: Choice[] = []
      for (const project of this.session?.shell.projects.values() ?? []) {
        out.push({
          label: project.title,
          detail: shortPath(project.root, "", this.remoteHome()),
          end: "",
          current: project.id === this.projectId(),
          run: () => this.newThread(project.id),
        })
      }
      out.sort((left, right) => (left.label.toLowerCase() < right.label.toLowerCase() ? -1 : 1))
      out.push({ label: "Add project…", detail: "", end: "", current: false, stays: true, run: () => this.addProject() })
      return out
    })
  }

  /** Opens the server's folders, to make a project of one. */
  addProject(): void {
    const session = this.session
    if (session === null) {
      return
    }
    const browser: Browser = new Browser({
      look: (folder) => session.browse(folder),
      repositories: (paths) => session.repositories(paths),
      places: this.places(),
      redraw: () => this.deps.redraw(),
      add: async (path, create) => {
        const known = this.projectAt(path)
        const id = known !== "" ? known : await session.addProject(path, create)
        // It may have been closed, or the server changed, while this one answered.
        if (this.browser === browser) {
          this.browser = null
          this.newThread(id)
        }
        if (known === "") {
          this.say(`Added ${baseName(path)}.`)
        }
      },
    })
    this.browser = browser
    this.closeCompletions()
    this.deps.redraw()
  }

  /** The project a folder already is, or "". */
  projectAt(path: string): string {
    for (const project of this.session?.shell.projects.values() ?? []) {
      if (trimmed(project.root) === trimmed(path)) {
        return project.id
      }
    }
    return ""
  }

  /** Where to look for a new project's folder: first where most of the others are. */
  private places(): Row[] {
    const counts = new Map<string, number>()
    for (const project of this.session?.shell.projects.values() ?? []) {
      const folder = above(project.root)
      // Not what tools keep for themselves, such as ~/.t3/scratch.
      if (rooted(folder) && !/[/\\]\./.test(folder)) {
        counts.set(folder, (counts.get(folder) ?? 0) + 1)
      }
    }
    const current = above(this.session?.shell.projects.get(this.projectId())?.root ?? "")
    const holding = [...counts].sort((left, right) => right[1] - left[1] || Number(right[0] === current) - Number(left[0] === current))
    const place = (path: string, detail: string): Row => ({ kind: "place", label: path, path, detail })
    const out = holding.slice(0, 8).map(([path, count]) => place(path, plural(count, "project")))
    const usual = str(this.session?.settings, "addProjectBaseDirectory")
    if (rooted(usual)) {
      const base = inside(usual)
      out.splice(0, out.length, place(base, "from T3 Code's settings"), ...out.filter((row) => row.path !== base))
    }
    for (const [path, detail] of [["~/", "home"], ["/", "everything"]] as const) {
      if (!out.some((row) => row.path === path)) {
        out.push(place(path, detail))
      }
    }
    return out
  }

  pickServer(): void {
    this.openPicker("Server", "Search servers", () => {
      const out: Choice[] = this.config.servers.map((server) => ({
        label: server.name,
        detail: server.ssh === "" ? server.base : `${server.ssh} (SSH)`,
        end: "",
        current: server.id === this.session?.server.id,
        run: () => this.useServer(server),
      }))
      out.push(this.command("Add server…", "", () => this.askServer("")))
      return out
    })
  }

  pickQueued(): void {
    const thread = this.thread
    const session = this.session
    if (thread === null || session === null) {
      return
    }
    if (thread.queued().length === 0) {
      this.say("No messages are queued.")
      return
    }
    this.openPicker("Queued messages", "Search", () =>
      thread.queued().map((item) => ({
        label: clean(item.text).replace(/\s+/g, " ") || "Message",
        detail: "",
        end: "",
        current: false,
        run: () => this.pickQueuedAction(item),
      })),
    )
  }

  private pickQueuedAction(item: Queued): void {
    const thread = this.thread
    const session = this.session
    if (thread === null || session === null) {
      return
    }
    const active = thread.activeRun()
    const text = item.text
    this.openPicker("Queued message", "Search", () => [
      active !== null
        ? this.command("Send now", "", () =>
            this.report(
              session.command("queued-message.promote-to-steer", thread.id, {
                queuedRunId: item.runId,
                targetRunId: str(active, "id"),
              }),
            ),
          )
        : this.command("Send the queue", "", () => this.report(session.command("queue.resume", thread.id))),
      this.command("Edit", "", () =>
        this.report(
          session.command("queued-run.cancel", thread.id, { runId: item.runId }).then(() => {
            this.restore(thread.id, text)
            this.deps.redraw()
          }),
        ),
      ),
      this.command("Remove", "", () =>
        this.report(session.command("queued-run.cancel", thread.id, { runId: item.runId })),
      ),
    ])
  }

  // Commands

  stop(): void {
    if (this.thread !== null && this.session !== null) {
      this.report(this.session.interrupt(this.thread))
    }
  }

  dismissQuestion(): void {
    if (this.thread !== null && this.session !== null && this.panel !== null) {
      this.report(
        this.session.command("thread.user-input.dismiss", this.thread.id, { requestId: this.panel.requestId }),
      )
    }
  }

  rename(id = this.thread?.id ?? ""): void {
    if (id === "") {
      return
    }
    const title = oneLine(clean(id === this.thread?.id ? this.threadTitle() : this.titleOf(id)))
    const editor = new Editor(() => {})
    editor.single = true
    editor.load(title)
    editor.select(0, title.length)
    if (this.sidebarShown && !this.usage.open && this.sidebarIds.includes(id)) {
      this.sidebarHeld = false
      this.renaming = { id, editor, x: 0 }
      this.deps.redraw()
      return
    }
    this.openPicker("Rename thread", "", () => [], (next) => this.retitle(id, next), editor)
  }

  private retitle(id: string, text: string): void {
    const session = this.session
    const title = oneLine(clean(text)).trim()
    const row = session?.shell.threads.get(id)
    if (!session || title === "" || title === (row?.title ?? "")) {
      return
    }
    const was = row?.raw["title"] ?? null
    if (row) {
      row.raw["title"] = title
    }
    this.report(
      session.command("thread.metadata.update", id, { title }).catch((error: unknown) => {
        if (row && row.raw["title"] === title) {
          row.raw["title"] = was
        }
        throw error
      }),
    )
  }

  /** Keeps the name that is being typed in the sidebar, as enter or a press anywhere else does. */
  saveName(): void {
    const renaming = this.renaming
    this.renaming = null
    if (renaming !== null) {
      this.retitle(renaming.id, renaming.editor.value)
    }
  }

  /** The keys while a name is changed in the sidebar: they all go there. */
  private renameKey(editor: Editor, key: Key): boolean {
    if (key.name === "escape") {
      this.renaming = null
    } else if (matchesShortcut(key, "ctrl+c")) {
      if (editor.value === "") {
        this.renaming = null
      }
      editor.load("")
    } else if ((key.name === "enter" && key.alone) || key.name === "tab") {
      this.saveName()
    } else if (key.name === "paste") {
      editor.insert(oneLine(key.text))
    } else if (matchesShortcut(key, "alt+a")) {
      editor.select(0, editor.value.length)
    } else if (key.name !== "enter" && key.name !== "newline" && key.name !== "up" && key.name !== "down") {
      editor.edit(key)
    }
    return true
  }

  toggleSettled(id: string): void {
    const session = this.session
    const row = session?.shell.threads.get(id)
    if (!session || !row) {
      return
    }
    if (row.section(Date.now()) === "settled") {
      this.report(session.command("thread.unsettle", id, { reason: "user" }))
      return
    }
    this.moveOn(row, session.command("thread.settle", id), "Settled.")
  }

  /** Moves on from a thread that leaves the list, to the next one there. */
  private moveOn(row: ThreadRow, done: Promise<unknown>, said: string): void {
    const rows = this.ordered()
    const at = rows.findIndex((item) => item.id === row.id)
    const next = rows[at + 1] ?? rows[at - 1]
    this.report(
      done.then(() => {
        if (this.thread?.id === row.id) {
          if (next) {
            this.openThread(next.id)
          } else {
            this.newThread(row.projectId)
          }
        }
        this.say(said)
      }),
    )
  }

  /** Puts a thread off until a time. It comes back by itself, or when something happens in it. */
  private snooze(id: string, to: Snooze): void {
    const row = this.session?.shell.threads.get(id)
    if (row && this.session !== null) {
      const when = to.detail === "" ? "until you wake it" : `until ${to.label.startsWith("In ") ? to.detail : `${to.label.toLowerCase()} ${to.detail}`}`
      this.moveOn(row, this.session.command("thread.snooze", id, { snoozedUntil: new Date(to.until).toISOString() }), `Snoozed ${when}.`)
    }
  }

  wake(id: string): void {
    if (this.session !== null) {
      this.report(this.session.command("thread.unsnooze", id, { reason: "user" }))
    }
  }

  /** Asks how long to put a thread off for, or takes it back. */
  pickSnooze(id: string): void {
    const row = this.session?.shell.threads.get(id)
    if (!row) {
      return
    }
    if (row.section(Date.now()) === "snoozed") {
      this.wake(id)
    } else if (!row.canSnooze()) {
      this.say("Answer its request first.")
    } else {
      this.openPicker("Snooze", "Until when", () =>
        snoozes(this.session?.settings, new Date()).map((to) => ({ label: to.label, detail: to.detail, end: "", current: false, run: () => this.snooze(id, to) })),
      )
    }
  }

  // Another project for a thread

  /** Whether a thread can go to another project: T3 Code's own rules, and a server that knows how. */
  private canMove(id: string): boolean {
    return this.session?.moves === true && this.session.shell.threads.get(id)?.canMove() === true
  }

  /** Asks which project a thread goes to. */
  pickMove(id: string): void {
    const session = this.session
    const row = session?.shell.threads.get(id)
    if (session === null || !row) {
      return
    }
    if (!this.canMove(id)) {
      this.say(session.moves ? "This thread cannot go to another project." : "Update T3 Code on the server to move threads between projects.")
      return
    }
    this.openPicker("Move to project · its files stay where they are", "Search projects", () => {
      const out: Choice[] = []
      for (const project of session.shell.projects.values()) {
        if (project.id !== row.projectId && project.root !== session.scratch) {
          out.push({
            label: project.title,
            detail: shortPath(project.root, "", this.remoteHome()),
            end: "",
            current: false,
            run: () => this.move(row, project.id, project.title),
          })
        }
      }
      out.sort((left, right) => (left.label.toLowerCase() < right.label.toLowerCase() ? -1 : 1))
      if (session.scratch !== "" && session.shell.projects.get(row.projectId)?.root !== session.scratch) {
        out.push({ label: "No project", detail: "An empty folder of its own", end: "", current: false, run: () => this.move(row, "", "No project") })
      }
      return out
    })
  }

  private move(row: ThreadRow, projectId: string, name: string): void {
    const session = this.session
    if (session === null) {
      return
    }
    const home = this.remoteHome()
    const own = str(row.raw, "worktreePath")
    this.say(`Moving to ${name}.`)
    this.report(
      session.move(row.id, projectId).then((folder) => {
        this.say(own === "" ? `Moved to ${name}. The agent works in ${shortPath(folder, "", home)} from now on.` : `Moved to ${name}. Its files are still in ${shortPath(own, "", home)}.`)
        this.deps.redraw()
      }),
    )
  }

  // The menu of a thread in the sidebar

  menuSnooze(id: string, x: number, y: number): void {
    const actions = snoozes(this.session?.settings, new Date()).map((to) => ({ short: "", label: to.label, key: to.detail, run: () => this.snooze(id, to) }))
    this.menu = { x, y, at: -1, actions }
  }

  private threadMenu(id: string, x: number, y: number): void {
    const row = this.session?.shell.threads.get(id)
    if (!row) {
      return
    }
    const actions: Action[] = []
    const add = (label: string, run: () => void) => actions.push({ short: "", label, key: "", run })
    const section = row.section(Date.now())
    if (id !== this.thread?.id) {
      add("Open", () => this.openThread(id))
    }
    add(section === "settled" ? "Unsettle" : "Settle", () => this.toggleSettled(id))
    if (section === "snoozed") {
      add("Wake", () => this.wake(id))
    } else if (section !== "settled" && row.canSnooze()) {
      add("Snooze…", () => this.menuSnooze(id, x, y))
    }
    add(str(row.raw, "pinnedAt") === "" ? "Pin" : "Unpin", () => this.togglePinned(id))
    // The one on screen would be read again at once.
    if (id !== this.thread?.id && row.attention() === "idle" && str(row.raw, "latestRunCompletedAt") !== "") {
      add("Mark unread", () => {
        if (this.session !== null) {
          this.report(this.session.command("thread.mark-unread", id))
        }
      })
    }
    add("Rename…", () => this.rename(id))
    if (this.canMove(id)) {
      add("Move to project…", () => this.pickMove(id))
    }
    add(`New thread in ${this.projectName(row.projectId)}`, () => this.newThread(row.projectId))
    add("Archive", () => this.archive(id))
    this.menu = { x, y, at: -1, actions }
  }

  togglePinned(id: string): void {
    const row = this.session?.shell.threads.get(id)
    if (row && this.session !== null) {
      const pinned = str(row.raw, "pinnedAt") !== ""
      // On top of the others, as T3 Code does it.
      const first = this.session.shell.section("pinned", Date.now())[0]?.place("pinned") ?? ""
      const place = placeBetween("", first)
      this.report(this.session.command(pinned ? "thread.unpin" : "thread.pin", id, pinned || place === "" ? {} : { orderKey: place }))
    }
  }

  archive(id: string): void {
    const session = this.session
    if (session === null) {
      return
    }
    this.report(
      session.command("thread.archive", id).then(() => {
        if (this.thread?.id === id) {
          this.newThread("")
        }
        this.say("Archived.")
      }),
    )
  }

  copyReply(): void {
    const items = this.thread?.items ?? []
    for (let index = items.length - 1; index >= 0; index--) {
      const item = items[index]
      if (item?.type === "assistant_message" || item?.type === "proposed_plan") {
        this.deps.copy(str(item.raw, item.type === "proposed_plan" ? "markdown" : "text"))
        this.say("Copied the last reply.")
        return
      }
    }
    this.say("There is no reply to copy.")
  }

  // What a message offers

  private put(text: string, said: string): void {
    const before = this.text()
    this.setText(before.trim() === "" ? text : `${before.trimEnd()}\n\n${text}`)
    this.sidebarFocus = false
    this.aside.focus = false
    this.say(said)
  }

  private quote(text: string): void {
    const lines = text.trim().split("\n").map((line) => (line === "" ? ">" : `> ${line}`))
    this.put(`${lines.join("\n")}\n\n`, "Quoted in your message.")
  }

  /** How this thread can be forked from a message. One that belongs to another cannot. */
  private forks(item: Item): "" | "after" | "before" {
    return this.thread === null || this.parent() !== "" ? "" : forks(this.thread, item)
  }

  /** Starts a thread with what this one held up to a message. One of the person's own is left out, and is its draft. */
  fork(item: Item): void {
    const session = this.session
    const thread = this.thread
    if (session === null || thread === null || this.forking) {
      return
    }
    if (session.phase !== "online") {
      this.say("Not connected.", true)
      return
    }
    this.forking = true
    this.say("Forking the thread.")
    const work = this.forks(item) === "before" ? this.forkOwn(session, thread, item.id) : this.forkReply(session, thread, item)
    work.then(
      () => {
        this.forking = false
        this.deps.redraw()
      },
      (error: unknown) => {
        this.forking = false
        this.say(messageOf(error), true)
      },
    )
  }

  private async forkReply(session: Session, thread: ThreadModel, item: Item): Promise<void> {
    const id = await session.fork(forkAfter(thread, item), `${this.threadTitle()} fork`)
    this.toast = null
    if (this.thread === thread) {
      this.openThread(id)
    }
  }

  private async forkOwn(session: Session, thread: ThreadModel, itemId: string): Promise<void> {
    const title = `${this.threadTitle()} fork`
    let from: ReturnType<typeof forkBefore>
    for (;;) {
      const item = thread.items.find((entry) => entry.id === itemId)
      if (!item) {
        throw new Error("That message is no longer in the thread.")
      }
      from = forkBefore(thread, item)
      if (from.point !== null || !thread.hasMore) {
        break
      }
      // The turn before it is further back than what is loaded.
      await session.earlier(thread)
    }
    if (from.point === null && thread.error !== "") {
      throw new Error(`The earlier messages could not be loaded: ${thread.error}`)
    }
    if (from.point === null && !from.first) {
      throw new Error("T3 Code cannot fork before this message: what comes before it is not a turn of its own.")
    }
    const text = from.messages.map((item) => str(item.raw, "text").trim()).filter((part) => part !== "").join("\n\n")
    const { point } = from
    const [id, clip] = await Promise.all([point === null ? "" : session.fork(point, title), this.sentFiles(session, from.messages)])
    this.toast = null
    if (point === null) {
      if (this.thread !== thread) {
        return
      }
      const like = { model: { ...this.selection() }, runtimeMode: this.runtimeMode(), interactionMode: this.planning() ? "plan" : "default" }
      const worktree = str(this.threadRaw(), "worktreePath") !== ""
      this.newThread(this.projectId())
      if (this.draft !== null) {
        this.draft = { ...this.draft, ...like, worktree }
      }
    }
    // Before the thread opens, so that it opens with them. They wait there if the person has moved on.
    this.restore(id, text)
    this.take(id, clip)
    if (point !== null && this.thread === thread) {
      this.openThread(id)
    }
    if (clip.problem === "" && point === null) {
      this.say("Nothing came before that message, so this is a new thread.")
    } else if (clip.problem === "" && from.messages.length > 1) {
      this.say("The agent was at work when you sent that. The fork is from before that turn, with all you wrote in it.")
    }
  }

  /** What was sent with messages, to be sent again. */
  private async sentFiles(session: Session, messages: Item[]): Promise<Clip> {
    const clip: Clip = { files: [], text: "", problem: "" }
    const missing: string[] = []
    const read = async (attachment: unknown): Promise<Attached | null> => {
      const id = str(attachment, "id")
      const image = str(attachment, "type") === "image"
      const name = str(attachment, "name") || (image ? "image.png" : "file")
      try {
        return { name, mime: str(attachment, "mimeType") || "application/octet-stream", image, bytes: await session.attachment(id) }
      } catch {
        missing.push(name)
        return null
      }
    }
    const reads: Promise<Attached | null>[] = []
    for (const item of messages) {
      for (const attachment of list(item.raw, "attachments")) {
        reads.push(read(attachment))
      }
    }
    for (const file of await Promise.all(reads)) {
      if (file !== null) {
        clip.files.push(file)
      }
    }
    if (missing.length > 0) {
      clip.problem = `The server no longer has ${missing.join(", ")}. Attach ${missing.length === 1 ? "it" : "them"} again.`
    }
    return clip
  }

  /** Lists the messages of the thread, to fork it from one. */
  pickFork(): void {
    const session = this.session
    const thread = this.thread
    if (session === null || thread === null) {
      return
    }
    if (this.parent() !== "") {
      this.say("This thread belongs to another, and cannot be forked.")
      return
    }
    if (forkPlaces(thread).length === 0) {
      this.say("There is no message to fork from yet.")
      return
    }
    this.openPicker("Fork from a message", "Search messages", () => {
      const now = Date.now()
      const out: Choice[] = forkPlaces(thread).map((item) => {
        const when = time(item.raw, "completedAt") || time(item.raw, "startedAt")
        return {
          label: clean(gist(item)),
          detail: "",
          end: `${forks(thread, item) === "before" ? "You" : "Agent"}${when > 0 ? ` ${ago(when, now)}` : ""}`,
          current: false,
          run: () => this.fork(item),
        }
      })
      if (thread.hasMore) {
        out.push({
          label: thread.loadingHistory ? "Loading earlier messages…" : "Load earlier messages",
          detail: "",
          end: "",
          current: false,
          stays: true,
          keeps: true,
          run: () => void session.loadHistory(thread),
        })
      }
      return out
    })
  }

  /** What can be done with a row of the thread, the likeliest first. */
  actions(item: Item): Action[] {
    const raw = item.raw
    const out: Action[] = []
    const copy = (label: string, value: string, said: string) => {
      const text = clean(value).trimEnd()
      if (text.trim() !== "") {
        out.push({ short: "copy", label, key: "", run: () => this.copyText(text, said) })
      }
      return text
    }
    const writes = !this.readOnly()
    if (item.type === "user_message" || item.type === "assistant_message" || item.type === "sent_message" || item.type === "proposed_plan") {
      const plan = item.type === "proposed_plan"
      const text = copy(plan ? "Copy plan" : "Copy message", str(raw, plan ? "markdown" : "text"), plan ? "Copied the plan." : "Copied the message.")
      if (writes && text !== "") {
        out.push({ short: "quote", label: "Quote in your message", key: "", run: () => this.quote(text) })
      }
      if (writes && text !== "" && item.type === "user_message") {
        out.push({ short: "reuse", label: "Use again in your message", key: "", run: () => this.put(text, "It is in your message, to change and send again.") })
      }
      const how = this.forks(item)
      if (how !== "" && this.thread !== null) {
        const label = how === "before" ? "Fork from here, with this as your draft" : endsTurn(this.thread, item) ? "Fork the thread from here" : "Fork the thread after this turn"
        out.push({ short: "fork", label, key: "", run: () => this.fork(item) })
      }
    } else if (item.type === "command_execution") {
      copy("Copy command", str(raw, "input"), "Copied the command.")
      copy("Copy output", str(raw, "output"), "Copied the output.")
    } else if (item.type === "file_change") {
      copy("Copy path", str(raw, "fileName"), "Copied the path.")
      copy("Copy diff", str(raw, "diffStr"), "Copied the diff.")
    } else {
      const block = this.layout.blocks.find((entry) => entry.id === item.id)
      copy("Copy", (block?.rows ?? []).filter((row) => row.lead >= 0).map((row) => plainOf(row).slice(row.lead).trimEnd()).join("\n"), "Copied.")
    }
    return out
  }

  /** Opens the menu for what is at a cell of the transcript. */
  private openMenu(x: number, y: number): boolean {
    this.menu = null
    const tile = this.hitAt(x, y)
    const side = [tile?.group ?? "", tile?.within ?? ""].find((group) => group.startsWith("side:"))
    if (side !== undefined) {
      this.threadMenu(side.slice(5), x, y)
      return true
    }
    const layout = this.layout
    if (!this.transcriptShown || x < layout.x || x >= layout.x + layout.columns || y < layout.y || y >= layout.y + layout.rows) {
      return false
    }
    const actions: Action[] = []
    const chosen = this.pickedText()
    if (chosen !== "") {
      actions.push({ short: "", label: "Copy selection", key: "ctrl+c", run: () => this.copyChosen(chosen) })
      if (!this.readOnly()) {
        actions.push({
          short: "",
          label: "Quote selection",
          key: "",
          run: () => {
            this.unpick()
            this.quote(chosen)
          },
        })
      }
    }
    if (tile?.group.startsWith("image:")) {
      actions.push({ short: "", label: "Open image", key: "", run: tile.run })
    }
    const link = tile?.link ?? ""
    if (link !== "") {
      actions.push(
        { short: "", label: "Open link", key: "", run: () => this.aside.visit(link) },
        { short: "", label: "Copy link", key: "", run: () => this.copyText(link, "Copied the link.") },
      )
    }
    const at = y - layout.y + layout.top - layout.shift
    const index = layout.blocks.findIndex((block, order) => at >= (layout.starts[order] ?? 0) && at < (layout.starts[order] ?? 0) + block.rows.length)
    const block = layout.blocks[index]
    const item = this.thread?.items.find((entry) => entry.id === block?.id)
    if (block?.steps) {
      const { id, steps } = block
      const open = layout.blocks[index + 1]?.id === steps[0]
      actions.push(
        { short: "", label: open ? "Hide steps" : `Show ${steps.length} steps`, key: "", run: () => this.toggleItem(id) },
        { short: "", label: "Always show every step", key: "", run: () => this.toggleFolding() },
      )
    }
    if (item) {
      actions.push(...this.actions(item))
      if (block?.rows[0]?.item) {
        const open = this.details !== this.toggled.has(item.id)
        actions.push({ short: "", label: open ? "Hide details" : "Show details", key: "", run: () => this.toggleItem(item.id) })
      }
    }
    if (actions.length > 0) {
      this.menu = { x, y, at: -1, actions }
    }
    return true
  }

  chooseAction(at: number): void {
    const action = this.menu?.actions[at]
    this.menu = null
    action?.run()
  }

  private menuKey(menu: Menu, key: Key): boolean {
    const count = menu.actions.length
    if (key.name === "up" || matchesShortcut(key, "shift+tab")) {
      menu.at = menu.at <= 0 ? count - 1 : menu.at - 1
    } else if (key.name === "down" || key.name === "tab") {
      menu.at = (menu.at + 1) % count
    } else if (key.name === "enter" || matchesShortcut(key, "space")) {
      this.chooseAction(menu.at)
    } else {
      this.menu = null
      if (matchesShortcut(key, "ctrl+c") && this.pickedText() !== "") {
        this.copyPicked()
      }
    }
    return true
  }

  // Choosing text in the transcript

  /** What is chosen there, while the text it was chosen in is laid out as it was. */
  pick(): Pick | null {
    const choice = this.choice
    return choice !== null && choice.threadId === this.thread?.id && choice.columns === this.layout.columns ? choice.pick : null
  }

  /** Forgets the choice. False when there was none. */
  unpick(): boolean {
    const had = this.pick() !== null
    this.choice = null
    if (this.held !== null && this.anchor === this.held) {
      this.anchor = null
    }
    this.held = null
    return had
  }

  pickedText(): string {
    const pick = this.pick()
    const layout = this.layout
    const range = pick === null ? null : ends(layout, pick)
    if (pick === null || range === null) {
      return ""
    }
    const { first, last } = range
    let out = ""
    let before: Block | null = null
    for (let index = first.block; index <= last.block; index++) {
      const block = layout.blocks[index]
      if (!block || passes(pick, block)) {
        continue
      }
      const item = this.thread?.items.find((entry) => entry.id === block.id)
      const texts = block.rows.map((row) => plainOf(row).slice(Math.max(0, row.lead)))
      const seams = item ? seamsOf(texts, this.transcript.whole(item)) : []
      let seam: string | null = null
      let started = false
      block.rows.forEach((row, at) => {
        const part = partOf(row, index, at, first, last)
        if (part === null) {
          return
        }
        const text = plainOf(row).slice(part.from, part.to)
        if (!started) {
          out += before === null ? "" : before.tight && block.tight ? "\n" : "\n\n"
          out += text
        } else {
          out += seam === null ? `\n${text}` : `${seam}${text.replace(/^[\s│┃]+/, "")}`
        }
        started = true
        seam = seams[at] ?? null
      })
      before = started ? block : before
    }
    return out.replace(/[ \t]+$/gm, "").replace(/^\n+|\n+$/g, "")
  }

  copyPicked(): void {
    this.copyChosen(this.pickedText())
  }

  private copyChosen(text: string): void {
    this.unpick()
    if (text !== "") {
      this.copyText(text, "Copied.")
    }
  }

  quotePicked(): void {
    const text = this.pickedText()
    this.unpick()
    if (text !== "") {
      this.quote(text)
    }
  }

  /** What the buttons above chosen text do. None while it is still being chosen, or when they are turned off. */
  popup(): Action[] {
    if (!this.config.popup || !this.mouse || this.picking !== null || this.menu !== null || this.pick() === null) {
      return []
    }
    const copy: Action = { short: "copy", label: "Copy what is selected", key: "ctrl+c", run: () => this.copyPicked() }
    return this.readOnly() ? [copy] : [{ short: "quote", label: "Quote it in your message", key: "", run: () => this.quotePicked() }, copy]
  }

  /** Whether a choice that begins here is of messages only: in one, or on work that is not open. */
  private startsSaid(spot: Spot, y: number): boolean {
    const { blocks, starts, top, shift } = this.layout
    const at = blocks.findIndex((entry) => entry.id === spot.block)
    const block = blocks[at]
    // Between two blocks it is on neither.
    const below = y - this.layout.y + top - shift >= (starts[at] ?? 0) + (block?.rows.length ?? 0)
    if (!block || below || block.said || block.steps) {
      return true
    }
    const item = this.thread?.items.find((entry) => entry.id === block.id)
    const listed = blocks.slice(0, at).some((entry) => entry.steps?.includes(block.id) === true)
    return item !== undefined && isWork(item) && block.rows.length === 1 && !listed
  }

  private setPick(from: Spot, to: Spot, said = false): void {
    this.choice = { pick: { from, to, said }, threadId: this.thread?.id ?? "", columns: this.layout.columns }
    this.editor.selectNone()
  }

  /** Two clicks choose a word, and three the line it is in, however many rows that takes. */
  private chooseAround(spot: Spot, line: boolean): void {
    const block = this.layout.blocks.find((entry) => entry.id === spot.block)
    const row = block?.rows[spot.row]
    if (!block || !row || row.lead < 0) {
      return
    }
    const text = plainOf(row)
    if (!line) {
      const at = this.layout.blocks.indexOf(block)
      const place = { block: at, row: spot.row, column: spot.column }
      const part = partOf(row, at, spot.row, place, place)
      const word = part === null || part.to <= part.from ? null : wordAt(text, part.from)
      if (word !== null && word.to > word.from) {
        this.setPick({ ...spot, column: widthOf(text.slice(0, word.from)) }, { ...spot, column: widthOf(text.slice(0, word.to)) - 1 })
      }
      return
    }
    const item = this.thread?.items.find((entry) => entry.id === block.id)
    const seams = item ? seamsOf(block.rows.map((entry) => plainOf(entry).slice(Math.max(0, entry.lead))), this.transcript.whole(item)) : []
    let from = spot.row
    let to = spot.row
    while (from > 0 && (seams[from - 1] ?? null) !== null) {
      from--
    }
    while (to < block.rows.length - 1 && (seams[to] ?? null) !== null) {
      to++
    }
    this.setPick({ block: block.id, row: from, column: 0 }, { block: block.id, row: to, column: this.layout.columns })
  }

  /** The button went down on the transcript: a drag chooses text, and a click is one once it is up. */
  private beginPick(frame: Frame, mouse: Mouse, hit: Hit | null): void {
    const layout = this.layout
    const start = spotAt(layout, mouse.x, mouse.y)
    this.unpick()
    const now = Date.now()
    const same = this.pressed.x === mouse.x && this.pressed.y === mouse.y && now - this.pressed.at < CLICK_MS
    this.pressed = { x: mouse.x, y: mouse.y, at: now, clicks: same ? (this.pressed.clicks % 3) + 1 : 1 }
    if (start === null) {
      hit?.run()
      return
    }
    const clicks = hit === null ? this.pressed.clicks : 1
    if (clicks > 1) {
      this.chooseAround(start, clicks === 3)
    }
    const said = this.startsSaid(start, mouse.y)
    let last = { x: mouse.x, y: mouse.y }
    let dragged = false
    const reach = () => {
      const end = spotAt(this.layout, last.x, Math.max(this.layout.y, Math.min(this.layout.y + this.layout.rows - 1, last.y)))
      if (end !== null) {
        this.setPick(start, end, said)
      }
    }
    const stop = () => {
      if (this.picking !== null) {
        clearInterval(this.picking)
        this.picking = null
      }
    }
    stop()
    // Past an edge the transcript moves on, for as long as the mouse is held there.
    this.picking = setInterval(() => {
      const above = this.layout.y - last.y
      const below = last.y - (this.layout.y + this.layout.rows - 1)
      if (dragged && (above > 0 || below > 0)) {
        this.scroll(above > 0 ? -Math.min(3, above) : Math.min(3, below))
        reach()
      }
    }, 50)
    capturePointer(
      frame,
      (next) => {
        const point = next.mouse
        if (!point) {
          return true
        }
        if (point.action === "drag") {
          if (!dragged && this.anchor === null && this.busy()) {
            // What the agent writes would move the text from under the mouse.
            this.hold()
          }
          dragged = dragged || point.x !== mouse.x || point.y !== mouse.y
          last = { x: point.x, y: point.y }
          if (dragged) {
            reach()
          }
        } else if (point.action === "release") {
          stop()
          if (!dragged) {
            hit?.run()
          }
          if (this.pickedText() === "") {
            this.unpick()
          } else {
            this.say("ctrl+c copies what is selected. The right button has more.")
          }
        }
        return true
      },
      { button: "left", onCancel: stop },
    )
  }

  private hold(): void {
    const layout = this.layout
    for (let index = layout.blocks.length - 1; index >= 0; index--) {
      const start = layout.starts[index] ?? 0
      const block = layout.blocks[index]
      if (block && start <= layout.top) {
        this.held = { id: block.id, row: layout.top - start }
        this.anchor = this.held
        return
      }
    }
  }

  copyPrompt(): void {
    const last = this.thread?.prompts().at(-1) ?? ""
    if (last === "") {
      this.say("There is no message to copy.")
    } else {
      this.copyText(last, "Copied your last message.")
    }
  }

  toggleDetails(): void {
    this.details = !this.details
    this.toggled.clear()
    this.folds.clear()
  }

  shown(): Shown {
    return { fold: this.config.fold, details: this.details, toggled: this.toggled, folds: this.folds, bars: this.mouse, swatches: this.session?.swatches ?? new Map<string, number[]>() }
  }

  toggleFolding(): void {
    this.config.fold = !this.config.fold
    this.folds.clear()
    saveConfig(this.config)
    this.say(this.config.fold ? "Tool calls between two messages are one line. Click it to see them." : "Every tool call has its own line.")
  }

  /** Whether part of the transcript is chosen, or is being. */
  choosing(): boolean {
    return this.held !== null || this.picking !== null
  }

  toggleItem(id: string): void {
    const steps = this.layout.blocks.find((block) => block.id === id)?.steps
    if (steps) {
      turnFold(steps, this.shown())
      this.turned = id
      return
    }
    if (!this.toggled.delete(id)) {
      this.toggled.add(id)
    }
  }

  toggleMouse(): void {
    this.mouse = !this.mouse
    this.say(this.mouse ? "The mouse clicks and scrolls." : "The mouse selects text. Page Up and Page Down scroll.")
  }

  toggleSidebar(): void {
    if (this.wide) {
      this.config.sidebar = !this.config.sidebar
      this.sidebarFocus = false
      saveConfig(this.config)
    } else {
      this.focusSidebar(!this.sidebarFocus)
    }
  }

  focusSidebar(on: boolean): void {
    this.sidebarFocus = on
    if (on) {
      this.aside.focus = false
      if (this.wide) {
        this.config.sidebar = true
      }
      this.sidebarAt = this.listedId()
    }
  }

  /** Shows the panel and moves the keys to it, or hides it from there. */
  toggleAside(): void {
    if (this.aside.focus) {
      this.aside.focus = false
      if (this.aside.beside) {
        this.config.aside = false
        saveConfig(this.config)
      }
      return
    }
    this.aside.focus = true
    this.sidebarFocus = false
    if (this.aside.fits && !this.config.aside) {
      this.config.aside = true
      saveConfig(this.config)
    }
  }

  /** Shows or hides the panel with the mouse. Beside the thread it leaves the keys where they are. */
  clickAside(): void {
    if (!this.aside.fits) {
      this.toggleAside()
      return
    }
    this.aside.focus = false
    this.config.aside = !this.aside.beside
    saveConfig(this.config)
  }

  /** Brings a row of the thread that an agent wrote to the top, and opens it. */
  reveal(agentId: string): boolean {
    for (const item of this.thread?.items ?? []) {
      if (item.type === "subagent" && (str(item.raw, "subagentId") === agentId || str(item.raw, "nodeId") === agentId || str(item.raw, "childNodeId") === agentId)) {
        this.revealItem(item.id)
        return true
      }
    }
    return false
  }

  /** Brings a row of the thread to the top, and opens it. */
  revealItem(id: string): void {
    this.anchor = { id, row: 0 }
    if (this.details === this.toggled.has(id)) {
      this.toggleItem(id)
    }
    // With details shown, one that was put away still hides it.
    const batch = this.details ? this.layout.blocks[blockAt(this.layout.blocks, id)]?.steps : undefined
    if (batch) {
      turnFold(batch, this.shown())
    }
  }

  /** Opens an image in what this machine shows images with. */
  openImage(name: string, bytes: Buffer): void {
    let path = ""
    try {
      path = shelve(name, bytes)
    } catch (error) {
      this.say(`Could not open the image: ${messageOf(error)}`, true)
      return
    }
    this.open(openable(path)).then(
      (opened) => {
        if (!opened) {
          this.say(`There is no screen here to show it on. It is at ${path}`, true)
          this.deps.redraw()
        }
      },
      () => {},
    )
  }

  /** Opens an image that was sent. */
  openSent(id: string, name: string): void {
    const session = this.session
    if (session === null) {
      return
    }
    this.say("Opening the image.")
    session.attachment(id).then(
      (bytes) => {
        this.toast = null
        this.openImage(name, bytes)
        this.deps.redraw()
      },
      (error: unknown) => {
        this.say(`Could not open the image: ${messageOf(error)}`, true)
        this.deps.redraw()
      },
    )
  }

  /** Asks for the colors of an image in the thread. */
  wantSwatches(id: string): void {
    const session = this.session
    if (session === null || session.phase !== "online" || session.swatches.has(id)) {
      return
    }
    session.readSwatches(id).then(
      () => this.deps.redraw(),
      () => {},
    )
  }

  /** Asks for output the server held back, once for each row that is open. */
  wantOutput(item: Item): void {
    const thread = this.thread
    if (thread === null || this.session === null || this.asked.has(item.id)) {
      return
    }
    this.asked.add(item.id)
    this.session.loadItem(thread, item.id).catch(() => {})
  }

  showDiff(what: Changes): void {
    const thread = this.thread
    const session = this.session
    const folder = this.folder()
    if (session === null) {
      return
    }
    // A new thread has changed nothing yet, but its folder can have changes.
    const kind = thread === null ? "files" : what
    const viewer: Viewer = { title: CHANGES[kind], diff: null, error: "", what: kind, top: 0, threadId: thread?.id ?? "" }
    this.viewer = viewer
    const asked = thread === null || kind === "files" ? session.uncommitted(folder) : session.diff(thread, kind === "thread")
    asked.then(
      (source) => {
        viewer.diff = readDiff(clean(source))
        this.deps.redraw()
      },
      (error: unknown) => {
        viewer.error = messageOf(error)
        this.deps.redraw()
      },
    )
  }

  // Scrolling

  scrollTo(top: number): void {
    const layout = this.layout
    const end = Math.max(0, layout.total - layout.rows)
    const next = Math.max(0, top)
    if (next >= end) {
      this.anchor = null
    } else {
      let at = 0
      for (let index = 0; index < layout.starts.length; index++) {
        if ((layout.starts[index] ?? 0) <= next) {
          at = index
        }
      }
      const block = layout.blocks[at]
      this.anchor = block ? { id: block.id, row: next - (layout.starts[at] ?? 0) } : null
    }
    if (next < 5 && this.thread !== null && this.session !== null) {
      void this.session.loadHistory(this.thread)
    }
    this.deps.redraw()
  }

  scroll(by: number): void {
    this.scrollTo(this.layout.top + by)
  }

  // Keys

  /** Every key, before the field with the focus. */
  key(key: Key): boolean {
    if (key.name === "focus" || key.name === "blur" || key.name === "reply" || key.name === "mouse") {
      return false
    }
    this.hideTip()
    if (this.carried !== null) {
      if (key.name === "escape") {
        this.carried = null
      }
      return true
    }
    if (this.warns() && this.noMouse === "terminal" && this.hasWindow && matchesShortcut(key, "alt+m")) {
      this.openWindow()
      return true
    }
    if (this.menu !== null) {
      return this.menuKey(this.menu, key)
    }
    if (this.renaming !== null && this.connect === null && this.picker === null && this.browser === null) {
      return this.renameKey(this.renaming.editor, key)
    }
    if (key.name === "escape" && this.warns() && this.picker === null && this.browser === null) {
      this.config.mouseNotice = false
      saveConfig(this.config)
      this.say("/settings brings that notice back.")
      return true
    }
    // An open terminal has every key but those that lead away from it.
    const terminal = this.typing() ? this.terminal : null
    if (matchesShortcut(key, "ctrl+c") && (terminal === null || terminal.ended)) {
      this.interruptKey()
      return true
    }
    if (this.connect !== null) {
      return this.connectKey(key)
    }
    if (this.picker !== null) {
      return this.pickerKey(this.picker, key)
    }
    if (this.browser !== null) {
      return this.browserKey(this.browser, key)
    }
    if (this.usage.open) {
      return this.usageKey(key)
    }
    if (this.help) {
      return this.helpKey(key)
    }
    if (this.viewer !== null) {
      return this.viewerKey(this.viewer, key)
    }
    if (terminal !== null) {
      return this.terminalKey(terminal, key)
    }
    if (key.name === "escape" && this.unpick()) {
      return true
    }
    // A file can be dropped while the keys are in a list beside the message, and is still for the message.
    if (key.name === "paste" && (this.sidebarFocus || this.aside.focus) && this.panel === null && this.drop(key.text)) {
      this.sidebarFocus = false
      this.aside.focus = false
      return true
    }
    if (this.globalKey(key)) {
      return true
    }
    if (this.sidebarFocus) {
      return this.sidebarKey(key)
    }
    if (this.aside.focus) {
      return this.asideKey(key)
    }
    if (this.panel !== null) {
      return this.panelKey(this.panel, key)
    }
    return this.composerKeys(key)
  }

  /** Whether t3tui says that the mouse does not reach it. A program in a terminal keeps its screen, and its escape key. */
  warns(): boolean {
    return this.noMouse !== "" && !this.heard && this.mouse && this.config.mouseNotice && !this.typing()
  }

  /** Whether t3tui could open a window that has the mouse. */
  get hasWindow(): boolean {
    return this.deps.window !== undefined
  }

  private openWindow(): void {
    const opened = this.deps.window?.() === true
    this.say(opened ? "T3TUI is opening in its own window. You can close this one." : "T3TUI's own window does not work on this computer. Try Windows Terminal.", !opened)
  }

  /** Whether the keys go to the open terminal. */
  typing(): boolean {
    return (
      this.terminal !== null &&
      this.connect === null &&
      this.picker === null &&
      this.browser === null &&
      this.viewer === null &&
      !this.usage.open &&
      !this.help &&
      !this.sidebarFocus &&
      !this.aside.focus
    )
  }

  private asideKey(key: Key): boolean {
    const aside = this.aside
    const rows = aside.rows().filter((row) => row.id !== "")
    const at = rows.findIndex((row) => row.id === aside.at)
    const move = (to: number) => {
      aside.at = rows[Math.max(0, Math.min(rows.length - 1, to))]?.id ?? ""
      aside.held = false
    }
    if (key.name === "escape" || key.name === "tab" || key.name === "left" || matchesShortcut(key, "h")) {
      aside.focus = false
    } else if (key.name === "up" || matchesShortcut(key, "k")) {
      move(at - 1)
    } else if (key.name === "down" || matchesShortcut(key, "j")) {
      move(at + 1)
    } else if (key.name === "home" || matchesShortcut(key, "g")) {
      move(0)
    } else if (key.name === "end" || matchesShortcut(key, "shift+g")) {
      move(rows.length - 1)
    } else if (key.name === "enter" || key.name === "right" || matchesShortcut(key, "space")) {
      const row = rows[at]
      if (row) {
        this.pressAside(row)
      }
    } else if (matchesShortcut(key, "x") || key.name === "delete") {
      rows[at]?.other?.run()
    }
    return true
  }

  pressAside(row: AsideRow): void {
    this.aside.at = row.id
    // What opens takes the keys with it, but a longer list does not.
    if (!row.id.startsWith("more:")) {
      this.aside.focus = false
    }
    row.run?.()
  }

  private browserKey(browser: Browser, key: Key): boolean {
    if (key.name === "escape") {
      if (browser.busy || !browser.unname()) {
        this.browser = null
      }
      return true
    }
    if (matchesShortcut(key, "ctrl+v") || matchesShortcut(key, "alt+v") || (key.name === "paste" && key.text.trim() === "")) {
      const read = this.deps.clipboard ?? readClipboard
      this.report(
        read().then((clip) => {
          browser.paste(clip.text)
          this.deps.redraw()
        }),
      )
      return true
    }
    return browser.key(key)
  }

  private interruptKey(): void {
    if (this.picker !== null) {
      const { editor, query } = this.picker
      if (query === "" && (editor === null || editor.value === "")) {
        this.picker = null
        return
      }
      this.picker.query = ""
      this.picker.at = 0
      editor?.load("")
      return
    }
    if (this.browser !== null) {
      const chosen = this.browser.editor.selected()
      if (chosen === "") {
        this.browser = null
      } else {
        this.deps.copy(chosen)
        this.say("Copied")
      }
      return
    }
    if (this.usage.open) {
      this.usage.close()
      return
    }
    if (this.viewer !== null || this.help) {
      this.viewer = null
      this.help = false
      return
    }
    if (this.connect === null && this.terminal === null && this.pick() !== null) {
      this.copyPicked()
      return
    }
    if (this.connect === null && this.panel === null && !this.sidebarFocus && !this.aside.focus && this.terminal === null) {
      const chosen = this.editor.selected()
      if (chosen !== "") {
        this.deps.copy(chosen)
        this.say("Copied")
        return
      }
      if (this.text() !== "" || this.files().length > 0) {
        this.clearDraft()
        return
      }
    }
    const now = Date.now()
    if (now - this.quitAt < AGAIN_MS) {
      this.deps.quit()
      return
    }
    this.quitAt = now
    this.say("Press ctrl+c again to quit.")
  }

  private connectKey(key: Key): boolean {
    const connect = this.connect
    if (connect === null) {
      return false
    }
    if (key.name === "enter") {
      void this.submitConnect()
      return true
    }
    if (key.name === "escape") {
      if (connect.link !== "") {
        connect.link = ""
        connect.text = ""
        connect.error = ""
      } else if (this.session !== null && !connect.busy) {
        this.connect = null
      }
      return true
    }
    return key.name === "tab" || connect.busy
  }

  private pickerKey(picker: Picker, key: Key): boolean {
    const count = this.picked().length
    if (key.name === "escape") {
      this.picker = null
      return true
    }
    if (key.name === "enter") {
      this.choose(picker.at)
      return true
    }
    const move = (by: number) => {
      picker.at = count === 0 ? 0 : Math.max(0, Math.min(count - 1, picker.at + by))
      return true
    }
    if (key.name === "up" || matchesShortcut(key, "ctrl+p") || matchesShortcut(key, "shift+tab")) {
      picker.at = count === 0 ? 0 : (picker.at + count - 1) % count
      return true
    }
    if (key.name === "down" || matchesShortcut(key, "ctrl+n") || key.name === "tab") {
      picker.at = count === 0 ? 0 : (picker.at + 1) % count
      return true
    }
    if (key.name === "pageup") {
      return move(-8)
    }
    if (key.name === "pagedown") {
      return move(8)
    }
    return matchesShortcut(key, "ctrl+k")
  }

  private helpKey(key: Key): boolean {
    if (key.name === "up" || key.name === "down" || key.name === "pageup" || key.name === "pagedown") {
      const by = key.name === "up" ? -1 : key.name === "down" ? 1 : key.name === "pageup" ? -10 : 10
      this.helpTop = Math.max(0, this.helpTop + by)
    } else {
      this.help = false
    }
    return true
  }

  private usageKey(key: Key): boolean {
    const usage = this.usage
    const page = Math.max(1, usage.rows - 2)
    const move = (to: number) => {
      usage.top = Math.max(0, Math.min(usage.most, to))
    }
    const asked = usage.asked()
    if (key.name === "escape" || matchesShortcut(key, "q") || matchesShortcut(key, "alt+s")) {
      usage.close()
    } else if (asked.length > 0 && (key.name === "up" || key.name === "down")) {
      usage.choice = Math.max(0, Math.min(asked.length - 1, usage.choice + (key.name === "up" ? -1 : 1)))
    } else if (asked.length > 0 && matchesShortcut(key, "space")) {
      usage.toggle(asked[usage.choice]?.id ?? "")
    } else if (asked.length > 0 && (key.name === "enter" || matchesShortcut(key, "n"))) {
      void usage.answer(key.name === "enter")
    } else if (key.name === "tab" || matchesShortcut(key, "shift+tab")) {
      usage.next(matchesShortcut(key, "shift+tab") ? -1 : 1)
    } else if (matchesShortcut(key, "c")) {
      usage.set("cost")
    } else if (matchesShortcut(key, "t")) {
      usage.set("tokens")
    } else if (matchesShortcut(key, "l")) {
      usage.set("limits")
    } else if (key.name === "left") {
      usage.move(-1)
    } else if (key.name === "right") {
      usage.move(1)
    } else if (key.name === "up" || matchesShortcut(key, "k")) {
      move(usage.top - 1)
    } else if (key.name === "down" || matchesShortcut(key, "j")) {
      move(usage.top + 1)
    } else if (key.name === "pageup") {
      move(usage.top - page)
    } else if (key.name === "pagedown" || matchesShortcut(key, "space")) {
      move(usage.top + page)
    } else if (key.name === "home" || matchesShortcut(key, "g")) {
      move(0)
    } else if (key.name === "end" || matchesShortcut(key, "shift+g")) {
      move(usage.most)
    } else if (matchesShortcut(key, "b") && usage.metric !== "limits") {
      usage.setByTime(!usage.byTime)
    } else if (matchesShortcut(key, "r")) {
      usage.refresh()
    } else if (usage.metric !== "limits") {
      const period = PERIODS.find((_, index) => matchesShortcut(key, String(index + 1)))
      if (period) {
        usage.setDays(period.days)
        return true
      }
      return this.leaveUsage(key)
    } else {
      return this.leaveUsage(key)
    }
    return true
  }

  /** The keys that open something else do so from the usage view too. */
  private leaveUsage(key: Key): boolean {
    if (this.globalKey(key)) {
      this.usage.close()
    }
    return true
  }

  private viewerKey(viewer: Viewer, key: Key): boolean {
    const page = Math.max(1, this.layout.rows - 2)
    const files = viewer.diff?.files ?? []
    if (key.name === "escape" || matchesShortcut(key, "q") || matchesShortcut(key, "ctrl+g")) {
      this.viewer = null
    } else if (key.name === "up" || matchesShortcut(key, "k")) {
      viewer.top--
    } else if (key.name === "down" || matchesShortcut(key, "j")) {
      viewer.top++
    } else if (key.name === "pageup" || matchesShortcut(key, "b")) {
      viewer.top -= page
    } else if (key.name === "pagedown" || matchesShortcut(key, "space")) {
      viewer.top += page
    } else if (key.name === "home" || matchesShortcut(key, "g")) {
      viewer.top = 0
    } else if (key.name === "end" || matchesShortcut(key, "shift+g")) {
      viewer.top = viewer.diff?.lines.length ?? 0
    } else if (matchesShortcut(key, "n") || key.name === "right") {
      const next = files.find((file) => file.row > viewer.top)
      viewer.top = next?.row ?? viewer.top
    } else if (matchesShortcut(key, "p") || key.name === "left") {
      for (let index = files.length - 1; index >= 0; index--) {
        const file = files[index]
        if (file && file.row < viewer.top) {
          viewer.top = file.row
          break
        }
      }
    } else if (matchesShortcut(key, "t") || key.name === "tab") {
      this.showDiff(viewer.what === "thread" ? "turn" : viewer.what === "turn" ? "files" : "thread")
    }
    viewer.top = Math.max(0, viewer.top)
    return true
  }

  /** What works wherever the keys are, unless something is open over the thread. */
  private globalKey(key: Key): boolean {
    if (matchesShortcut(key, "ctrl+k") || matchesShortcut(key, "ctrl+p")) {
      this.openPalette()
    } else if (matchesShortcut(key, "ctrl+n")) {
      if (this.draft !== null) {
        this.pickProject()
      } else {
        this.newThread("")
      }
    } else if (matchesShortcut(key, "ctrl+b")) {
      this.toggleSidebar()
    } else if (matchesShortcut(key, "ctrl+l")) {
      this.pickModel()
    } else if (matchesShortcut(key, "alt+e")) {
      this.pickEffort()
    } else if (matchesShortcut(key, "alt+p")) {
      this.pickMode()
    } else if (matchesShortcut(key, "alt+q")) {
      this.pickQueued()
    } else if (matchesShortcut(key, "shift+tab")) {
      this.setPlanning(!this.planning())
    } else if (matchesShortcut(key, "ctrl+o")) {
      this.toggleDetails()
    } else if (matchesShortcut(key, "ctrl+g")) {
      this.showDiff("thread")
    } else if (matchesShortcut(key, "ctrl+t")) {
      this.toggleTerminal()
    } else if (matchesShortcut(key, "ctrl+r")) {
      this.toggleAside()
    } else if (matchesShortcut(key, "alt+s")) {
      this.usage.show()
    } else if (matchesShortcut(key, "alt+o")) {
      this.aside.openEditor()
    } else if (matchesShortcut(key, "alt+u") && this.parent() !== "") {
      this.openThread(this.parent())
    } else if (matchesShortcut(key, "ctrl+s")) {
      if (this.thread !== null) {
        this.toggleSettled(this.thread.id)
      }
    } else if (matchesShortcut(key, "alt+w") && this.draft !== null) {
      this.draft.worktree = !this.draft.worktree
    } else if (matchesShortcut(key, "alt+up")) {
      this.step(-1)
    } else if (matchesShortcut(key, "alt+down")) {
      this.step(1)
    } else if (key.name === "f1") {
      this.help = true
      this.helpTop = 0
    } else if (key.name === "pageup") {
      this.scroll(-Math.max(1, this.layout.rows - 2))
    } else if (key.name === "pagedown") {
      this.scroll(Math.max(1, this.layout.rows - 2))
    } else if (matchesShortcut(key, "shift+up") && !this.writing() && !this.sidebarFocus) {
      this.scroll(-1)
    } else if (matchesShortcut(key, "shift+down") && !this.writing() && !this.sidebarFocus) {
      this.scroll(1)
    } else if (matchesShortcut(key, "ctrl+home")) {
      this.scrollTo(0)
    } else if (matchesShortcut(key, "ctrl+end")) {
      this.anchor = null
    } else {
      return false
    }
    return true
  }

  /** Whether the keys are in a message that has text, where shift and the arrows select. */
  private writing(): boolean {
    return this.panel === null && !this.sidebarFocus && !this.aside.focus && this.text() !== ""
  }

  /** The ids the keys move through in the sidebar: threads, and the headings that fold. */
  sidebarIds: string[] = []

  private sidebarKey(key: Key): boolean {
    const ids = this.sidebarIds
    const at = ids.indexOf(this.sidebarAt)
    const move = (to: number) => {
      this.sidebarAt = ids[Math.max(0, Math.min(ids.length - 1, to))] ?? ""
    }
    if (key.name === "escape" || key.name === "tab" || key.name === "right" || matchesShortcut(key, "l")) {
      this.sidebarFocus = false
    } else if (matchesShortcut(key, "shift+up") || matchesShortcut(key, "shift+k")) {
      this.nudge(this.sidebarAt, -1)
    } else if (matchesShortcut(key, "shift+down") || matchesShortcut(key, "shift+j")) {
      this.nudge(this.sidebarAt, 1)
    } else if (matchesShortcut(key, "r")) {
      if (this.session?.shell.threads.has(this.sidebarAt)) {
        this.rename(this.sidebarAt)
      }
    } else if (key.name === "up" || matchesShortcut(key, "k")) {
      move(at - 1)
    } else if (key.name === "down" || matchesShortcut(key, "j")) {
      move(at + 1)
    } else if (key.name === "home" || matchesShortcut(key, "g")) {
      move(0)
    } else if (key.name === "end" || matchesShortcut(key, "shift+g")) {
      move(ids.length - 1)
    } else if (key.name === "enter" || matchesShortcut(key, "space")) {
      this.pressSidebar(this.sidebarAt)
    } else if (matchesShortcut(key, "n")) {
      const row = this.session?.shell.threads.get(this.sidebarAt)
      this.newThread(row?.projectId ?? "")
    } else if (matchesShortcut(key, "/")) {
      this.openPalette()
    } else if (matchesShortcut(key, "s")) {
      this.toggleSettled(this.sidebarAt)
      move(at + 1)
    } else if (matchesShortcut(key, "p")) {
      this.togglePinned(this.sidebarAt)
    } else if (matchesShortcut(key, "z")) {
      this.pickSnooze(this.sidebarAt)
    } else if (matchesShortcut(key, "m")) {
      this.pickMove(this.sidebarAt)
    }
    return true
  }

  /** Opens a thread, or folds a section, from its row in the sidebar. */
  pressSidebar(id: string): void {
    if (id.startsWith("section:")) {
      const name = id.slice(8)
      if (!this.openSections.delete(name)) {
        this.openSections.add(name)
      }
      this.config.open = [...this.openSections]
      saveConfig(this.config)
      this.sidebarAt = id
    } else if (id !== "") {
      this.openThread(id)
      this.sidebarFocus = false
    }
  }

  /** Whether there is anything to stop: the agent, or what it waits for between turns. */
  busy(): boolean {
    return (this.thread?.activeRun() ?? null) !== null || this.row()?.attention() === "waiting"
  }

  private escapeKey(): boolean {
    const now = Date.now()
    if (!this.busy()) {
      this.anchor = null
      return true
    }
    if (now - this.escapeAt < AGAIN_MS) {
      this.escapeAt = 0
      this.toast = null
      this.stop()
    } else {
      this.escapeAt = now
      this.say("Press esc again to stop the agent.")
    }
    return true
  }

  private panelKey(panel: Panel, key: Key): boolean {
    const now = Date.now()
    if (now < panel.armedAt) {
      // Still typing what the panel interrupted.
      panel.armedAt = Math.max(panel.armedAt, now + 250)
      if (key.name === "char" && !key.ctrl && !key.alt) {
        this.setText(this.text() + key.text)
      }
      return true
    }
    const approval = panel.kind === "approval"
    const question = approval ? undefined : this.questions()[panel.step]
    const count = approval ? this.decisions().length : (question?.options.length ?? 0)
    if (key.name === "up" || key.name === "down") {
      if (count > 0) {
        panel.at = (panel.at + (key.name === "up" ? count - 1 : 1)) % count
      }
      return true
    }
    if (key.name === "enter" && key.alone) {
      if (approval) {
        this.decide(panel.at)
      } else {
        this.answerCurrent()
      }
      return true
    }
    if (key.name === "escape") {
      if (!approval && panel.step > 0) {
        panel.step--
        panel.at = 0
        panel.custom = ""
        panel.picked.clear()
        return true
      }
      return this.escapeKey()
    }
    const plain = key.name === "char" && !key.ctrl && !key.alt && key.alone
    if (plain && panel.custom === "") {
      const digit = /^[1-9]$/.test(key.text) ? Number(key.text) : 0
      if (digit > 0 && digit <= count) {
        if (approval) {
          this.decide(digit - 1)
        } else {
          this.pickOption(digit - 1)
        }
        return true
      }
      if (key.text === " " && question?.multi) {
        this.pickOption(panel.at)
        return true
      }
    }
    // An approval has no field: what is typed there would be lost.
    return approval || question?.custom === false || key.name === "tab"
  }

  private composerKeys(key: Key): boolean {
    const open = this.completions.length > 0
    if (open) {
      if (key.name === "up" || key.name === "down") {
        const count = this.completions.length
        this.completionAt = (this.completionAt + (key.name === "up" ? count - 1 : 1)) % count
        return true
      }
      if ((key.name === "enter" && key.alone && !key.shift && !key.alt) || key.name === "tab") {
        this.acceptCompletion(this.completionAt)
        return true
      }
      if (key.name === "escape") {
        this.closeCompletions()
        return true
      }
    }
    if (key.name === "escape") {
      return this.editor.selectNone() || this.escapeKey()
    }
    if (matchesShortcut(key, "ctrl+v") || matchesShortcut(key, "alt+v") || (key.name === "paste" && key.text.trim() === "")) {
      // Windows Terminal and others keep ctrl+v, and paste nothing when the clipboard has no text.
      this.pasteClipboard()
      return true
    }
    if (key.name === "paste") {
      return this.drop(key.text)
    }
    if (matchesShortcut(key, "ctrl+z") && this.undrop()) {
      return true
    }
    if (key.name === "char" && !key.ctrl && !key.alt) {
      this.followTyped(key)
    }
    if (matchesShortcut(key, "ctrl+x") && this.editor.selected() !== "") {
      this.deps.copy(this.editor.selected())
      this.editor.insert("")
      return true
    }
    if (matchesShortcut(key, "alt+a")) {
      this.editor.select(0, this.editor.value.length)
      return true
    }
    const text = this.text()
    if (key.name === "backspace" && this.editor.cursor === 0 && this.editor.selected() === "" && this.files().length > 0) {
      this.detach(this.files().length - 1)
      return true
    }
    if (matchesShortcut(key, "ctrl+d") && text === "") {
      this.deps.quit()
      return true
    }
    if (key.name === "tab") {
      if ((text.trim() !== "" || this.files().length > 0) && this.thread?.activeRun()) {
        this.submit(true)
      } else if (text === "") {
        this.focusSidebar(true)
      }
      return true
    }
    const plain = !key.shift && !key.ctrl && !key.alt
    if (key.name === "up" && plain && (text === "" || this.recall >= 0)) {
      return this.browseHistory(-1)
    }
    if (key.name === "down" && plain && this.recall >= 0) {
      return this.browseHistory(1)
    }
    if (matchesShortcut(key, "?") && text === "") {
      this.help = true
      this.helpTop = 0
      return true
    }
    return false
  }

  private pointing = "default"

  /** Has the mouse look like a hand, or as what it is over moves, in the terminals that can. The rest ignore it. */
  point(shape: "default" | "pointer" | "ew-resize" | "grabbing" | "text"): void {
    if (shape !== this.pointing && process.env.TERM !== "linux") {
      this.pointing = shape
      this.deps.terminal(`\x1b]22;${shape}\x1b\\`)
    }
  }

  // The dividers at the sidebar and at the panel

  /** The one that is dragged, or "". */
  resizing: "" | "divider" | "aside-divider" = ""
  private resized = { at: 0, group: "" }

  /** Whether a click there was the second of two. */
  private twice(group: string): boolean {
    const now = Date.now()
    const again = this.resized.group === group && now - this.resized.at < 400
    this.resized = { at: again ? 0 : now, group }
    return again
  }

  /** Moves the sidebar's divider with the mouse, and hides the sidebar when it is dragged to the edge. */
  private resizeSidebar(frame: Frame): void {
    const { config } = this
    const before = config.sidebarColumns
    if (this.twice("divider")) {
      // Two clicks put it back.
      config.sidebarColumns = SIDEBAR
      saveConfig(config)
      return
    }
    this.follow(
      frame,
      "divider",
      (x) => {
        config.sidebar = x >= HIDES
        config.sidebarColumns = Math.max(NARROWEST, Math.min(this.sidebarMost, x + 1))
      },
      () => {
        if (!config.sidebar) {
          config.sidebarColumns = before
        }
        return !config.sidebar || config.sidebarColumns !== before
      },
    )
  }

  /** Does the same with the panel's, from the other edge. */
  private resizeAside(frame: Frame): void {
    const { aside, config } = this
    const before = config.asideColumns
    if (this.twice("aside-divider")) {
      config.asideColumns = ASIDE
      saveConfig(config)
      return
    }
    // Over the thread it shows only while it has the keys.
    const { beside, focus } = aside
    let hidden = false
    this.follow(
      frame,
      "aside-divider",
      (x) => {
        const columns = frame.cells.columns - x
        hidden = columns <= HIDES
        aside.focus = focus && !hidden
        if (beside) {
          config.aside = !hidden
        }
        config.asideColumns = Math.max(LEAST_ASIDE, Math.min(aside.most, columns))
      },
      () => {
        if (hidden) {
          config.asideColumns = before
        }
        return (hidden && beside) || config.asideColumns !== before
      },
    )
  }

  /** Follows a divider until the button is let go. `done` says whether there is something to keep. */
  private follow(frame: Frame, group: "divider" | "aside-divider", move: (x: number) => void, done: () => boolean): void {
    this.resizing = group
    const end = () => {
      this.resizing = ""
      if (done()) {
        saveConfig(this.config)
      }
    }
    capturePointer(
      frame,
      (next) => {
        if (next.mouse?.action === "drag") {
          this.resized.at = 0
          move(next.mouse.x)
        } else if (next.mouse?.action === "release") {
          end()
        }
        return true
      },
      { button: "left", onCancel: end },
    )
  }

  /** A press on a thread in the sidebar: a click opens it, two rename it, and a drag moves it in its section. */
  private pressTile(frame: Frame, id: string, y: number): void {
    if (this.twice(`side:${id}`)) {
      this.rename(id)
      return
    }
    const section = this.session?.shell.threads.get(id)?.section(Date.now()) ?? "settled"
    let last = y
    let away = false
    let done = false
    const reach = () => {
      const own = this.tiles.filter((tile) => tile.section === section)
      const first = own[0]
      const end = own.at(-1)
      if (!first || !end || (this.carried === null && away)) {
        return
      }
      const over = last < first.y ? first : last > end.y ? end : own.find((tile) => tile.y === last)
      if (!over || over.id === id) {
        return
      }
      away = true
      this.resized.at = 0
      const ids = this.inSection(section, Date.now()).map((row) => row.id)
      const to = ids.indexOf(over.id)
      this.carried = { id, section, before: to < ids.indexOf(id) ? over.id : (ids[to + 1] ?? "") }
      // Where they are now is known when they are drawn again.
      this.tiles = []
      this.deps.redraw()
    }
    // Past an edge the list moves on, for as long as the mouse is held there.
    const timer = setInterval(() => {
      if (this.carried === null) {
        return
      }
      const { y: top, rows } = this.sideView
      const by = last <= top ? -1 : last >= top + rows - 1 ? 1 : 0
      if (by !== 0) {
        this.sidebarHeld = true
        this.sidebarTop = Math.max(0, this.sidebarTop + by)
        this.deps.redraw()
      }
      reach()
    }, 60)
    const stop = () => {
      done = true
      clearInterval(timer)
    }
    capturePointer(
      frame,
      (next) => {
        const point = next.mouse
        if (!point || done) {
          return true
        }
        last = point.y
        if (point.action === "drag") {
          if (MOVABLE.includes(section)) {
            reach()
          }
        } else if (point.action === "release") {
          stop()
          const carried = this.carried
          this.carried = null
          if (carried !== null) {
            this.moveThread(id, section, carried.before)
          } else if (!away) {
            this.sidebarHeld = false
            this.pressSidebar(id)
          }
        }
        return true
      },
      {
        button: "left",
        onCancel: () => {
          stop()
          this.carried = null
        },
      },
    )
  }

  /** The mouse in the name that is being changed. */
  private pressName(frame: Frame, x: number): void {
    const renaming = this.renaming
    if (renaming === null) {
      return
    }
    renaming.editor.press(0, x - renaming.x)
    capturePointer(
      frame,
      (next) => {
        if (next.mouse?.action === "drag") {
          renaming.editor.drag(0, next.mouse.x - renaming.x)
        }
        return true
      },
      { button: "left" },
    )
  }

  /** The place on top at a cell. */
  hitAt(x: number, y: number): Hit | null {
    for (let index = this.hits.length - 1; index >= 0; index--) {
      const hit = this.hits[index]
      if (hit && x >= hit.x && x < hit.x + hit.columns && y >= hit.y && y < hit.y + hit.rows) {
        return hit
      }
    }
    return null
  }

  /** A name for what can be pressed at a cell, or "". */
  overAt(x: number, y: number): string {
    const hit = this.mouse && this.picking === null ? this.hitAt(x, y) : null
    return hit === null || !hit.shows ? "" : hit.group !== "" ? hit.group : `${hit.x},${hit.y},${hit.columns}`
  }

  /** Where the mouse rests on a button that has something to say, and which one that is. */
  tip: { x: number; y: number; over: string } | null = null
  private resting: ReturnType<typeof setTimeout> | null = null
  private rested = ""

  hideTip(): void {
    this.tip = null
    if (this.resting !== null) {
      clearTimeout(this.resting)
      this.resting = null
    }
  }

  /** The mouse moved to `over`. What it is on says what it does after a while, and once until the mouse leaves. */
  private rest(x: number, y: number, over: string): void {
    if (over === this.rested) {
      if (this.resting === null) {
        return
      }
    } else {
      this.rested = over
    }
    this.hideTip()
    if (over === "" || !this.config.tips || (this.hitAt(x, y)?.tip ?? "") === "") {
      return
    }
    this.resting = setTimeout(() => {
      this.resting = null
      this.tip = { x, y, over }
      this.deps.redraw()
    }, TIP_MS)
  }

  /** A press or a turn of the wheel that no field took. */
  pointed(key: Key, frame: Frame): boolean {
    const mouse = key.mouse
    if (!mouse) {
      return false
    }
    const warned = this.warns()
    this.heard = true
    if (warned) {
      this.deps.redraw()
    }
    if (mouse.action !== "move") {
      this.hideTip()
    }
    if (mouse.action === "press" && this.hitAt(mouse.x, mouse.y)?.group !== "rename") {
      this.saveName()
    }
    if (mouse.action === "press" && mouse.button === "right") {
      const open = this.menu !== null
      return (this.picker === null && this.browser === null && this.openMenu(mouse.x, mouse.y)) || open
    }
    if (mouse.action === "press" && mouse.button === "left") {
      const hit = this.hitAt(mouse.x, mouse.y)
      if (hit?.group === "divider") {
        this.resizeSidebar(frame)
        return true
      }
      if (hit?.group === "aside-divider") {
        this.resizeAside(frame)
        return true
      }
      if (hit?.group === "rename") {
        this.pressName(frame, mouse.x)
        return true
      }
      if (hit?.group.startsWith("side:") === true && !hit.group.startsWith("side:section:")) {
        this.unpick()
        this.pressTile(frame, hit.group.slice(5), mouse.y)
        return true
      }
      const { x, y, columns, rows } = this.layout
      // The margin before the text counts, where a drag of whole lines begins.
      const inside = this.transcriptShown && mouse.x >= (hit === null ? x - MARGIN : x) && mouse.x < x + columns && mouse.y >= y && mouse.y < y + rows
      if (inside && (hit === null || hit.text)) {
        this.beginPick(frame, mouse, hit)
        return true
      }
      // The buttons above chosen text still need it.
      if (hit?.group.startsWith("popup:") !== true) {
        this.unpick()
      }
      hit?.run()
      return hit !== null
    }
    if (mouse.action === "move") {
      const over = this.overAt(mouse.x, mouse.y)
      const changed = over !== this.over
      this.over = over
      const said = this.tip !== null
      this.rest(mouse.x, mouse.y, over)
      return changed || (said && this.tip === null)
    }
    const by = mouse.action === "scroll-up" ? -3 : mouse.action === "scroll-down" ? 3 : 0
    if (by === 0) {
      return false
    }
    if (this.menu !== null) {
      this.menu = null
    }
    if (this.picker !== null) {
      const count = this.picked().length
      this.picker.at = Math.max(0, Math.min(count - 1, this.picker.at + Math.sign(by)))
    } else if (this.browser !== null) {
      this.browser.move(Math.sign(by), false)
    } else if (this.usage.open) {
      this.usage.top = Math.max(0, Math.min(this.usage.most, this.usage.top + by))
    } else if (this.help) {
      this.helpTop = Math.max(0, this.helpTop + by)
    } else if (this.viewer !== null) {
      this.viewer.top = Math.max(0, this.viewer.top + by)
    } else if (this.aside.shown && mouse.x >= this.aside.x) {
      this.aside.top = Math.max(0, this.aside.top + by)
      this.aside.held = true
    } else if (this.sidebarShown && mouse.x < this.sidebarColumns) {
      this.sidebarTop = Math.max(0, this.sidebarTop + by)
      this.sidebarHeld = true
    } else if (this.connect === null && this.terminal === null) {
      this.scroll(by)
    }
    return true
  }

  sidebarColumns = 0
  /** The most columns there is room for. */
  sidebarMost = 80
  /** Set while the wheel, not the selection, decides what the sidebar shows. */
  sidebarHeld = false

  /** Work the person should know of before leaving: how many threads are running. */
  runningNote(): string {
    let count = 0
    for (const row of this.session?.shell.threads.values() ?? []) {
      if (row.listed && (row.working || row.attention() === "waiting")) {
        count++
      }
    }
    return count === 0 ? "" : `${plural(count, "thread")} still working`
  }
}
