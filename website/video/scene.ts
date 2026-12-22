// The session the video shows: the real app, a made-up server, and a clock that only moves when told to.
import { mock } from "node:test"
import type { Obj } from "../../src/json.ts"
import { item, limited, snapshot, start, threadRow } from "../../test/demo.ts"

export const COLUMNS = 140
export const ROWS = 34
/** How long the clip is. The usage line changes every 6 s and spinners turn once a second, so both come round. */
const LENGTH = 24_000
/** How often the screen is looked at. Nothing in it moves faster than this. */
const STEP = 50

export interface Cell {
  text: string
  fg: string | number
  bg: string | number
  bold: boolean
  dim: boolean
  italic: boolean
  underline: boolean
  inverse: boolean
}
/** A screen, and when it came on, in milliseconds. */
export interface Shot {
  at: number
  cells: Cell[]
  cursor: { x: number; y: number } | null
}

/** The limits, by names short enough to read. */
function providers(): Obj[] {
  const names: { [id: string]: string } = { five_hour: "5 hours", seven_day: "Week", seven_day_opus: "Opus" }
  const [claude] = limited() as { usageLimits: { windows: { id: string; label: string }[] } }[]
  for (const window of claude?.usageLimits.windows ?? []) {
    window.label = names[window.id] ?? window.label
  }
  return [claude as unknown as Obj]
}

type Talk = { items: Obj[]; runs: Obj[]; more: Obj }

export async function play(): Promise<{ shots: Shot[]; length: number; marks: { [name: string]: number } }> {
  const began = Date.UTC(2026, 11, 22, 15, 4, 0)
  mock.timers.enable({ apis: ["Date", "setTimeout", "setInterval"], now: began })
  const ago = (minutes: number) => new Date(Date.now() - minutes * 60_000).toISOString()

  const rows: { [id: string]: Obj } = {}
  const put = (id: string, title: string, more: Obj) => {
    rows[id] = { ...threadRow(id, title, more), ...more }
    return rows[id]
  }
  const threads = [
    put("t1", "Read the port from .env", { pinnedAt: ago(50), latestUserMessageAt: ago(31.2), latestRunCompletedAt: ago(26.2), lastVisitedAt: ago(20), branch: "port-env" }),
    put("t2", "Dark mode for receipts", { latestUserMessageAt: ago(48.2), latestRunCompletedAt: ago(44.2), lastVisitedAt: ago(40), branch: "dark-receipts" }),
    put("t3", "Why does CI flake?", { latestUserMessageAt: ago(135), latestRunCompletedAt: ago(130) }),
    put("t4", "Upgrade to Node 24", { latestUserMessageAt: ago(1530), latestRunCompletedAt: ago(1520), branch: "node-24" }),
    put("t5", "Retry failed webhooks", { status: "running", latestUserMessageAt: ago(6.2), latestRunCompletedAt: null, branch: "webhooks", runtimeMode: "approval-required" }),
    put("t6", "Trim the Docker image", { status: "running", latestUserMessageAt: ago(18.2), latestRunCompletedAt: null, branch: "docker" }),
    put("s1", "Rename the cart module", { settledOverride: "settled", settledAt: ago(300) }),
    put("s2", "Fix the footer on phones", { settledOverride: "settled", settledAt: ago(900) }),
  ]
  const t = start(COLUMNS, ROWS, { threads, colors: "truecolor" })
  t.screen.input("\x1b]11;rgb:0000/0000/0000\x1b\\")
  t.session["config"]({ type: "providerStatuses", payload: { providers: providers() } })
  t.shell({ kind: "project.updated", project: { id: "p1", title: "shop", workspaceRoot: "/home/dev/shop", scripts: [{ name: "Dev server", command: "npm run dev" }, { name: "Benchmark", command: "npm run bench" }] } })

  // What is looked at.
  const shots: Shot[] = []
  const marks: { [name: string]: number } = {}
  let last = ""
  const look = () => {
    t.screen.settle()
    const cells: Cell[] = []
    for (let y = 0; y < ROWS; y++) {
      for (let x = 0; x < COLUMNS; x++) {
        const { text, fg, bg, bold, dim, italic, underline, inverse } = t.screen.cell(x, y)
        cells.push({ text, fg, bg, bold, dim, italic, underline, inverse })
      }
    }
    const at = t.screen.frame.cursor
    const cursor = at === null ? null : { x: at.x, y: at.y }
    const key = JSON.stringify([cells, cursor])
    if (key !== last) {
      last = key
      shots.push({ at: Date.now() - began, cells, cursor })
    }
  }
  const flush = () => new Promise<void>((resolve) => setImmediate(resolve))
  const wait = async (ms: number) => {
    for (let left = ms; left > 0; left -= STEP) {
      await flush()
      look()
      mock.timers.tick(STEP)
      if (t.app.animated()) {
        t.screen.frame.redraw()
      }
      t.screen.advance(STEP)
    }
    await flush()
  }
  /** Types as a person does: not quite evenly, and slower after a word. */
  const type = async (text: string) => {
    let at = 0
    for (const letter of text) {
      t.screen.type(letter)
      at++
      await wait(letter === " " || letter === "." ? 100 : at % 4 === 0 ? 100 : 50)
    }
  }
  const press = async (key: string, rest: number) => {
    t.screen.press(key)
    await wait(rest)
  }

  // What the server knows.
  const talks: { [id: string]: Talk } = {}
  const git: { [id: string]: { branch: string; files: number; insertions: number; deletions: number; ahead: number } } = {}
  const folder = (state = { branch: "main", files: 0, insertions: 0, deletions: 0, ahead: 0 }) =>
    t.watched("git", {
      _tag: "snapshot",
      local: { isRepo: true, refName: state.branch, hasPrimaryRemote: true, hasWorkingTreeChanges: state.files > 0, workingTree: { fileCount: state.files, insertions: state.insertions, deletions: state.deletions } },
      remote: { hasUpstream: true, aheadCount: state.ahead, behindCount: 0, aheadOfDefaultCount: state.ahead, pr: null },
    })
  let id = ""
  const show = (to: string) => {
    const talk = talks[to]
    if (talk === undefined || t.app.thread?.id !== to) {
      return
    }
    t.stream(snapshot(to, talk.items, { ...talk.more, thread: rows[to], runs: talk.runs }))
    folder(git[to])
    t.watched("terminals", { type: "snapshot", terminals: to === id ? [{ threadId: to, terminalId: "term-1", label: "zsh", hasRunningSubprocess: false, status: "running" }] : [] })
    t.watched("servers", { servers: to === id ? [{ port: 3000, processName: "node", pid: 1, url: "http://localhost:3000", terminal: { threadId: to } }] : [] })
  }
  const row = (id: string, patch: Obj) => {
    rows[id] = { ...rows[id], ...patch }
    t.patch(id, patch)
  }
  const say = (id: string, entry: Obj) => {
    talks[id]?.items.push(entry)
    show(id)
    return entry
  }
  const change = (id: string, entry: Obj, patch: Obj) => {
    Object.assign(entry, patch)
    show(id)
  }
  /** A step the agent takes: it runs, and is done after a while. */
  const step = async (type: string, more: Obj, ms: number, done: Obj = {}) => {
    const entry = say(id, item(type, { runId: "n1", ...more, status: "running", startedAt: ago(0), completedAt: null }))
    await wait(ms)
    change(id, entry, { ...done, status: "completed", completedAt: ago(0) })
  }
  const stream = async (id: string, runId: string, text: string) => {
    const entry = say(id, item("assistant_message", { runId, text: "", streaming: true, status: "running", completedAt: null }))
    const pieces = text.match(/\s*\S+/g) ?? []
    for (let at = 0; at < pieces.length; at += 2) {
      change(id, entry, { text: String(entry["text"]) + pieces.slice(at, at + 2).join("") })
      await wait(STEP)
    }
    change(id, entry, { streaming: false, status: "completed", completedAt: ago(0) })
  }
  const tasks = (done: number) => {
    const names = ["Measure it", "Find the slow part", "Fix it", "Run the tests"]
    const talk = talks[id]
    if (talk) {
      talk.more["plans"] = [{ id: "pl", kind: "todo_list", status: "active", runId: "n1", steps: names.map((text, at) => ({ id: String(at), text, status: at < done ? "completed" : at === done ? "running" : "pending" })) }]
      show(id)
    }
  }

  talks["t5"] = {
    runs: [{ id: "w1", status: "running", startedAt: ago(6.2), ordinal: 1 }],
    more: { providerThreads: [{ contextUsage: { usedTokens: 61_000, maxTokens: 200_000 } }] },
    items: [
      item("user_message", { runId: "w1", text: "When a webhook fails, try it again: after a minute, then ten, then an hour.", createdBy: "user" }),
      item("dynamic_tool", { runId: "w1", toolName: "Read", input: { file_path: "/home/dev/shop/src/webhooks.ts" } }),
      item("file_change", { runId: "w1", fileName: "/home/dev/shop/src/webhooks.ts", additions: 34, deletions: 6 }),
      item("file_change", { runId: "w1", fileName: "/home/dev/shop/migrations/0042_webhook_retries.sql", additions: 7, deletions: 0 }),
      item("command_execution", { runId: "w1", input: "npm test webhooks", output: "ok", exitCode: 0 }),
      item("assistant_message", { runId: "w1", text: "The retries are in, and tested. They keep their place in a table of their own, so a restart loses none. **The table has to be made before this can run.**" }),
    ],
  }
  git["t5"] = { branch: "webhooks", files: 3, insertions: 58, deletions: 6, ahead: 1 }

  // The clip starts and ends at a new thread that has nothing in it.
  t.app.newThread("p1")
  await flush()
  t.screen.settle()
  folder()
  marks["empty"] = Date.now() - began
  await wait(900)

  await type("Checkout is slow. Find out why, and fix it.")
  await wait(350)
  await press("enter", 0)
  // The app picks the id, and opens the thread it made.
  id = t.app.thread?.id ?? ""
  if (id === "") {
    throw new Error("The new thread did not open.")
  }
  rows[id] = threadRow(id, "Speed up checkout", { status: "running", createdAt: ago(0), latestUserMessageAt: ago(0), latestRunCompletedAt: null, lastVisitedAt: ago(0), branch: "fast-checkout" })
  talks[id] = {
    runs: [{ id: "n1", status: "running", startedAt: ago(0), ordinal: 1 }],
    more: { providerThreads: [{ contextUsage: { usedTokens: 18_000, maxTokens: 200_000 } }] },
    items: [item("user_message", { runId: "n1", text: "Checkout is slow. Find out why, and fix it.", createdBy: "user" })],
  }
  git[id] = { branch: "fast-checkout", files: 0, insertions: 0, deletions: 0, ahead: 0 }
  t.shell({ kind: "thread.updated", thread: rows[id] })
  show(id)
  await wait(500)
  tasks(0)
  await step("reasoning", { text: "I should measure it first.", streaming: false }, 450)
  await step("dynamic_tool", { toolName: "Read", title: "Read", input: { file_path: "/home/dev/shop/src/checkout.ts" } }, 350)
  await step("command_execution", { input: "npm run bench checkout" }, 900, { output: "p95 1840 ms", exitCode: 0 })
  tasks(1)
  await step("file_search", { pattern: "priceOf\\(" }, 350, { results: [{ fileName: "src/checkout.ts", line: 18 }, { fileName: "src/cart.ts", line: 41 }] })
  await stream(id, "n1", "Found it. Every line of the cart asks the database for its price, one after the other: 60 lines, 60 queries. I'll ask for them all at once.")
  tasks(2)

  // Another thread needs an answer, so go there, and come back.
  const asked = item("approval_request", { runId: "w1", requestId: "q1", requestKind: "command", prompt: "psql $DATABASE_URL -f migrations/0042_webhook_retries.sql", reason: "It makes the table that retries are kept in.", options: [{ decision: "accept", label: "Allow once" }, { decision: "acceptForSession", label: "Allow for this session" }, { decision: "decline", label: "Decline" }] })
  talks["t5"]?.items.push(asked)
  if (talks["t5"]) {
    talks["t5"].more["runtimeRequests"] = [{ id: "q1", status: "pending" }]
  }
  row("t5", { pendingRuntimeRequest: { kind: "command" } })
  const edit = step("file_change", { fileName: "/home/dev/shop/src/checkout.ts", additions: 9, deletions: 4 }, 600)
  await edit
  Object.assign(git[id] ?? {}, { files: 1, insertions: 9, deletions: 4 })
  show(id)
  await wait(400)
  marks["ask"] = Date.now() - began
  for (let tries = 0; t.app.thread?.id !== "t5"; tries++) {
    if (tries > 8) {
      throw new Error("The thread that asks is not in reach.")
    }
    await press("alt+down", 0)
    const at = t.app.thread?.id ?? ""
    show(at)
    await wait(at === "t5" ? 1700 : 150)
  }
  marks["approve"] = Date.now() - began
  await press("enter", 0)
  if (talks["t5"]) {
    talks["t5"].more["runtimeRequests"] = [{ id: "q1", status: "resolved" }]
    Object.assign(asked, { decision: "accept", status: "completed" })
  }
  row("t5", { pendingRuntimeRequest: null })
  show("t5")
  await wait(250)
  say("t5", item("command_execution", { runId: "w1", input: "psql $DATABASE_URL -f migrations/0042_webhook_retries.sql", status: "running", startedAt: ago(0), completedAt: null }))
  await wait(900)

  t.app.openThread(id)
  show(id)
  await wait(300)
  tasks(3)
  await step("command_execution", { input: "npm test" }, 700, { output: "ok", exitCode: 0 })
  await step("command_execution", { input: "npm run bench checkout" }, 600, { output: "p95 38 ms", exitCode: 0 })
  tasks(4)
  await stream(id, "n1", "Checkout now takes **38 ms** instead of 1,840. The prices come from one query, whatever the size of the cart:\n\n```ts\nconst ids = cart.lines.map((line) => line.id)\nconst prices = await db.prices.where({ id: ids })\nreturn sum(cart.lines, (line) => line.count * prices.get(line.id))\n```\n\n- A product without a price still stops the order, as before\n- All 214 tests pass")
  const talk = talks[id]
  if (talk) {
    talk.runs = [{ ...talk.runs[0], status: "completed", completedAt: ago(0) }]
  }
  row(id, { status: "completed", latestRunCompletedAt: ago(0) })
  show(id)
  marks["done"] = Date.now() - began
  await wait(2400)

  // See for yourself, in a terminal of the thread.
  const out = (data: string) => t.watched("terminal", { type: "output", data })
  await press("ctrl+t", 0)
  t.watched("terminal", { type: "snapshot", snapshot: { status: "running", history: "" } })
  out("\x1b[1;32mdev@devbox\x1b[0m \x1b[1;34m~/shop\x1b[0m \x1b[35mfast-checkout\x1b[0m\r\n$ ")
  await wait(500)
  for (const letter of "npm run bench") {
    t.screen.type(letter)
    out(letter)
    await wait(STEP)
  }
  await wait(200)
  await press("enter", 0)
  out("\r\n\r\n> shop@2.4.0 bench\r\n> node bench/checkout.ts\r\n\r\n")
  await wait(300)
  const bar = (label: string, before: number, after: number) => {
    const wide = (ms: number) => "█".repeat(Math.max(1, Math.round(ms / 50)))
    return `  ${label}  \x1b[90mbefore\x1b[0m  \x1b[31m${wide(before)}\x1b[0m ${before} ms\r\n       \x1b[90mafter\x1b[0m   \x1b[32m${wide(after)}\x1b[0m \x1b[1m${after} ms\x1b[0m\r\n\r\n`
  }
  for (const line of [bar("p50", 1210, 24), bar("p95", 1840, 38)]) {
    out(line)
    await wait(350)
  }
  out("\x1b[32m✓\x1b[0m \x1b[1m48 times as fast\x1b[0m\r\n\r\n$ ")
  marks["bench"] = Date.now() - began
  await wait(LENGTH - 1300 - (Date.now() - began))
  await press("ctrl+t", 300)

  // Settled, it leaves the list, and the clip is back where it began.
  t.screen.press("ctrl+s")
  rows[id] = { ...rows[id], settledOverride: "settled", settledAt: ago(0) }
  t.shell({ kind: "thread.updated", thread: rows[id] })
  await wait(0)
  await wait(LENGTH - (Date.now() - began))
  t.shell({ kind: "thread.removed", threadId: id })
  t.app.toast = null
  await press("ctrl+n", 0)
  folder()
  look()
  const [first, end] = [shots[0], shots.pop()]
  if (JSON.stringify([first?.cells, first?.cursor]) !== JSON.stringify([end?.cells, end?.cursor])) {
    shots.push(end as Shot)
    throw Object.assign(new Error("The clip does not end as it begins."), { shots })
  }
  return { shots, length: Date.now() - began, marks }
}
