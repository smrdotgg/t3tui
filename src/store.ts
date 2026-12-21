import { bool, get, isObj, list, num, type Obj, obj, str, time } from "./json.ts"

export interface Project {
  id: string
  title: string
  root: string
  raw: Obj
}

export interface Model {
  slug: string
  name: string
  isDefault: boolean
  /** The model's options, such as its reasoning effort: T3 option descriptors. */
  options: unknown[]
}

export interface Provider {
  id: string
  name: string
  usable: boolean
  problem: string
  models: Model[]
  commands: { name: string; detail: string }[]
  modes: string[]
  hasPlan: boolean
}

export type Attention = "approval" | "input" | "working" | "failed" | "done" | "idle"
export type Section = "pinned" | "active" | "working" | "snoozed" | "settled"

/** A run can end just before the next one starts, so a thread stays among the working this long. */
const LINGER_MS = 2_000

/** A thread's row, as the server's shell stream sends it. Reads its raw fields on demand. */
export class ThreadRow {
  raw: Obj
  /** When it was last seen working. */
  workedAt = 0
  constructor(raw: Obj) {
    this.raw = raw
  }

  get id(): string {
    return str(this.raw, "id")
  }

  get title(): string {
    return str(this.raw, "title") || "Untitled"
  }

  get projectId(): string {
    return str(this.raw, "projectId")
  }

  get status(): string {
    return str(this.raw, "status")
  }

  get working(): boolean {
    const status = this.status
    return (
      status === "preparing" || status === "starting" || status === "running" || status === "queued"
    )
  }

  attention(): Attention {
    const request = get(this.raw, "pendingRuntimeRequest")
    if (isObj(request)) {
      return str(request, "kind") === "user_input" ? "input" : "approval"
    }
    if (this.working || this.status === "waiting") {
      return "working"
    }
    const finished = time(this.raw, "latestRunCompletedAt")
    const unseen = finished > 0 && finished > time(this.raw, "lastVisitedAt")
    if (this.status === "failed") {
      return unseen ? "failed" : "idle"
    }
    const quiet = this.status === "interrupted" || this.status === "cancelled"
    return unseen && !quiet && !bool(this.raw, "latestRunQuiet") ? "done" : "idle"
  }

  section(now: number): Section {
    if (time(this.raw, "snoozedUntil") > now) {
      return "snoozed"
    }
    if (str(this.raw, "settledOverride") === "settled") {
      return "settled"
    }
    if (str(this.raw, "pinnedAt") !== "") {
      return "pinned"
    }
    const attention = this.attention()
    if (attention === "working") {
      this.workedAt = now
      return "working"
    }
    return this.lingers(now) ? "working" : "active"
  }

  /** Whether it stopped working only just now, with nothing for a person to answer. */
  lingers(now: number): boolean {
    const attention = this.attention()
    return now - this.workedAt < LINGER_MS && (attention === "idle" || attention === "done")
  }

  /** When something last happened that a person would sort by: not every streamed token. */
  activity(): number {
    return Math.max(
      time(this.raw, "latestUserMessageAt"),
      time(this.raw, "latestRunCompletedAt"),
      time(this.raw, "createdAt"),
    )
  }

  /** Whether the thread belongs in the list, rather than under the thread that started it. */
  get listed(): boolean {
    const lineage = obj(this.raw, "lineage")
    return (
      str(lineage, "relationshipToParent") !== "subagent" &&
      !bool(lineage, "sideChat") &&
      str(this.raw, "archivedAt") === "" &&
      str(this.raw, "deletedAt") === ""
    )
  }
}

/** Every project and thread the server lists, kept current by its shell stream. */
export class Shell {
  projects = new Map<string, Project>()
  threads = new Map<string, ThreadRow>()
  ready = false

  private project(raw: unknown): void {
    if (!isObj(raw)) {
      return
    }
    const id = str(raw, "id")
    if (str(raw, "deletedAt") !== "" || str(raw, "archivedAt") !== "") {
      this.projects.delete(id)
      return
    }
    const root = str(raw, "workspaceRoot")
    this.projects.set(id, { id, title: str(raw, "title") || root, root, raw })
  }

  /** Applies one stream item and returns the id of the thread it changed, or "". */
  apply(item: unknown): string {
    const kind = str(item, "kind")
    if (kind === "snapshot") {
      if (get(item, "resolvedRepositoryIdentityRoots") !== undefined) {
        // A refresh of the projects' repository names, which lists no threads.
        return ""
      }
      const snapshot = get(item, "snapshot")
      this.projects.clear()
      this.threads.clear()
      for (const project of list(snapshot, "projects")) {
        this.project(project)
      }
      for (const thread of list(snapshot, "threads")) {
        if (isObj(thread)) {
          this.threads.set(str(thread, "id"), new ThreadRow(thread))
        }
      }
      this.ready = true
    } else if (kind === "project.updated") {
      this.project(get(item, "project"))
    } else if (kind === "project.removed") {
      this.projects.delete(str(item, "projectId"))
    } else if (kind === "thread.updated") {
      const thread = get(item, "thread")
      if (isObj(thread)) {
        const id = str(thread, "id")
        if (str(item, "location") === "archive") {
          this.threads.delete(id)
        } else {
          const row = new ThreadRow(thread)
          row.workedAt = this.threads.get(id)?.workedAt ?? 0
          this.threads.set(id, row)
        }
        return id
      }
    } else if (kind === "thread.patched") {
      const id = str(item, "threadId")
      const row = this.threads.get(id)
      const patch = get(item, "patch")
      if (row && isObj(patch)) {
        for (const key of Object.keys(patch)) {
          row.raw[key] = patch[key]
        }
        return id
      }
    } else if (kind === "thread.removed") {
      this.threads.delete(str(item, "threadId"))
    }
    return ""
  }

  /** The listed threads of a section, the one with the newest activity first. */
  section(section: Section, now: number): ThreadRow[] {
    const rows: { row: ThreadRow; at: number }[] = []
    for (const row of this.threads.values()) {
      if (row.listed && row.section(now) === section) {
        const at =
          section === "settled"
            ? time(row.raw, "settledAt") || row.activity()
            : section === "working"
              ? Math.max(time(row.raw, "latestUserMessageAt"), time(row.raw, "createdAt"))
              : row.activity()
        rows.push({ row, at })
      }
    }
    rows.sort((left, right) => right.at - left.at || (left.row.id < right.row.id ? -1 : 1))
    return rows.map((item) => item.row)
  }
}

export function readProviders(raw: unknown[]): Provider[] {
  const out: Provider[] = []
  for (const item of raw) {
    const models: Model[] = []
    for (const model of list(item, "models")) {
      models.push({
        slug: str(model, "slug"),
        name: str(model, "name") || str(model, "slug"),
        isDefault: bool(model, "isDefault"),
        options: list(obj(model, "capabilities"), "optionDescriptors"),
      })
    }
    const commands: { name: string; detail: string }[] = []
    for (const command of list(item, "slashCommands")) {
      commands.push({ name: `/${str(command, "name")}`, detail: str(command, "description") })
    }
    for (const skill of list(item, "skills")) {
      if (get(skill, "enabled") !== false) {
        commands.push({ name: `$${str(skill, "name")}`, detail: str(skill, "description") })
      }
    }
    const id = str(item, "instanceId")
    const modes: string[] = []
    for (const mode of list(item, "supportedRuntimeModes")) {
      if (typeof mode === "string") {
        modes.push(mode)
      }
    }
    out.push({
      id,
      name: str(item, "displayName") || id,
      usable: bool(item, "enabled") && bool(item, "installed") && models.length > 0,
      problem: str(item, "message"),
      models,
      commands,
      modes,
      hasPlan: get(item, "showInteractionModeToggle") !== false,
    })
  }
  return out
}

/** One row of a thread's timeline. `rev` changes whenever what it draws does. */
export interface Item {
  id: string
  type: string
  status: string
  runId: string
  ordinal: number
  /** Whether it is this thread's own, rather than inherited from the one it was forked from. */
  local: boolean
  raw: Obj
  rev: number
}

let revision = 0

function itemOf(raw: Obj, local: boolean): Item {
  return {
    id: str(raw, "id"),
    type: str(raw, "type"),
    status: str(raw, "status"),
    runId: str(raw, "runId"),
    ordinal: num(raw, "ordinal"),
    local,
    raw,
    rev: ++revision,
  }
}

export interface Queued {
  runId: string
  text: string
}

const ACTIVE = ["preparing", "starting", "running", "waiting"]

/** One thread's timeline and what it is doing, kept current by its event stream. */
export class ThreadModel {
  id: string
  raw: Obj = {}
  items: Item[] = []
  runs = new Map<string, Obj>()
  requests = new Map<string, Obj>()
  /** What each user message says: a queued one has no row in the timeline until it is sent. */
  private messages = new Map<string, string>()
  context: Obj | null = null
  turns = 0
  cursor = ""
  hasMore = false
  loaded = false
  error = ""
  loadingHistory = false

  constructor(id: string) {
    this.id = id
  }

  /** Applies one stream item. False when the client lost track and must subscribe again. */
  apply(item: unknown): boolean {
    const kind = str(item, "kind")
    if (kind === "snapshot") {
      this.snapshot(item)
    } else if (kind === "event") {
      this.event(get(item, "event"))
    } else if (kind === "text-delta") {
      return this.delta(item)
    }
    return true
  }

  private snapshot(item: unknown): void {
    const projection = get(item, "projection")
    this.raw = obj(projection, "thread")
    this.items = []
    this.runs.clear()
    this.requests.clear()
    this.messages.clear()
    this.context = null
    this.turns = 0
    for (const run of list(projection, "runs")) {
      if (isObj(run)) {
        this.runs.set(str(run, "id"), run)
      }
    }
    for (const message of list(projection, "messages")) {
      this.takeMessage(message)
    }
    for (const request of list(projection, "runtimeRequests")) {
      if (isObj(request)) {
        this.requests.set(str(request, "id"), request)
      }
    }
    for (const thread of list(projection, "providerThreads")) {
      this.takeContext(thread)
    }
    for (const checkpoint of list(projection, "checkpoints")) {
      this.turns = Math.max(this.turns, num(checkpoint, "appRunOrdinal"))
    }
    this.prepend(list(projection, "visibleTurnItems"))
    this.cursor = str(item, "historyCursor")
    this.hasMore = bool(item, "hasMoreHistory") && this.cursor !== ""
    this.loaded = true
    this.error = ""
  }

  /** Puts a page of older rows before the ones already here. */
  prepend(rows: unknown[]): void {
    const known = new Set<string>()
    for (const item of this.items) {
      known.add(item.id)
    }
    const older: Item[] = []
    for (const row of rows) {
      const raw = get(row, "item")
      if (isObj(raw) && !known.has(str(raw, "id"))) {
        older.push(itemOf(raw, str(row, "visibility") === "local"))
      }
    }
    for (const item of this.items) {
      older.push(item)
    }
    this.items = older
  }

  private takeMessage(message: unknown): void {
    if (str(message, "role") === "user") {
      this.messages.set(str(message, "id"), str(message, "text"))
    }
  }

  private takeContext(thread: unknown): void {
    const usage = get(thread, "contextUsage")
    if (isObj(usage) && num(usage, "usedTokens") > 0) {
      this.context = usage
    }
  }

  private event(event: unknown): void {
    const type = str(event, "type")
    const payload = get(event, "payload")
    if (!isObj(payload)) {
      return
    }
    if (type === "turn-item.updated") {
      this.upsert(payload)
    } else if (type === "run.created" || type === "run.updated") {
      this.runs.set(str(payload, "id"), payload)
    } else if (type === "message.updated") {
      this.takeMessage(payload)
    } else if (type === "runtime-request.updated") {
      this.requests.set(str(payload, "id"), payload)
    } else if (type === "provider-thread.updated") {
      this.takeContext(payload)
    } else if (type === "checkpoint.captured") {
      this.turns = Math.max(this.turns, num(payload, "appRunOrdinal"))
    } else if (type.startsWith("thread.") && str(payload, "id") === this.id) {
      for (const key of Object.keys(payload)) {
        this.raw[key] = payload[key]
      }
    }
  }

  private indexOf(id: string): number {
    for (let index = this.items.length - 1; index >= 0; index--) {
      if (this.items[index]?.id === id) {
        return index
      }
    }
    return -1
  }

  private upsert(raw: Obj): void {
    const next = itemOf(raw, true)
    const found = this.indexOf(next.id)
    if (found >= 0) {
      const previous = this.items[found]
      if (previous && previous.ordinal === next.ordinal) {
        this.items[found] = next
        return
      }
      this.items.splice(found, 1)
    }
    let at = this.items.length
    while (at > 0) {
      const before = this.items[at - 1]
      if (!before || !before.local || before.ordinal <= next.ordinal) {
        break
      }
      at--
    }
    // An update to a row above the loaded window belongs to history that is not here yet.
    if (found < 0 && at === 0 && this.hasMore && this.items.length > 0) {
      return
    }
    this.items.splice(at, 0, next)
  }

  private delta(item: unknown): boolean {
    const target = str(item, "target")
    const id = target === "turn-item" ? str(item, "id") : str(item, "mirrorItemId")
    if (id === "") {
      return true
    }
    const found = this.indexOf(id)
    const existing = this.items[found]
    if (found < 0 || !existing) {
      return false
    }
    const field = existing.type === "proposed_plan" ? "markdown" : "text"
    const before = str(existing.raw, field)
    if (before.length !== num(item, "offset", -1)) {
      return false
    }
    existing.raw[field] = before + str(item, "chunk")
    if (bool(item, "done")) {
      existing.raw["streaming"] = false
      existing.raw["status"] = "completed"
      existing.raw["completedAt"] = str(item, "updatedAt") || str(item, "occurredAt")
      existing.status = "completed"
    }
    existing.rev = ++revision
    return true
  }

  /** The run the agent is on now, or null. */
  activeRun(): Obj | null {
    let active: Obj | null = null
    for (const run of this.runs.values()) {
      if (ACTIVE.includes(str(run, "status"))) {
        active = run
      }
    }
    return active
  }

  /** Messages waiting for the current turn to end, the next one first. */
  queued(): Queued[] {
    const out: { queued: Queued; position: number }[] = []
    for (const run of this.runs.values()) {
      if (str(run, "status") === "queued") {
        out.push({
          queued: { runId: str(run, "id"), text: this.messages.get(str(run, "userMessageId")) ?? "" },
          position: num(run, "queuePosition", num(run, "ordinal")),
        })
      }
    }
    out.sort((left, right) => left.position - right.position)
    return out.map((entry) => entry.queued)
  }

  /** Whether a row is part of the conversation: not queued, withdrawn, or rolled back. */
  shows(item: Item): boolean {
    const run = this.runs.get(item.runId)
    if (!run) {
      return true
    }
    const status = str(run, "status")
    if (status === "rolled_back") {
      return false
    }
    const held = status === "queued" || (status === "cancelled" && str(run, "startedAt") === "")
    return !(held && item.type === "user_message" && str(item.raw, "inputIntent") === "queued_turn")
  }

  /** The oldest request waiting for an answer, with the timeline row that explains it. */
  pendingRequest(): { request: Obj; item: Item } | null {
    for (const request of this.requests.values()) {
      if (str(request, "status") !== "pending") {
        continue
      }
      const id = str(request, "id")
      for (const item of this.items) {
        if (
          (item.type === "approval_request" || item.type === "user_input_request") &&
          str(item.raw, "requestId") === id
        ) {
          return { request, item }
        }
      }
    }
    return null
  }

  /** What was asked here, oldest first, for recall in the composer. */
  prompts(): string[] {
    const out: string[] = []
    for (const item of this.items) {
      const text = str(item.raw, "text")
      if (item.type === "user_message" && str(item.raw, "createdBy") === "user" && text !== "") {
        out.push(text)
      }
    }
    return out
  }
}
