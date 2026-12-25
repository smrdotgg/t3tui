// A stand-in T3 Code server with made-up projects and threads, to look at an app without a real one:
//   node scripts/demo.mjs [port]
// Pair with the address it prints. Messages get a made-up answer, written out as an agent would.
import { createHash, randomUUID } from "node:crypto"
import { createServer } from "node:http"
import { deflateSync } from "node:zlib"
import { terminals } from "./demo_shell.mjs"
import { contents, DIFF, folders, gitOf, item, projects, providers, servers, tasks, threads, usageOf } from "./demo_world.mjs"

const port = Number(process.argv[2] ?? 4747)
const rows = threads()
const models = new Map()
const settings = { defaultRuntimeMode: "full-access", providerInstances: {} }
/** What each queued message says, by its run. */
const waiting = new Map()
/** Everybody who listens, as a function that takes the next value: to the list, and to one thread. */
const shells = new Set()
const readers = new Map()

const held = (id) => {
  if (!models.has(id)) models.set(id, { runs: [], runtimeRequests: [], subagents: [], plans: [], checkpoints: [], providerThreads: [], ...contents(id) })
  return models.get(id)
}
const rowOf = (id) => rows.find((row) => row.id === id)
const tell = (value) => shells.forEach((say) => say(value))
const read = (id, value) => (readers.get(id) ?? []).forEach((say) => say(value))
const event = (id, type, payload) => read(id, { kind: "event", event: { type, payload } })
const now = () => new Date().toISOString()

function patch(id, change) {
  const row = rowOf(id)
  if (row === undefined) return
  Object.assign(row, change)
  tell({ kind: "thread.patched", threadId: id, patch: change })
}

function put(id, value) {
  const items = held(id).items
  const at = items.findIndex((each) => each.id === value.id)
  at < 0 ? items.push(value) : (items[at] = value)
  event(id, "turn-item.updated", value)
}

const ANSWER = `Here is what I found. The count was kept in **two places**, and only one of them was changed when a note is deleted.

\`\`\`ts
export function remove(notes: Note[], id: string): Note[] {
  return notes.filter((note) => note.id !== id)
}
\`\`\`

I now work it out from the list each time:

1. \`notes.length\` is the only count there is
2. The header reads it when it draws

Nothing else read the old one, so I took it out. The tests pass.`

/** How much slower than usual the agent works, to have time to look at something. */
const pace = Number(process.env.DEMO_PACE ?? 1)
const wait = (ms) => new Promise((done) => setTimeout(done, ms * pace))

/** Works on a message for a few seconds, as an agent would. */
async function work(id, text, attachments) {
  const runId = randomUUID()
  const own = { runId, startedAt: now(), completedAt: null }
  put(id, item("user_message", { ...own, completedAt: now(), text, createdBy: "user", attachments }))
  const run = { id: runId, status: "running", startedAt: now(), completedAt: null }
  held(id).runs.push(run)
  event(id, "run.created", run)
  patch(id, { status: "running", activityRunStatus: "running", latestUserMessageAt: now(), settledOverride: null, snoozedUntil: null })
  const alive = () => run.status === "running"
  const thought = item("reasoning", { ...own, status: "running", streaming: true, text: "**Looking for where the count is kept**" })
  put(id, thought)
  await wait(900)
  put(id, { ...thought, status: "completed", streaming: false, completedAt: now() })
  const search = item("command_execution", { ...own, status: "running", input: "rg -n \"count\" src", description: "Look for the count", output: "", exitCode: null })
  if (alive()) put(id, search)
  await wait(1200)
  if (alive()) put(id, { ...search, status: "completed", exitCode: 0, completedAt: now(), output: "src/header.tsx:12: {count}\nsrc/notes.ts:40: count -= 1" })
  const reply = item("assistant_message", { ...own, status: "running", streaming: true, text: "" })
  if (alive()) put(id, reply)
  for (let at = 0; at < ANSWER.length && alive(); at += 7) {
    const chunk = ANSWER.slice(at, at + 7)
    read(id, { kind: "text-delta", target: "turn-item", id: reply.id, offset: at, chunk, done: false, updatedAt: now() })
    reply.text += chunk
    await wait(24)
  }
  const stopped = !alive()
  put(id, { ...reply, status: stopped ? "interrupted" : "completed", streaming: false, completedAt: now() })
  Object.assign(run, { status: stopped ? "interrupted" : "completed", completedAt: now() })
  event(id, "run.updated", { ...run })
  patch(id, { status: run.status, activityRunStatus: null, latestRunCompletedAt: now(), lastVisitedAt: now() })
  const next = queued(id)[0]
  if (next && !stopped) {
    const { text, attachments } = unqueue(id, next.id)
    void work(id, text, attachments)
  }
}

const queued = (id) => held(id).runs.filter((run) => run.status === "queued")

/** Gives the agent a message: into what it is doing, or as something new to do. */
function say(id, text, attachments) {
  const run = held(id).runs.find((each) => each.status === "running")
  if (run === undefined) return void work(id, text, attachments)
  put(id, item("user_message", { runId: run.id, startedAt: now(), completedAt: now(), text, createdBy: "user", attachments }))
}

/** Keeps a message until the agent is done. */
function queue(id, text, attachments) {
  const message = { id: randomUUID(), role: "user", text }
  const run = { id: randomUUID(), status: "queued", userMessageId: message.id, queuePosition: queued(id).length, startedAt: null, completedAt: null }
  waiting.set(run.id, { text, attachments })
  held(id).messages = [...(held(id).messages ?? []), message]
  event(id, "message.updated", message)
  held(id).runs.push(run)
  event(id, "run.created", { ...run })
}

/** Takes a message out of the queue, and gives it. */
function unqueue(id, runId) {
  const run = queued(id).find((each) => each.id === runId)
  if (run === undefined) return
  run.status = "cancelled"
  event(id, "run.updated", { ...run })
  return waiting.get(runId)
}

/** Makes a thread with what another one held, up to the end of a turn where the command names one. */
function fork({ sourceThreadId, targetThreadId, sourcePoint, sideChat = false, title }) {
  const source = held(sourceThreadId)
  const last = source.items.findLastIndex((each) => each.runId === sourcePoint.runId)
  const items = structuredClone(last < 0 ? source.items : source.items.slice(0, last + 1))
  models.set(targetThreadId, { ...held(targetThreadId), items, runs: structuredClone(source.runs.filter((run) => run.status === "completed")), runtimeRequests: source.runtimeRequests.filter((each) => each.status === "resolved"), subagents: [], plans: [] })
  const lineage = { relationshipToParent: "fork", parentThreadId: sourceThreadId, sideChat }
  const row = { ...rowOf(sourceThreadId), id: targetThreadId, title, status: "completed", activityRunStatus: null, createdAt: now(), latestUserMessageAt: now(), lastVisitedAt: now(), pinnedAt: null, settledOverride: null, snoozedUntil: null, pendingRuntimeRequest: null, pullRequests: [], lineage }
  rows.push(row)
  tell({ kind: "thread.updated", thread: row })
}

/** Does what a command says, as far as it shows. */
function obey(command) {
  const id = command.threadId
  const thread = held(id ?? "")
  switch (command.type) {
    case "message.dispatch":
      if (command.dispatchMode?.type === "queue_after_active" && thread.runs.some((run) => run.status === "running")) queue(id, command.text, command.attachments ?? [])
      else say(id, command.text, command.attachments ?? [])
      break
    case "queued-run.cancel": unqueue(id, command.runId); break
    case "queued-message.promote-to-steer": {
      const next = unqueue(id, command.queuedRunId)
      if (next) say(id, next.text, next.attachments)
      break
    }
    case "run.interrupt":
      thread.runs.filter((run) => run.status === "running").forEach((run) => {
        run.status = "interrupted"
        event(id, "run.updated", { ...run, completedAt: now() })
      })
      patch(id, { status: "interrupted", activityRunStatus: null, latestRunCompletedAt: now(), pendingRuntimeRequest: null })
      break
    case "runtime-request.respond":
    case "thread.user-input.dismiss": {
      const request = thread.runtimeRequests.find((each) => each.id === command.requestId)
      if (request === undefined) break
      Object.assign(request, { status: "resolved", decision: command.decision, answers: command.answers })
      event(id, "runtime-request.updated", { ...request })
      const asked = thread.items.find((each) => each.requestId === request.id)
      put(id, { ...asked, status: "completed", completedAt: now() })
      patch(id, { pendingRuntimeRequest: null })
      break
    }
    case "thread.visit": patch(id, { lastVisitedAt: now() }); break
    case "thread.mark-unread": patch(id, { lastVisitedAt: "2020-01-01T00:00:00.000Z" }); break
    case "thread.settle": patch(id, { settledOverride: "settled", settledAt: now(), pinnedAt: null }); break
    case "thread.unsettle": patch(id, { settledOverride: null, settledAt: null }); break
    case "thread.snooze": patch(id, { snoozedUntil: command.snoozedUntil ?? command.until }); break
    case "thread.unsnooze": patch(id, { snoozedUntil: null }); break
    case "thread.pin": patch(id, { pinnedAt: now(), pinOrderKey: command.pinOrderKey ?? command.orderKey ?? "a1" }); break
    case "thread.unpin": patch(id, { pinnedAt: null, pinOrderKey: null }); break
    case "thread.archive": patch(id, { archivedAt: now() }); break
    case "thread.interaction-mode.set": patch(id, { interactionMode: command.interactionMode }); break
    case "thread.runtime-mode.set": patch(id, { runtimeMode: command.runtimeMode }); break
    case "thread.metadata.update": {
      const { title, modelSelection, activeOrderKey, pinOrderKey } = command
      patch(id, Object.fromEntries(Object.entries({ title, modelSelection, activeOrderKey, pinOrderKey }).filter(([, value]) => value !== undefined)))
      break
    }
    case "thread.fork": fork(command); break
    case "thread.delete":
      rows.splice(rows.findIndex((row) => row.id === id), 1)
      tell({ kind: "thread.removed", threadId: id })
      break
  }
}

/** A picture to look at: a window with a slope of colors. */
function picture(width = 320, height = 200) {
  const lines = []
  for (let y = 0; y < height; y++) {
    const line = Buffer.alloc(1 + width * 3)
    for (let x = 0; x < width; x++) line.set(y < 18 ? [40, 42, 50] : [40 + (x * 180) / width, 90 + (y * 100) / height, 210 - (x * 90) / width], 1 + x * 3)
    lines.push(line)
  }
  const table = Array.from({ length: 256 }, (_, n) => { for (let k = 0; k < 8; k++) n = n & 1 ? 0xedb88320 ^ (n >>> 1) : n >>> 1; return n >>> 0 })
  const crc = (bytes) => (bytes.reduce((sum, byte) => table[(sum ^ byte) & 255] ^ (sum >>> 8), 0xffffffff) ^ 0xffffffff) >>> 0
  const part = (name, body) => {
    const named = Buffer.concat([Buffer.from(name), body])
    const [size, sum] = [Buffer.alloc(4), Buffer.alloc(4)]
    size.writeUInt32BE(body.length)
    sum.writeUInt32BE(crc(named))
    return Buffer.concat([size, named, sum])
  }
  const head = Buffer.alloc(13)
  head.writeUInt32BE(width)
  head.writeUInt32BE(height, 4)
  head.set([8, 2, 0, 0, 0], 8)
  return Buffer.concat([Buffer.from("\x89PNG\r\n\x1a\n", "latin1"), part("IHDR", head), part("IDAT", deflateSync(Buffer.concat(lines))), part("IEND", Buffer.alloc(0))])
}

/** What a call gets back. */
function result({ tag, payload }) {
  switch (tag) {
    case "orchestration.dispatchCommand": obey(payload); return { sequence: 1 }
    case "orchestration.launchThread": {
      const id = payload.threadId ?? randomUUID()
      const text = payload.initialMessage?.text ?? payload.message?.text ?? ""
      const at = now()
      const row = { ...rows[0], ...payload, id, title: text.slice(0, 40) || "New thread", status: "running", createdAt: at, latestUserMessageAt: at, latestRunCompletedAt: null, lastVisitedAt: at, pinnedAt: null, lineage: {}, pendingRuntimeRequest: null, branch: "main", worktreePath: null }
      rows.push(row)
      models.set(id, { items: [], runs: [], runtimeRequests: [], subagents: [], plans: [], checkpoints: [], providerThreads: [] })
      tell({ kind: "thread.updated", thread: row })
      void work(id, text, payload.initialMessage?.attachments ?? [])
      return { threadId: id, sequence: 1 }
    }
    case "orchestration.getTurnItem": return { item: held(payload.threadId).items.find((each) => each.id === payload.itemId) ?? null }
    case "orchestration.getFullThreadDiff": case "orchestration.getTurnDiff": return { diff: DIFF, repositories: [] }
    case "review.getDiffPreview": return { sources: [{ kind: "working-tree", diff: DIFF }] }
    case "orchestration.getThreadFamily": return { threads: rows.filter((row) => row.lineage.parentThreadId === payload.threadId) }
    case "server.refreshProviders": return { providers: providers() }
    case "projects.searchEntries": {
      const all = ["src/app/header.tsx", "src/app/status.tsx", "src/search/fuzzy.ts", "src/sync/queue.test.ts", "src/sync/queue.ts", "src/sync/socket.ts", "docs/setup.md", "package.json"]
      return { entries: all.filter((path) => path.includes(payload.query)).map((path) => ({ path, kind: "file" })), truncated: false }
    }
    case "filesystem.browse": {
      const path = payload.partialPath.replace(/^~/, "/home/dev").replace(/[^/]+\/\.\.\/$/, "").replace(/(.)\/$/, "$1")
      return { parentPath: path, entries: (folders[path] ?? []).map((name) => ({ name, fullPath: `${path === "/" ? "" : path}/${name}` })) }
    }
    case "filesystem.getMetadata": return { entries: payload.paths.map((path) => (path.includes("playground") || path.includes("notes") ? { kind: "directory" } : null)) }
    case "vcs.listRefs": return { refs: ["main", "fix/offline-sync", "fuzzy-search", "dark-mode"].map((name) => ({ name, current: name === "main", isDefault: name === "main" })) }
    case "attachments.createUploadUrl": return { attachmentId: `up-${randomUUID()}`, relativeUrl: "/upload", expiresAt: Date.now() + 60_000 }
    case "assets.createUrl": return { relativeUrl: "/picture.png" }
    default: return {}
  }
}

/** `DEMO_USAGE` is what comes of asking for the usage: "asks", "empty", "fails" or "slow". */
const usageCase = process.env.DEMO_USAGE ?? ""

function usage(payload, end, fail) {
  if (usageCase === "fails") return void setTimeout(fail, 300)
  setTimeout(() => end(usageOf(payload, usageCase)), usageCase === "slow" ? 8000 : 0)
}

/** Streams go on until the socket closes; everything else is answered once. */
function serve({ id, tag, payload }, say, gone) {
  const chunk = (...values) => say({ _tag: "Chunk", requestId: id, values })
  const end = (value) => say({ _tag: "Exit", requestId: id, exit: { _tag: "Success", value } })
  switch (tag) {
    case "orchestration.subscribeShell":
      chunk({ kind: "snapshot", snapshot: { projects, threads: rows } }, { kind: "synchronized" })
      shells.add(chunk)
      gone.push(() => shells.delete(chunk))
      break
    case "subscribeServerConfig":
      chunk({ type: "snapshot", config: { providers: providers(), settings, environment: { platform: { os: "linux" } }, scratchWorkspaceRoot: "/home/dev/.t3/scratch" } })
      break
    case "orchestration.subscribeThread": {
      const model = held(payload.threadId)
      const { items, ...rest } = model
      const list = readers.get(payload.threadId) ?? new Set()
      readers.set(payload.threadId, list.add(chunk))
      gone.push(() => list.delete(chunk))
      chunk({ kind: "snapshot", projection: { thread: rowOf(payload.threadId), messages: [], ...rest, visibleTurnItems: items.map((each, position) => ({ position, visibility: "local", item: each })) }, hasMoreHistory: false, historyCursor: null })
      break
    }
    case "subscribeVcsStatus": chunk(gitOf(payload.cwd)); break
    case "subscribeTerminalMetadata": gone.push(terminals.follow(chunk)); break
    case "subscribeDiscoveredLocalServers": chunk({ servers }); break
    case "scheduledTasks.subscribe": chunk({ tasks: tasks() }); break
    case "terminal.attach": gone.push(terminals.attach(payload, chunk)); break
    case "terminal.write": end(terminals.write(payload)); break
    case "terminal.resize": end(terminals.resize(payload)); break
    case "terminal.close": end(terminals.close(payload)); break
    case "git.runStackedAction":
      chunk({ kind: "phase_started", label: "Committing..." })
      setTimeout(() => { chunk({ kind: "action_finished", result: { toast: { title: "Committed 1234abc" } } }); end(null) }, 900)
      break
    case "server.getUsageSummary": usage(payload, end, () => say({ _tag: "Exit", requestId: id, exit: { _tag: "Failure", cause: [{ _tag: "Fail", error: { message: "The usage could not be read: the disk is full." } }] } })); break
    case "server.updateSettings":
      // The only setting that can be changed: whether the usage of an agent may be read.
      if (payload.providerInstanceMutation) settings.providerInstances[payload.providerInstanceMutation.instanceId] = payload.providerInstanceMutation.instance
      end(settings)
      break
    default: end(result({ tag, payload }))
  }
}

const server = createServer((request, response) => {
  const parts = []
  request.on("data", (part) => parts.push(part))
  request.on("end", () => {
    const body = Buffer.concat(parts).toString()
    const say = (value, status = 200) => response.writeHead(status, { "content-type": "application/json" }).end(JSON.stringify(value))
    const path = request.url.split("?")[0]
    if (path === "/.well-known/t3/environment") say({ environmentId: "demo", label: "devbox", serverVersion: "1", orchestrationProtocolVersion: 2 })
    else if (path === "/oauth/token") body.includes("subject_token=GOODCODE") ? say({ access_token: "demo", expires_in: 86_400 * 30 }) : say({ message: "bad" }, 401)
    else if (path === "/api/auth/websocket-ticket") say({ ticket: "demo" })
    else if (path === "/upload") response.writeHead(204).end()
    else if (path === "/picture.png") response.writeHead(200, { "content-type": "image/png" }).end(picture())
    else say({ message: "no" }, 404)
  })
})

/** One message for the socket. */
function frame(text) {
  const body = Buffer.from(text)
  const size = body.length
  const head = Buffer.alloc(size < 126 ? 2 : size < 65_536 ? 4 : 10)
  head[0] = 0x81
  head[1] = size < 126 ? size : size < 65_536 ? 126 : 127
  if (head.length === 4) head.writeUInt16BE(size, 2)
  if (head.length === 10) head.writeBigUInt64BE(BigInt(size), 2)
  return Buffer.concat([head, body])
}

server.on("upgrade", (request, socket) => {
  const accept = createHash("sha1").update(`${request.headers["sec-websocket-key"]}258EAFA5-E914-47DA-95CA-C5AB0DC85B11`).digest("base64")
  socket.write(`HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${accept}\r\n\r\n`)
  const gone = []
  let bytes = Buffer.alloc(0)
  let message = []
  socket.on("error", () => {})
  socket.on("close", () => gone.forEach((leave) => leave()))
  socket.on("data", (more) => {
    bytes = Buffer.concat([bytes, more])
    for (;;) {
      if (bytes.length < 2) return
      const short = bytes[1] & 127
      const extra = short === 126 ? 2 : short === 127 ? 8 : 0
      const start = 6 + extra
      if (bytes.length < start) return
      const size = extra === 2 ? bytes.readUInt16BE(2) : extra === 8 ? Number(bytes.readBigUInt64BE(2)) : short
      if (bytes.length < start + size) return
      const mask = bytes.subarray(start - 4, start)
      const body = Buffer.from(bytes.subarray(start, start + size).map((byte, at) => byte ^ mask[at % 4]))
      const [last, kind] = [bytes[0] & 128, bytes[0] & 15]
      bytes = bytes.subarray(start + size)
      if (kind === 8) return socket.end()
      if (kind > 1) continue
      message.push(body)
      if (!last) continue
      const asked = JSON.parse(Buffer.concat(message).toString())
      message = []
      if (process.env.DEMO_LOG) console.log(asked._tag, asked.tag ?? "", JSON.stringify(asked.payload ?? {}).slice(0, 300))
      if (asked._tag === "Ping") socket.write(frame(JSON.stringify({ _tag: "Pong" })))
      if (asked._tag === "Request") serve(asked, (value) => socket.write(frame(JSON.stringify(value))), gone)
    }
  })
})

server.listen(port, "127.0.0.1", () => console.log(`http://127.0.0.1:${port}/pair#token=GOODCODE`))
