import type { App } from "./app.ts"
import { saveConfig } from "./config.ts"
import { clean, plural } from "./format.ts"
import { bool, get, isObj, list, num, type Obj, obj, str, time } from "./json.ts"
import { CallError } from "./rpc.ts"
import type { Limit, Provider } from "./store.ts"
import { timeZone } from "./zone.ts"

export type Metric = "cost" | "tokens" | "limits"

export const METRICS: { id: Metric; label: string }[] = [
  { id: "cost", label: "Cost" },
  { id: "tokens", label: "Tokens" },
  { id: "limits", label: "Limits" },
]

export const PERIODS: { days: number; label: string }[] = [
  { days: 1, label: "24 hours" },
  { days: 7, label: "7 days" },
  { days: 30, label: "30 days" },
  { days: 90, label: "90 days" },
]

/** The agents whose use a server counts, in the order they stack. Each keeps its color. */
export const AGENTS: { kind: string; name: string }[] = [
  { kind: "codex", name: "Codex" },
  { kind: "claude", name: "Claude Code" },
  { kind: "opencode", name: "OpenCode" },
  { kind: "cursor", name: "Cursor" },
  { kind: "antigravity", name: "Antigravity" },
  { kind: "grok", name: "Grok" },
  { kind: "pi", name: "Pi" },
  { kind: "muse", name: "Muse Code" },
  { kind: "", name: "Other" },
]
const OTHER = AGENTS.length - 1

const HOUR = 3_600_000
const STALE_MS = 5 * 60_000
/** The summaries this can add up: what a number means has not changed between them. */
const OLDEST = 4
const NEWEST = 6
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"]

/** An hour or a day: what each agent used in it, by its place in `AGENTS`. */
export interface Slot {
  label: string
  cost: number[]
  tokens: number[]
}

export interface AgentUse {
  index: number
  cost: number
  tokens: number
  sessions: number
}

export interface ModelUse {
  index: number
  model: string
  cost: number
  tokens: number
  /** What went in, and how much of that came from the cache. */
  input: number
  cached: number
  records: number
  unpriced: number
}

/** An agent whose files T3 Code may only read once a person says so. */
export interface Asked {
  id: string
  driver: string
  name: string
  /** What it would read. */
  reads: string
}

export interface Summary {
  days: number
  readAt: number
  /** Whether the server still reads newer files. */
  refreshing: boolean
  cost: number
  tokens: number
  input: number
  cached: number
  written: number
  output: number
  thinking: number
  sessions: number
  records: number
  unpriced: number
  savings: number
  savingsKnown: "all" | "some" | "none"
  costs: { input: number; cached: number; written: number; output: number; rest: number }
  /** What was spent in a faster mode, and how much of it the speed alone cost. */
  fast: number
  premium: number
  agents: AgentUse[]
  models: ModelUse[]
  slots: Slot[]
  notes: string[]
  asked: Asked[]
}

// Numbers

export function usd(value: number): string {
  if (value > 0 && value < 0.005) {
    return "<$0.01"
  }
  const [whole = "0", cents = "00"] = Math.abs(value).toFixed(2).split(".")
  return `${value < 0 ? "-" : ""}$${grouped(whole)}.${cents}`
}

export function grouped(digits: string): string {
  return digits.replace(/\B(?=(\d{3})+$)/g, ",")
}

/** Three digits and a unit: `812`, `4.61K`, `38.2M`, `1.2B`. */
export function amount(value: number): string {
  const whole = Math.round(value)
  if (Math.abs(whole) < 1000) {
    return String(whole)
  }
  let unit = 1
  while (unit < 4 && Math.abs(value) / 1000 ** unit >= 999.5) {
    unit++
  }
  const scaled = value / 1000 ** unit
  const size = Math.abs(scaled)
  const fixed = scaled.toFixed(size >= 99.95 ? 0 : size >= 9.995 ? 1 : 2)
  return `${fixed.includes(".") ? fixed.replace(/\.?0+$/, "") : fixed}${"KMBT".charAt(unit - 1)}`
}

/** A share that never reads as none or as all unless it is. */
export function percent(share: number): string {
  const value = share * 100
  if (value > 0 && value < 0.1) {
    return "<0.1%"
  }
  if (value < 100 && value > 99.9) {
    return ">99.9%"
  }
  return `${value.toFixed(1)}%`
}

/** The end of an axis and the marks on it, in steps of 1, 2 or 5. */
export function scale(peak: number, count: number, least: number): { max: number; ticks: number[] } {
  if (peak <= 0) {
    return { max: 0, ticks: [] }
  }
  const raw = peak / count
  const size = 10 ** Math.floor(Math.log10(raw))
  const part = raw / size
  const step = Math.max((part > 5 ? 10 : part > 2 ? 5 : part > 1 ? 2 : 1) * size, least)
  const steps = Math.ceil(peak / step - 1e-9)
  const ticks: number[] = []
  for (let index = 1; index <= steps; index++) {
    ticks.push(index * step)
  }
  return { max: steps * step, ticks }
}

export function sum(values: number[]): number {
  let total = 0
  for (const value of values) {
    total += value
  }
  return total
}

// Reading a summary

const two = (value: number) => String(value).padStart(2, "0")
const dayOf = (at: Date) => `${at.getFullYear()}-${two(at.getMonth() + 1)}-${two(at.getDate())}`

export function dayLabel(day: string): string {
  const parts = day.split("-")
  return `${MONTHS[Number(parts[1] ?? "1") - 1] ?? ""} ${Number(parts[2] ?? "1")}`
}

/** The days up to and with today, by the calendar: a day can have 23 or 25 hours. */
export function daysUntil(now: number, days: number): string[] {
  const today = new Date(now)
  const out: string[] = []
  for (let back = days - 1; back >= 0; back--) {
    out.push(new Date(Date.UTC(today.getFullYear(), today.getMonth(), today.getDate() - back)).toISOString().slice(0, 10))
  }
  return out
}

export function windowOf(days: number, now: number): Obj {
  if (days === 1) {
    const until = Math.floor(now / 60_000) * 60_000
    const since = until - 24 * HOUR
    return {
      sinceDay: dayOf(new Date(since)),
      untilDay: dayOf(new Date(until)),
      timeZone: timeZone(),
      resolution: "hour",
      sinceTime: new Date(since).toISOString(),
      untilTime: new Date(until).toISOString(),
    }
  }
  const all = daysUntil(now, days)
  return { sinceDay: all[0] ?? "", untilDay: all[all.length - 1] ?? "", timeZone: timeZone() }
}

function emptySlots(raw: unknown, days: number, now: number): { slots: Slot[]; first: number; names: Map<string, number> } {
  const slots: Slot[] = []
  const names = new Map<string, number>()
  const add = (label: string) => {
    slots.push({ label, cost: AGENTS.map(() => 0), tokens: AGENTS.map(() => 0) })
  }
  if (days === 1) {
    const start = new Date(now - 24 * HOUR)
    start.setMinutes(0, 0, 0)
    const first = start.getTime()
    for (let at = first; at <= now; at += HOUR) {
      const hour = new Date(at)
      add(`${two(hour.getHours())}:${two(hour.getMinutes())}`)
    }
    return { slots, first, names }
  }
  // The server's own days, so a summary asked for before midnight still lines up after it.
  const last = str(raw, "untilDay").split("-").map(Number)
  const until = last.length === 3 ? new Date(last[0] ?? 0, (last[1] ?? 1) - 1, last[2] ?? 1, 12).getTime() : now
  for (const day of daysUntil(until, days)) {
    names.set(day, slots.length)
    add(dayLabel(day))
  }
  return { slots, first: 0, names }
}

const RANK = ["ok", "partial", "failed"]

/** Adds up what a server read. `now` is when it was asked. */
export function readSummary(raw: unknown, days: number, now: number): Summary {
  const out: Summary = {
    days,
    readAt: time(raw, "readAt") || now,
    refreshing: false,
    cost: 0,
    tokens: 0,
    input: 0,
    cached: 0,
    written: 0,
    output: 0,
    thinking: 0,
    sessions: 0,
    records: 0,
    unpriced: 0,
    savings: 0,
    savingsKnown: "none",
    costs: { input: 0, cached: 0, written: 0, output: 0, rest: 0 },
    fast: 0,
    premium: 0,
    agents: AGENTS.map((_, index) => ({ index, cost: 0, tokens: 0, sessions: 0 })),
    models: [],
    slots: [],
    notes: [],
    asked: [],
  }
  const indexOf = (kind: string) => {
    const found = AGENTS.findIndex((agent) => agent.kind === kind)
    return found < 0 ? OTHER : found
  }

  // One folder can be reached twice, and only its best reading counts.
  const taken = new Set<string>()
  const whole = new Set<string>()
  const folders = new Set<string>()
  const notes = new Set<string>()
  const sources = list(raw, "sources")
  for (const wanted of RANK) {
    for (const source of sources) {
      if (str(source, "status") !== wanted) {
        continue
      }
      const print = get(source, "fingerprint")
      const kind = str(print, "provider")
      const home = str(print, "resolvedHomePath")
      const key = `${kind}\n${str(print, "hostId")}\n${home}\n${str(print, "volumeId")}`
      const physical = str(print, "physicalSourceId")
      if (taken.has(key) || (physical !== "" && taken.has(`${kind}\n${physical}`))) {
        continue
      }
      taken.add(key)
      if (physical !== "") {
        taken.add(`${kind}\n${physical}`)
      }
      whole.add(kind)
      folders.add(`${kind}\n${home}`)
      const count = num(source, "distinctSessions")
      out.sessions += count
      const agent = out.agents[indexOf(kind)]
      if (agent) {
        agent.sessions += count
      }
    }
  }
  for (const source of sources) {
    out.refreshing ||= bool(source, "refreshing")
    const message = clean(str(source, "message"))
    const status = str(source, "status")
    if (message !== "" && (status === "partial" || status === "failed" || str(get(source, "fingerprint"), "provider") === "cursor")) {
      notes.add(message)
    }
  }

  const { slots, first, names } = emptySlots(raw, days, now)
  const models = new Map<string, ModelUse>()
  let cachedKnown = false
  let cachedUnknown = false
  let split = 0
  for (const bucket of list(raw, "buckets")) {
    const kind = str(bucket, "provider")
    const path = str(bucket, "sourcePath")
    if (path === "" ? !whole.has(kind) : !folders.has(`${kind}\n${path}`)) {
      continue
    }
    const index = indexOf(kind)
    const totals = obj(bucket, "totals")
    const input = num(totals, "uncachedInputTokens")
    const cached = num(totals, "cachedInputTokens")
    const written = num(totals, "cacheCreationTokens")
    const output = num(totals, "outputTokens")
    const tokens = input + cached + written + output
    const cost = num(bucket, "costUsd")
    const records = num(bucket, "records")
    const unpriced = num(bucket, "unpricedRecords")
    out.cost += cost
    out.tokens += tokens
    out.input += input
    out.cached += cached
    out.written += written
    out.output += output
    // Already in the output.
    out.thinking += Math.min(output, num(totals, "reasoningTokens"))
    out.records += records
    out.unpriced += unpriced
    out.fast += num(bucket, "fastCostUsd") + num(bucket, "ultrafastCostUsd")
    out.premium += num(bucket, "speedPremiumUsd")
    const parts = obj(bucket, "categoryCostUsd")
    out.costs.input += num(parts, "input")
    out.costs.cached += num(parts, "cacheRead")
    out.costs.written += num(parts, "cacheWrite")
    out.costs.output += num(parts, "output")
    split += num(parts, "input") + num(parts, "cacheRead") + num(parts, "cacheWrite") + num(parts, "output")
    if (cached > 0) {
      const saved = num(bucket, "cacheSavingsUsd")
      out.savings += saved
      const priced = num(bucket, "pricedCachedInputTokens", unpriced === 0 && saved !== 0 ? cached : 0)
      cachedKnown ||= priced > 0
      cachedUnknown ||= priced < cached
    }
    const agent = out.agents[index]
    if (agent) {
      agent.cost += cost
      agent.tokens += tokens
    }
    const name = clean(str(bucket, "model"))
    const key = `${kind}\n${name}`
    const model = models.get(key) ?? { index, model: name, cost: 0, tokens: 0, input: 0, cached: 0, records: 0, unpriced: 0 }
    model.cost += cost
    model.tokens += tokens
    model.input += input + cached + written
    model.cached += cached
    model.records += records
    model.unpriced += unpriced
    models.set(key, model)
    const place = days === 1 ? Math.floor((time(bucket, "hourStart") - first) / HOUR) : (names.get(str(bucket, "day")) ?? -1)
    const slot = place >= 0 && place < slots.length ? slots[place] : undefined
    if (slot) {
      slot.cost[index] = (slot.cost[index] ?? 0) + cost
      slot.tokens[index] = (slot.tokens[index] ?? 0) + tokens
    }
  }
  const rest = out.cost - split
  out.costs.rest = rest >= 0.005 ? rest : 0
  out.savingsKnown = out.records === 0 || (cachedUnknown && !cachedKnown) ? "none" : cachedUnknown ? "some" : "all"
  out.agents = out.agents.filter((agent) => agent.tokens > 0 || agent.cost > 0 || agent.sessions > 0)
  out.models = [...models.values()]
  out.slots = slots
  for (const asked of list(raw, "accessRequests")) {
    const driver = str(asked, "driver")
    out.asked.push({ id: str(asked, "instanceId"), driver, name: AGENTS[indexOf(str(asked, "provider"))]?.name ?? driver, reads: readsOf(driver) })
  }
  out.notes = [...notes]
  return out
}

function readsOf(driver: string): string {
  switch (driver) {
    case "claudeAgent":
    case "grok":
    case "antigravity":
      return "Session history and sign-in"
    case "opencode":
      return "Usage database and Go key"
    case "cursor":
      return "Account usage from Cursor"
    default:
      return "Session history"
  }
}

/** Why a summary cannot be added up, or "". */
export function versionProblem(raw: unknown): string {
  const version = num(raw, "contractVersion")
  if (version < OLDEST) {
    return "The server's T3 Code is too old to show its usage here. Update it."
  }
  return version > NEWEST ? "The server's T3 Code counts usage in a newer way. Run t3tui update." : ""
}

/** Slots side by side as one, for a chart with less room than slots. The newest group is whole. */
export function groupSlots(slots: Slot[], size: number): Slot[] {
  if (size <= 1) {
    return slots
  }
  const out: Slot[] = []
  for (let end = slots.length; end > 0; end -= size) {
    const part = slots.slice(Math.max(0, end - size), end)
    const from = part[0]?.label ?? ""
    const to = part[part.length - 1]?.label ?? ""
    const slot: Slot = { label: from === to ? from : `${from} – ${to}`, cost: AGENTS.map(() => 0), tokens: AGENTS.map(() => 0) }
    for (const item of part) {
      for (let index = 0; index < AGENTS.length; index++) {
        slot.cost[index] = (slot.cost[index] ?? 0) + (item.cost[index] ?? 0)
        slot.tokens[index] = (slot.tokens[index] ?? 0) + (item.tokens[index] ?? 0)
      }
    }
    out.unshift(slot)
  }
  return out
}

// Limits

export type Pace = "ahead" | "on" | "under" | ""

/** How a limit's use compares with an even one, and when it would be full at this rate, or 0. */
export function paceOf(used: number, resetsAt: number, minutes: number, now: number): { pace: Pace; passed: number; fullAt: number } {
  const length = minutes * 60_000
  if (length <= 0 || resetsAt === 0) {
    return { pace: "", passed: -1, fullAt: 0 }
  }
  const passed = Math.max(0, Math.min(1, (length - (resetsAt - now)) / length))
  const gap = used - passed * 100
  const pace: Pace = gap > 5 ? "ahead" : gap < -5 ? "under" : "on"
  // A rate from the first few minutes says little.
  const fullAt = used >= 100 || passed < 0.05 || used <= 0 ? 0 : now + ((100 - used) / used) * passed * length
  return { pace, passed, fullAt: fullAt > 0 && fullAt < resetsAt ? fullAt : 0 }
}

/** The accounts with limits to show, each once however many agents are signed in to it. */
export function limitAccounts(providers: Provider[]): { names: string; provider: Provider }[] {
  const out: { names: string; provider: Provider; key: string }[] = []
  for (const provider of providers) {
    if (!provider.usable || (provider.limits.length === 0 && provider.limitsNote === "")) {
      continue
    }
    const known = out.find((item) => provider.account !== "" && item.key === provider.account)
    if (known) {
      known.names = `${known.names}, ${provider.name}`
      if (known.provider.limitsAt < provider.limitsAt) {
        known.provider = provider
      }
    } else {
      out.push({ names: provider.name, provider, key: provider.account })
    }
  }
  return out
}

/** How long each limit shows at the sidebar. */
export const TURN_MS = 6000
const OLD_MS = 10 * 60_000
/** As long as T3 Code itself waits before it asks again. */
const PROBE_MS = 5 * 60_000

export interface Glance {
  name: string
  label: string
  widest: number
  used: number
}

/** The limits that matter at a glance: the short one and the week's, or else the first there is. */
export function glanced(provider: Provider): Limit[] {
  const out: Limit[] = []
  for (const kind of ["session", "weekly"]) {
    // The first of a kind is for every model; those after it are for one.
    const limit = provider.limits.find((item) => item.kind === kind)
    if (limit) {
      out.push(limit)
    }
  }
  return out.length > 0 ? out : provider.limits.slice(0, 1)
}

export function shortLimit(limit: Limit): string {
  if (limit.kind === "session") {
    return limit.minutes > 0 && limit.minutes % 60 === 0 ? `${limit.minutes / 60}h` : "session"
  }
  return limit.kind === "weekly" ? "week" : limit.kind === "monthly" ? "month" : ""
}

/** The usage view: what it shows, and what it asks the server for. */
export class Usage {
  open = false
  metric: Metric = "cost"
  days = 30
  /** Whether the table is by day rather than by model. */
  byTime = false
  top = 0
  /** How far down the view can go, as last drawn. */
  most = 0
  rows = 0
  /** The column of the chart the keys are on, or -1, and how many it has. */
  at = -1
  columns = 0
  /** What a column stands for. */
  unit = "day"
  error = ""
  /** Of the agents asked about: the row the keys are on, and those not to read. */
  choice = 0
  declined = new Set<string>()
  answering = false
  private app: App
  private redraw: () => void
  private kept = new Map<string, { summary: Summary; at: number }>()
  private busy = new Set<string>()
  private probing = false
  private probed = 0
  private shownTurn = -1

  constructor(app: App, redraw: () => void) {
    this.app = app
    this.redraw = redraw
    const [metric = "", days = "", time = ""] = app.config.usage.split(":")
    this.metric = METRICS.find((item) => item.id === metric)?.id ?? "cost"
    this.days = PERIODS.find((item) => String(item.days) === days)?.days ?? 30
    this.byTime = time === "time"
  }

  private key(): string {
    return `${this.app.session?.server.id ?? ""}:${this.days}`
  }

  summary(): Summary | null {
    return this.kept.get(this.key())?.summary ?? null
  }

  loading(): boolean {
    return this.metric === "limits" ? this.probing : this.busy.has(this.key())
  }

  /**
   * The agents a person has yet to answer for. A summary says who that was when it was read, so it
   * is held against the settings as they are now.
   */
  asked(): Asked[] {
    const session = this.app.session
    const instances = get(session?.settings, "providerInstances")
    if (session === null || !isObj(instances) || this.metric === "limits") {
      return []
    }
    return (this.summary()?.asked ?? []).filter(
      (item) => str(get(instances, item.id), "usageAccess") === "" && session.providers.some((provider) => provider.id === item.id && provider.enabled),
    )
  }

  /** Lets T3 Code read the usage of the agents asked for that are not declined, or of none. */
  async answer(allow: boolean): Promise<void> {
    const session = this.app.session
    const asked = this.asked()
    if (session === null || asked.length === 0 || this.answering) {
      return
    }
    this.answering = true
    this.error = ""
    try {
      for (const item of asked) {
        // The server takes the whole entry, so all that is in it goes back.
        const known = obj(get(session.settings, "providerInstances"), item.id)
        const instance: Obj = { ...known, driver: str(known, "driver") || item.driver, usageAccess: allow && !this.declined.has(item.id) ? "allowed" : "denied" }
        await session.call("server.updateSettings", { patch: {}, providerInstanceMutation: { operation: "upsert", instanceId: item.id, instance } })
      }
      this.kept.clear()
      this.probed = 0
    } catch (error) {
      this.error = this.reason(error)
    }
    this.answering = false
    if (this.error === "") {
      this.load(true)
    }
    this.redraw()
  }

  /** The provider the thread on screen uses, or a new one would. */
  current(): Provider | null {
    const id = str(this.app.selection(), "instanceId")
    const providers = this.app.session?.providers ?? []
    let found = providers.find((provider) => provider.id === id) ?? null
    for (const other of providers) {
      // Two of them can use one account, and have asked after its limits at different times.
      if (found !== null && found.account !== "" && other.account === found.account && other.limitsAt > found.limitsAt) {
        found = { ...found, limits: other.limits, limitsAt: other.limitsAt }
      }
    }
    return found
  }

  /** How much is used of the limits of the thread's provider, which take turns at the sidebar. */
  glance(now: number): Glance | null {
    const provider = this.current()
    const limits = provider === null ? [] : glanced(provider)
    const limit = limits[Math.floor(now / TURN_MS) % Math.max(1, limits.length)]
    this.shownTurn = limits.length > 1 ? Math.floor(now / TURN_MS) : -1
    if (provider === null || !limit) {
      return null
    }
    return {
      name: provider.name,
      label: shortLimit(limit),
      // Room for either, so that nothing moves when they change places.
      widest: Math.max(...limits.map((item) => shortLimit(item).length)),
      // One that has started over since is empty, until the server says otherwise.
      used: limit.resetsAt > 0 && limit.resetsAt <= now ? 0 : limit.used,
    }
  }

  /** Whether the other limit is next at the sidebar. */
  due(now: number): boolean {
    return this.app.sidebarShown && this.shownTurn >= 0 && this.shownTurn !== Math.floor(now / TURN_MS)
  }

  /** Asks after the limits at the sidebar when they are old. While the agent works they come by themselves. */
  keepFresh(now: number): void {
    const provider = this.current()
    if (provider === null || !this.app.sidebarShown || !this.app.focused || this.app.session?.phase !== "online") {
      return
    }
    const limits = glanced(provider)
    const over = limits.some((limit) => limit.resetsAt > provider.limitsAt && limit.resetsAt <= now)
    const old = limits.length > 0 && (over || now - provider.limitsAt > OLD_MS) && now - this.probed > PROBE_MS
    // A server that never read them is asked once, as not every provider has limits.
    if (old || (provider.limitsAt === 0 && this.probed === 0)) {
      void this.probe(false)
    }
  }

  show(metric: Metric = this.metric): void {
    if (this.app.session === null) {
      return
    }
    this.open = true
    this.set(metric)
  }

  close(): void {
    this.open = false
    // The thread under it is on screen again, so what it finished is seen.
    this.app.setFocused(this.app.focused)
  }

  private keep(): void {
    this.app.config.usage = `${this.metric}:${this.days}:${this.byTime ? "time" : "model"}`
    saveConfig(this.app.config)
  }

  set(metric: Metric): void {
    this.metric = metric
    this.top = 0
    this.at = -1
    this.keep()
    this.load(false)
  }

  setDays(days: number): void {
    this.days = days
    this.top = 0
    this.at = -1
    this.keep()
    this.load(false)
  }

  setByTime(byTime: boolean): void {
    this.byTime = byTime
    this.keep()
  }

  refresh(): void {
    this.load(true)
  }

  private load(force: boolean): void {
    this.error = ""
    if (this.metric === "limits") {
      void this.probe(force)
      return
    }
    const kept = this.kept.get(this.key())
    if (force || kept === undefined || Date.now() - kept.at > STALE_MS) {
      void this.read(this.key(), this.days, force)
    }
  }

  /** Asks the server to look at the limits again. They come with its config. */
  private async probe(force: boolean): Promise<void> {
    const session = this.app.session
    if (session === null || this.probing || (!force && Date.now() - this.probed < 60_000)) {
      return
    }
    this.probing = true
    try {
      await session.call("server.refreshProviders", { limitsOnly: true, fresh: force })
      this.probed = Date.now()
    } catch (error) {
      this.probed = Date.now()
      // What is on screen still holds; a person who asked should know it is not newer.
      if (force) {
        this.error = this.reason(error)
      }
    }
    this.probing = false
    this.redraw()
  }

  private async read(key: string, days: number, force: boolean): Promise<void> {
    const session = this.app.session
    if (session === null || this.busy.has(key)) {
      return
    }
    this.busy.add(key)
    const now = Date.now()
    const input = windowOf(days, now)
    const ask = async (more: Obj): Promise<boolean> => {
      const raw = await session.call("server.getUsageSummary", { ...input, ...more })
      const problem = versionProblem(raw)
      if (problem !== "") {
        throw new Error(problem)
      }
      const summary = readSummary(raw, days, now)
      this.kept.set(key, { summary, at: now })
      this.redraw()
      return summary.refreshing
    }
    try {
      let more = true
      if (!force) {
        // The last reading at once, if the server kept one, and then what is new.
        if (!this.kept.has(key)) {
          more = await ask({ provisional: true })
        }
        if (more) {
          more = await ask({ maxStaleMs: STALE_MS })
        }
      }
      if (more) {
        await ask({ awaitRefresh: true })
      }
    } catch (error) {
      if (this.key() === key) {
        this.error = this.reason(error)
      }
    }
    this.busy.delete(key)
    this.redraw()
  }

  private reason(error: unknown): string {
    if (error instanceof CallError && str(error.sent, "_tag") === "EnvironmentAuthorizationError") {
      return "This device was paired without permission to see usage. Pair it again with t3 pair."
    }
    return clean(error instanceof Error ? error.message : String(error))
  }

  /** What the period and its slots are called. */
  each(): string {
    return this.days === 1 ? "hour" : "day"
  }

  toggle(id: string): void {
    if (!this.declined.delete(id)) {
      this.declined.add(id)
    }
  }

  next(by: number): void {
    const at = METRICS.findIndex((item) => item.id === this.metric) + by + METRICS.length
    this.set(METRICS[at % METRICS.length]?.id ?? "cost")
  }

  move(by: number): void {
    if (this.columns === 0) {
      return
    }
    this.at = this.at < 0 ? (by < 0 ? this.columns - 1 : 0) : Math.max(0, Math.min(this.columns - 1, this.at + by))
  }

  counted(count: number): string {
    return plural(count, "session").replace(/^\d+/, (digits) => grouped(digits))
  }
}
