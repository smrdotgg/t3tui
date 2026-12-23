import { plural } from "./format.ts"
import { bool, get, isObj, list, num, type Obj, obj, str, time } from "./json.ts"
import { placeAt } from "./order.ts"
import { sentMessage } from "./sent.ts"

export interface Project {
  id: string
  title: string
  root: string
  raw: Obj
}

export interface Model {
  slug: string
  name: string
  /** The service behind it, for a provider that has several, such as OpenCode Go. */
  from: string
  isDefault: boolean
  /** The model's options, such as its reasoning effort: T3 option descriptors. */
  options: unknown[]
}

export interface Provider {
  id: string
  name: string
  enabled: boolean
  usable: boolean
  problem: string
  models: Model[]
  commands: { name: string; detail: string }[]
  modes: string[]
  hasPlan: boolean
  /** How much of the account's limits is used. */
  limits: Limit[]
  limitsAt: number
  /** Why there are no limits to show, or what else to know of them. */
  limitsNote: string
  /** Set-aside resets the account can still use. */
  resets: number
  /** Names the account, to tell when two agents share one. Never shown. */
  account: string
  plan: string
  /** The kind of agent, as the server names it. */
  driver: string
}

export interface Limit {
  /** "session" for the short one, "weekly", "monthly" or "other". */
  kind: string
  label: string
  used: number
  resetsAt: number
  /** How long the window is, or 0. */
  minutes: number
}

/** `waiting` is between turns: the agent goes on by itself when its background work ends. */
export type Attention = "approval" | "input" | "working" | "waiting" | "failed" | "done" | "idle"
export type Section = "pinned" | "active" | "working" | "snoozed" | "settled"

/** The sections a person can arrange. */
export const MOVABLE: Section[] = ["pinned", "active", "working"]
/** How far the server's clock may be from this one. T3 Code allows for the same. */
export const SKEW_MS = 60_000

/** A run can end just before the next one starts, so a thread stays among the working this long. */
const LINGER_MS = 2_000

/** Whether background work keeps its thread from being done. A dev server left running does not. */
function holds(task: unknown): boolean {
  const kind = str(task, "kind")
  return bool(task, "awaited") || kind === "subagent" || kind === "background_task"
}

const LIVE = ["preparing", "starting", "running", "waiting"]

/** What a thread wants from a person. */
export interface Ask {
  kind: "approval" | "input"
  /** New for each thing asked. */
  key: string
  /** Whether no agent could answer it either. */
  personal: boolean
}

/** What a thread asks by itself. Refreshing a sign-in goes on without a person. */
function ownRequest(raw: Obj): Ask | null {
  const request = get(raw, "pendingRuntimeRequest")
  const kind = str(request, "kind")
  if (!isObj(request) || kind === "auth_refresh") {
    return null
  }
  return { kind: kind === "user_input" ? "input" : "approval", key: str(request, "id"), personal: bool(request, "userOnly") }
}

/** Background work that only a person can finish, such as a sign-in: the one marked last. */
function personalTask(raw: Obj): Ask | null {
  let key = ""
  let latest = ""
  for (const task of list(raw, "pendingBackgroundTasks")) {
    const at = str(task, "needsUserActionAt")
    if (bool(task, "needsUserAction") && (key === "" || at >= latest)) {
      latest = at
      key = `${str(task, "taskId")}@${at}`
    }
  }
  return key === "" ? null : { kind: "input", key, personal: true }
}

/** A thread's row, as the server's shell stream sends it. Reads its raw fields on demand. */
export class ThreadRow {
  raw: Obj
  /** What its agents and side chats want from a person. */
  below: Ask | null = null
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

  /** The latest run's status, or that of an older one which still works while the latest is queued. */
  get status(): string {
    return str(this.raw, "activityRunStatus") || str(this.raw, "status")
  }

  get working(): boolean {
    const status = this.status
    return status === "preparing" || status === "starting" || status === "running" || status === "queued"
  }

  /** Whether an agent is at work in it, who could answer what its own agents ask. */
  get live(): boolean {
    const now = get(this.raw, "activityRunStatus")
    // Older servers leave it out, and newer ones send null when nothing works.
    return now === undefined ? LIVE.includes(this.status) : now !== null
  }

  attention(): Attention {
    const asked = this.asks()
    if (asked !== null) {
      return asked.kind
    }
    if (this.working || this.status === "waiting") {
      return this.status === "running" && bool(this.raw, "blockedOnThreadWait") ? "waiting" : "working"
    }
    const finished = time(this.raw, "latestRunCompletedAt")
    const unseen = finished > 0 && finished > time(this.raw, "lastVisitedAt")
    if (this.status === "failed") {
      return unseen ? "failed" : "idle"
    }
    if (this.held().length > 0) {
      return "waiting"
    }
    const quiet = this.status === "interrupted" || this.status === "cancelled" || str(this.raw, "lastVisitedAt") === ""
    return unseen && !quiet && !bool(this.raw, "latestRunQuiet") ? "done" : "idle"
  }

  /** What it wants from a person, for itself first and then for what it started. */
  asks(): Ask | null {
    const own = ownRequest(this.raw)
    const below = this.below
    if (own !== null && (own.kind === "approval" || below === null || below.kind === "input")) {
      return own
    }
    return below !== null && below.kind === "approval" ? below : (personalTask(this.raw) ?? below)
  }

  /** Whether the agent waits for something only a person can finish, such as a sign-in. */
  needsPerson(): boolean {
    return personalTask(this.raw) !== null
  }

  /** The background work the agent goes on after. */
  held(): unknown[] {
    return list(this.raw, "pendingBackgroundTasks").filter(holds)
  }

  /** What a waiting thread waits for, in a few words. */
  waitsFor(): string {
    const tasks = this.held()
    const agents = tasks.filter((task) => str(task, "kind") === "subagent").length
    if (agents > 0 && agents === tasks.length) {
      return `Waiting for ${plural(agents, "agent")}`
    }
    return this.working ? "Waiting for another thread" : "Waiting for background work"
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
    if (attention === "working" || attention === "waiting") {
      this.workedAt = now
      return "working"
    }
    return this.lingers(now) ? "working" : "active"
  }

  /** Not a side chat, which stays with its thread, nor one on its way to another machine. */
  canMove(): boolean {
    const handoff = str(get(this.raw, "handoff"), "state")
    return this.listed && (handoff === "" || handoff === "failed")
  }

  /** Not while someone is needed: it would come back at once. */
  canSnooze(): boolean {
    return this.attention() !== "approval"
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

  /** The time a section goes by where nobody arranged it. */
  since(section: Section): number {
    return section === "settled"
      ? time(this.raw, "settledAt") || this.activity()
      : section === "working"
        ? Math.max(time(this.raw, "latestUserMessageAt"), time(this.raw, "createdAt"))
        : this.activity()
  }

  /** Where it is in its section: where a person put it, until something new happens in it, and else by time. */
  place(section: Section): string {
    if (section === "pinned") {
      return str(this.raw, "pinOrderKey")
    }
    const at = this.since(section)
    const own = MOVABLE.includes(section) ? str(this.raw, "activeOrderKey") : ""
    const moved = time(this.raw, "activeOrderAt")
    if (own === "" || moved === 0 || at > moved) {
      return placeAt(at)
    }
    // One at the top does not stay above what comes later.
    const top = placeAt(moved + SKEW_MS)
    return own < top ? top : own
  }

  /** Whether the thread belongs in the list, rather than under the thread that started it. */
  get listed(): boolean {
    const lineage = obj(this.raw, "lineage")
    return (
      str(lineage, "relationshipToParent") !== "subagent" &&
      get(lineage, "workflowStep") !== true &&
      !bool(lineage, "sideChat") &&
      str(this.raw, "archivedAt") === "" &&
      str(this.raw, "deletedAt") === ""
    )
  }
}

/** What an agent another one started, or a side chat, asks that the thread above should show. */
function asksAbove(row: ThreadRow): Ask | null {
  const lineage = get(row.raw, "lineage")
  if (bool(lineage, "sideChat")) {
    return ownRequest(row.raw) ?? personalTask(row.raw)
  }
  // One the provider runs itself asks on its parent already.
  if (str(lineage, "relationshipToParent") !== "subagent" || str(row.raw, "creationSource") === "provider") {
    return null
  }
  const own = ownRequest(row.raw)
  return own !== null && (row.live || own.personal) ? own : personalTask(row.raw)
}

/** Whether the agent above has yet to see a question, and may answer it. It is woken for each. */
function mayAnswer(above: ThreadRow, askedAt: number): boolean {
  if (above.live || str(above.raw, "status") === "queued") {
    return true
  }
  const status = above.status
  const stopped = status === "interrupted" || status === "cancelled"
  return time(above.raw, "latestRunRequestedAt") < askedAt && !(stopped && time(above.raw, "latestRunCompletedAt") >= askedAt)
}

function stronger(left: Ask | null, right: Ask): Ask {
  const rank = (ask: Ask) => (ask.kind === "approval" ? 2 : ask.personal ? 1 : 0)
  return left === null || rank(right) > rank(left) ? right : left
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

  /** The listed thread a thread belongs to: itself, or the one whose agent or side chat it is. */
  ancestor(id: string): ThreadRow | null {
    let row = this.threads.get(id)
    for (let hops = 0; row && !row.listed && hops < 20; hops++) {
      row = this.threads.get(str(get(row.raw, "lineage"), "parentThreadId"))
    }
    return row ?? null
  }

  /** Hands what agents and side chats ask up to the threads above. Returns those it changed. */
  private roll(): string[] {
    const found = new Map<string, Ask>()
    for (const row of this.threads.values()) {
      if (!isObj(get(row.raw, "pendingRuntimeRequest")) && list(row.raw, "pendingBackgroundTasks").length === 0) {
        continue
      }
      const lineage = get(row.raw, "lineage")
      let id = str(lineage, "parentThreadId")
      const ask = id === "" || str(row.raw, "archivedAt") !== "" || str(row.raw, "deletedAt") !== "" ? null : asksAbove(row)
      if (ask === null) {
        continue
      }
      if (bool(lineage, "sideChat")) {
        found.set(id, stronger(found.get(id) ?? null, ask))
        continue
      }
      const askedAt = time(get(row.raw, "pendingRuntimeRequest"), "createdAt")
      const question = ask.kind === "input" && !ask.personal
      const first = this.threads.get(id)
      if (question && first && askedAt > 0 && mayAnswer(first, askedAt)) {
        continue
      }
      for (let hops = 0; id !== "" && hops < 20; hops++) {
        const above = this.threads.get(id)
        if (question && (!above || above.live)) {
          break
        }
        found.set(id, stronger(found.get(id) ?? null, ask))
        const next = above ? get(above.raw, "lineage") : null
        id = str(next, "relationshipToParent") === "subagent" || bool(next, "sideChat") ? str(next, "parentThreadId") : ""
      }
    }
    const changed: string[] = []
    for (const row of this.threads.values()) {
      const next = found.get(row.id) ?? null
      if ((next?.key ?? "") !== (row.below?.key ?? "") || (next?.kind ?? "") !== (row.below?.kind ?? "")) {
        changed.push(row.id)
      }
      row.below = next
    }
    return changed
  }

  /** Applies one stream item and returns the ids of the threads it changed. */
  apply(item: unknown): string[] {
    const id = this.take(item)
    const above = this.roll()
    return id === "" || above.includes(id) ? above : [id, ...above]
  }

  private take(item: unknown): string {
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
          const known = this.threads.get(id)
          row.workedAt = known?.workedAt ?? 0
          row.below = known?.below ?? null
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

  /** The listed threads of a section: as a person arranged them, and else the newest activity first. */
  section(section: Section, now: number): ThreadRow[] {
    const rows: { row: ThreadRow; place: string }[] = []
    for (const row of this.threads.values()) {
      if (row.listed && row.section(now) === section) {
        // Pinned threads without a place are below those with one, the newest first.
        rows.push({ row, place: row.place(section) || `~${placeAt(time(row.raw, "createdAt"))}` })
      }
    }
    rows.sort((left, right) => (left.place < right.place ? -1 : left.place > right.place ? 1 : left.row.id < right.row.id ? -1 : 1))
    return rows.map((item) => item.row)
  }
}

function limitsNote(usage: unknown, windows: number): string {
  if (!isObj(usage)) {
    return ""
  }
  if (bool(usage, "needsUsageAccess")) {
    return "T3 Code may not read these yet: the Cost view asks you about it."
  }
  const without = obj(usage, "unavailable")
  const reason = str(without, "reason")
  if (reason === "unsupported") {
    return str(without, "message") || "This account has no subscription limits."
  }
  if (reason === "probeFailed") {
    return str(without, "message") || "Could not read the limits."
  }
  if (bool(usage, "zeroSpendCap")) {
    return "Extra spending is off: its monthly cap is $0."
  }
  return windows === 0 ? "No limits reported." : ""
}

export function readProviders(raw: unknown[]): Provider[] {
  const out: Provider[] = []
  for (const item of raw) {
    const models: Model[] = []
    for (const model of list(item, "models")) {
      models.push({
        slug: str(model, "slug"),
        name: str(model, "name") || str(model, "slug"),
        from: str(model, "subProvider"),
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
    const limits: Limit[] = []
    const usage = get(item, "usageLimits")
    for (const window of list(usage, "windows")) {
      limits.push({
        kind: str(window, "kind"),
        label: str(window, "label"),
        used: num(window, "usedPercent"),
        resetsAt: time(window, "resetsAt"),
        minutes: num(window, "windowDurationMins"),
      })
    }
    const auth = get(item, "auth")
    const driver = str(item, "driver")
    const email = str(auth, "email").trim().toLowerCase()
    out.push({
      id,
      name: str(item, "displayName") || id,
      enabled: bool(item, "enabled"),
      usable: bool(item, "enabled") && bool(item, "installed") && models.length > 0,
      problem: str(item, "message"),
      models,
      commands,
      modes,
      hasPlan: get(item, "showInteractionModeToggle") !== false,
      limits,
      limitsAt: time(usage, "checkedAt"),
      limitsNote: limitsNote(usage, limits.length),
      resets: num(get(usage, "resetCredits"), "availableCount"),
      account: email === "" ? "" : `${driver}:${email}`,
      plan: str(auth, "label"),
      driver,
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

function itemOf(from: Obj, local: boolean): Item {
  // What an agent shows a person on purpose is a message, and not one of its steps.
  const sent = str(from, "type") === "dynamic_tool" ? sentMessage(from) : ""
  const raw = sent === "" ? from : { ...from, text: sent }
  return {
    id: str(raw, "id"),
    type: sent === "" ? str(raw, "type") : "sent_message",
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

/** An agent this thread started. */
export interface Agent {
  id: string
  title: string
  status: string
  /** Its own thread, or "" when its provider keeps it to itself. */
  threadId: string
  runId: string
  model: string
  progress: string
  startedAt: number
  endedAt: number
  /** Whether T3 Code runs it, and not the provider. */
  own: boolean
  raw: Obj
}

export function active(agent: Agent): boolean {
  return agent.status === "pending" || agent.status === "running" || agent.status === "waiting"
}

/** A command, monitor or other work that goes on in the background of a thread. */
export interface Background {
  id: string
  label: string
  /** The command it runs, or "". */
  command: string
  /** Its row in the timeline, where that is loaded. */
  itemId: string
  /** The thread that started it: an agent can leave work running in this one. */
  threadId: string
  /** The page of the pull request it watches. */
  url: string
  /** Whether the agent goes on once it ends. */
  awaited: boolean
  /** Whether only a person can end it. */
  needsPerson: boolean
  startedAt: number
}

/** Runs whose own steps are the agent's work of the moment, and not in its background. */
const FOREGROUND = ["queued", "preparing", "starting", "running"]
const WATCH = "pull-request-watch:"

const nativeId = (raw: unknown) => str(get(raw, "nativeItemRef"), "nativeId")
const watchId = (link: unknown) => `${WATCH}${str(link, "host").toLowerCase()}/${str(link, "repository").toLowerCase()}#${num(link, "number")}`

function kindLabel(kind: string): string {
  return kind === "command" ? "Command" : kind === "monitor" ? "Monitor" : "Background task"
}

export interface Step {
  text: string
  status: string
}

/** One thread's timeline and what it is doing, kept current by its event stream. */
export class ThreadModel {
  id: string
  raw: Obj = {}
  items: Item[] = []
  runs = new Map<string, Obj>()
  requests = new Map<string, Obj>()
  /** What each user message says: a queued one has no row in the timeline until it is sent. */
  private messages = new Map<string, string>()
  private subagents = new Map<string, Obj>()
  private plans = new Map<string, Obj>()
  private providers = new Map<string, Obj>()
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
    this.subagents.clear()
    this.plans.clear()
    this.providers.clear()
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
    for (const agent of list(projection, "subagents")) {
      if (isObj(agent)) {
        this.subagents.set(str(agent, "id"), agent)
      }
    }
    for (const plan of list(projection, "plans")) {
      if (isObj(plan)) {
        this.plans.set(str(plan, "id"), plan)
      }
    }
    for (const thread of list(projection, "providerThreads")) {
      this.takeProvider(thread)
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

  private takeProvider(thread: unknown): void {
    if (isObj(thread)) {
      this.providers.set(str(thread, "id"), thread)
    }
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
    } else if (type === "subagent.updated") {
      this.subagents.set(str(payload, "id"), payload)
    } else if (type === "plan.updated") {
      this.plans.set(str(payload, "id"), payload)
    } else if (type === "provider-thread.updated") {
      this.takeProvider(payload)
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

  /** The agents this thread started: those at work first, then the ones that ended last. */
  agents(): Agent[] {
    const out: Agent[] = []
    for (const raw of this.subagents.values()) {
      const state = str(raw, "status")
      const prompt = str(raw, "prompt").trim().split("\n")[0] ?? ""
      out.push({
        id: str(raw, "id"),
        title: str(raw, "title") || prompt || "Agent",
        // One its provider keeps alive for later is not done yet.
        status: state === "idle" && bool(raw, "parked") ? "waiting" : state,
        threadId: str(raw, "childThreadId"),
        runId: str(raw, "runId"),
        model: str(raw, "executedModel") || str(raw, "model"),
        progress: str(raw, "progress"),
        startedAt: time(raw, "startedAt"),
        endedAt: time(raw, "completedAt") || time(raw, "updatedAt"),
        own: str(raw, "origin") === "app_owned",
        raw,
      })
    }
    out.sort((left, right) => {
      const working = Number(active(right)) - Number(active(left))
      return working !== 0 ? working : active(left) ? left.startedAt - right.startedAt : right.endedAt - left.endedAt
    })
    return out
  }

  /**
   * What runs in the background: first what waits for a person, then what the agent waits for.
   * `row` is the thread as the server lists it. That has all of it, but nothing during a turn.
   */
  background(row: Obj | null): Background[] {
    const out: Background[] = []
    for (const task of row !== null && this.activeRun() === null ? list(row, "pendingBackgroundTasks") : this.unlisted()) {
      const id = str(task, "taskId")
      // The agents have a list of their own.
      if (id === "" || str(task, "kind") === "subagent") {
        continue
      }
      const key = str(task, "itemId")
      const native = str(task, "nativeItemId") || id
      const item = this.items.findLast((one) => (key === "" ? one.id === native || nativeId(one.raw) === native : one.id === key))
      const command = str(task, "command").trim() || (item?.type === "command_execution" ? str(item.raw, "input").trim() : "")
      const label = str(task, "description").trim() || command || kindLabel(str(task, "kind"))
      const link = id.startsWith(WATCH) ? list(this.raw, "pullRequests").find((one) => watchId(one) === id) : undefined
      out.push({
        id,
        label,
        command,
        itemId: item?.id ?? "",
        threadId: str(task, "sourceThreadId") || this.id,
        url: str(link, "url"),
        awaited: holds(task),
        needsPerson: bool(task, "needsUserAction"),
        startedAt: time(item?.raw, "startedAt"),
      })
    }
    const rank = (one: Background) => (one.needsPerson ? 0 : one.awaited ? 1 : 2)
    return out.sort((left, right) => rank(left) - rank(right))
  }

  /** The background work of a thread in a turn, put together as T3 Code does it. */
  private unlisted(): unknown[] {
    const status = (runId: string) => str(this.runs.get(runId), "status")
    const steps = new Set<string>()
    for (const item of this.items) {
      if (item.local && FOREGROUND.includes(status(item.runId)) && nativeId(item.raw) !== "") {
        steps.add(nativeId(item.raw))
      }
    }
    const out: unknown[] = []
    const known = new Set<string>()
    const current = str(this.raw, "activeProviderThreadId")
    for (const provider of this.providers.values()) {
      for (const task of current === "" || str(provider, "id") === current ? list(provider, "pendingBackgroundTasks") : []) {
        const id = str(task, "taskId")
        if (!steps.has(id) && !known.has(id)) {
          out.push(task)
          for (const name of [id, str(task, "itemId"), str(task, "nativeItemId")]) {
            known.add(name)
          }
        }
      }
    }
    // Left running by an earlier turn, and only known by its row.
    for (const item of this.items) {
      const works = item.status === "running" || item.status === "pending" || item.status === "waiting"
      const kind = item.type === "command_execution" ? (bool(item.raw, "monitor") ? "monitor" : "command") : item.type === "dynamic_tool" ? "background_task" : ""
      if (!item.local || !works || kind === "" || FOREGROUND.includes(status(item.runId)) || status(item.runId) === "rolled_back" || bool(get(item.raw, "input"), "persistent")) {
        continue
      }
      const id = nativeId(item.raw) || item.id
      if (!known.has(id) && !known.has(item.id)) {
        known.add(id)
        out.push({ taskId: id, kind, itemId: item.id, description: str(item.raw, "title") || (kind === "background_task" ? str(item.raw, "toolName") : "") })
      }
    }
    for (const link of list(this.raw, "pullRequests")) {
      const watch = get(link, "watch")
      if (isObj(watch) && str(link, "source") !== "stack-dismissed") {
        const merged = str(watch, "until") === "merged" || str(get(link, "snapshot"), "state") === "merged"
        out.push({ taskId: watchId(link), kind: "monitor", description: `Watching pull request #${num(link, "number")}`, awaited: get(watch, "checksPending") !== false || merged })
      }
    }
    return out
  }

  /** The agent's newest list of things to do. */
  steps(): Step[] {
    let latest: Obj | null = null
    let at = -1
    for (const plan of this.plans.values()) {
      const ordinal = num(this.runs.get(str(plan, "runId")), "ordinal", -1)
      if (str(plan, "kind") === "todo_list" && str(plan, "status") !== "superseded" && ordinal >= at) {
        latest = plan
        at = ordinal
      }
    }
    // The server never closes a list, so a step can still say it runs after its turn ended.
    const live = this.activeRun() !== null
    return list(latest, "steps").map((step) => {
      const status = str(step, "status")
      return { text: str(step, "text"), status: status === "running" && !live ? "pending" : status }
    })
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
