import { randomUUID } from "node:crypto"
import { ApiError, describe, download, historyPage, messageOf, PROTOCOL, protocolProblem, socketUrl, upload } from "./api.ts"
import { type Folder, type Found, under } from "./browse.ts"
import type { Attached } from "./clipboard.ts"
import type { Server } from "./config.ts"
import type { ForkPoint } from "./fork.ts"
import { bool, get, isObj, list, num, type Obj, obj, str } from "./json.ts"
import { CallError, RpcSocket } from "./rpc.ts"
import { type Provider, readProviders, Shell, ThreadModel, ThreadRow } from "./store.ts"
import { swatchesOf } from "./swatch.ts"
import { openTunnel, type Tunnel } from "./tunnel.ts"

/** `blocked` waits for the user: a new pairing, or another version. */
export type Phase = "connecting" | "online" | "offline" | "blocked"

const KEPT_THREADS = 12

export interface SessionEvents {
  changed: () => void
  /** A thread's row is new, or changed. */
  row: (row: ThreadRow) => void
}

export interface Route {
  host: string
  user: string
}

/** Something the server keeps sending while a part of the screen shows it. */
interface Watch {
  key: string
  tag: string
  payload: Obj
  take: (item: unknown) => void
  /** The stream it comes in, or "" while there is none. */
  stream: string
  failed: string
}

/** What to call a thread that starts with this message, until the server thinks of a name. */
function titleOf(text: string, files: Attached[]): string {
  const first = (text.trim().split("\n")[0] ?? "").trim()
  return first.length > 60 ? `${first.slice(0, 59).trimEnd()}…` : first || (files[0]?.name ?? "").trim()
}

/** One server: its connection, what it has said, and what can be asked of it. */
export class Session {
  server: Server
  phase: Phase = "connecting"
  problem = ""
  retryAt = 0
  shell = new Shell()
  providers: Provider[] = []
  settings: Obj = {}
  /** The folder of T3 Code's "No project", or "" from a server that does not say. */
  scratch = ""
  /** Whether the server can move a thread to another project. */
  moves = false
  /** The colors of images that were sent, by their ids: none while they are read, or cannot be. */
  swatches = new Map<string, number[]>()
  /** The thread on screen, or null. */
  thread: ThreadModel | null = null

  private events: SessionEvents
  private socket: RpcSocket | null = null
  private tunnel: Tunnel | null = null
  private base: string
  private attempt = 0
  private epoch = 0
  private retry: ReturnType<typeof setTimeout> | null = null
  private threadStream = ""
  private kept = new Map<string, ThreadModel>()
  private stopped = false
  private watches = new Map<string, Watch>()
  /** The editors the server can start, and how other machines reach it. */
  editors: string[] = []
  routes: Route[] = []

  constructor(server: Server, events: SessionEvents) {
    this.server = server
    this.base = server.base
    this.events = events
  }

  start(): void {
    void this.connect()
  }

  stop(): void {
    this.stopped = true
    this.epoch++
    if (this.retry !== null) {
      clearTimeout(this.retry)
    }
    this.socket?.close()
    this.socket = null
    this.tunnel?.stop()
    this.tunnel = null
  }

  reconnect(): void {
    if (this.retry !== null) {
      clearTimeout(this.retry)
      this.retry = null
    }
    this.epoch++
    const old = this.socket
    this.socket = null
    old?.close()
    this.attempt = 0
    void this.connect()
  }

  private async connect(): Promise<void> {
    const epoch = ++this.epoch
    this.phase = "connecting"
    this.events.changed()
    try {
      if (this.server.ssh !== "") {
        this.tunnel?.stop()
        this.tunnel = null
        const tunnel = await openTunnel(this.server.ssh, this.server.base)
        if (epoch !== this.epoch || this.stopped) {
          tunnel.stop()
          return
        }
        this.tunnel = tunnel
        this.base = tunnel.base
      }
      const about = await describe(this.base)
      if (about.protocol !== PROTOCOL) {
        this.block(protocolProblem(about))
        return
      }
      // A different machine at the saved address must not be handed this one's token.
      if (about.id !== this.server.id) {
        this.block(`${this.server.base} is now a different T3 Code server. Pair with it again.`)
        return
      }
      const url = await socketUrl(this.base, this.server.token)
      if (epoch !== this.epoch || this.stopped) {
        return
      }
      const socket: RpcSocket = new RpcSocket(
        url,
        () => {
          if (epoch === this.epoch) {
            this.opened(socket)
          }
        },
        (reason) => {
          if (epoch === this.epoch) {
            this.lost(reason)
          }
        },
      )
      this.socket = socket
    } catch (error) {
      if (epoch !== this.epoch || this.stopped) {
        return
      }
      if (error instanceof ApiError && error.auth) {
        this.block("This server no longer accepts the saved sign-in. Pair with it again.")
      } else {
        this.lost(messageOf(error))
      }
    }
  }

  private block(problem: string): void {
    this.phase = "blocked"
    this.problem = problem
    this.events.changed()
  }

  private lost(reason: string): void {
    this.socket = null
    this.threadStream = ""
    this.phase = "offline"
    this.problem = reason
    const wait = Math.min(30_000, 1_000 * 2 ** Math.min(5, this.attempt)) * (0.8 + Math.random() * 0.4)
    this.attempt++
    this.retryAt = Date.now() + wait
    this.retry = setTimeout(() => {
      this.retry = null
      void this.connect()
    }, wait)
    this.events.changed()
  }

  private opened(socket: RpcSocket): void {
    this.socket = socket
    this.phase = "online"
    this.problem = ""
    socket.stream(
      "orchestration.subscribeShell",
      {
        requestCompletionMarker: true,
        omitIdleSubagents: true,
        omitOlderSettled: true,
        acceptShellDeltas: true,
      },
      (item) => {
        // Only a server that keeps answering clears the backoff.
        this.attempt = 0
        this.heard(item)
      },
      (reason) => this.streamEnded(socket, reason),
    )
    socket.stream(
      "subscribeServerConfig",
      {},
      (item) => {
        this.config(item)
        this.events.changed()
      },
      (reason) => this.streamEnded(socket, reason),
    )
    if (this.thread) {
      this.subscribe(this.thread)
    }
    for (const watch of this.watches.values()) {
      this.follow(socket, watch)
    }
    this.events.changed()
  }

  /**
   * Keeps one stream for `name`: the same again does nothing, another replaces it, and a new
   * connection starts it over. `null` ends it.
   */
  watch(name: string, tag: string, payload: Obj | null, take: (item: unknown) => void = () => {}): void {
    const known = this.watches.get(name)
    const key = payload === null ? "" : `${tag} ${JSON.stringify(payload)}`
    if ((known?.key ?? "") === key) {
      return
    }
    if (known) {
      this.watches.delete(name)
      if (known.stream !== "") {
        this.socket?.cancel(known.stream)
      }
    }
    if (payload !== null) {
      const next: Watch = { key, tag, payload, take, stream: "", failed: "" }
      this.watches.set(name, next)
      if (this.socket !== null && this.phase === "online") {
        this.follow(this.socket, next)
      }
    }
  }

  /** What a stream that goes on asks with the next time a connection starts it over. */
  amend(name: string, payload: Obj): void {
    const known = this.watches.get(name)
    if (known) {
      known.payload = payload
      known.key = `${known.tag} ${JSON.stringify(payload)}`
    }
  }

  /** Why a watched stream has nothing to show, or "". */
  watchProblem(name: string): string {
    return this.watches.get(name)?.failed ?? ""
  }

  private follow(socket: RpcSocket, watch: Watch): void {
    watch.failed = ""
    watch.stream = socket.stream(
      watch.tag,
      watch.payload,
      (item) => {
        watch.take(item)
        this.events.changed()
      },
      (reason) => {
        watch.stream = ""
        // An older server, or a token without the right to ask: the rest still works.
        watch.failed = reason
      },
    )
  }

  /** A call that says how it goes: every item as it comes, and then the end. */
  run(tag: string, payload: Obj, take: (item: unknown) => void): Promise<void> {
    const socket = this.socket
    if (!socket || this.phase !== "online") {
      return Promise.reject(new Error("Not connected."))
    }
    return new Promise((resolve, reject) => {
      socket.stream(
        tag,
        payload,
        (item) => {
          take(item)
          this.events.changed()
        },
        (reason) => (reason === "" ? resolve() : reject(new Error(reason))),
      )
    })
  }

  /** Takes one item of the list of projects and threads. */
  private heard(item: unknown): void {
    const changed = this.shell.apply(item)
    for (const id of str(item, "kind") === "snapshot" ? this.shell.threads.keys() : changed) {
      const row = this.shell.threads.get(id)
      if (row) {
        this.events.row(row)
      }
    }
    this.events.changed()
  }

  private streamEnded(socket: RpcSocket, reason: string): void {
    if (this.socket === socket) {
      this.problem = reason
      socket.close()
    }
  }

  private takeEditors(config: unknown): void {
    if (get(config, "availableEditors") !== undefined) {
      this.editors = list(config, "availableEditors").filter((id) => typeof id === "string") as string[]
    }
    if (get(config, "remoteOpenTargets") !== undefined) {
      this.routes = list(config, "remoteOpenTargets").map((route) => ({ host: str(route, "host"), user: str(route, "username") }))
    }
  }

  private config(item: unknown): void {
    const type = str(item, "type")
    const config = get(item, "config")
    if (type === "snapshot") {
      this.providers = readProviders(list(config, "providers"))
      this.settings = obj(config, "settings")
      this.scratch = str(config, "scratchWorkspaceRoot")
      this.moves = bool(get(get(config, "environment"), "capabilities"), "threadWorkspaceMoves")
      this.takeEditors(config)
    } else if (type === "providerStatuses") {
      this.providers = readProviders(list(get(item, "payload"), "providers"))
    } else if (type === "settingsUpdated") {
      this.settings = obj(get(item, "payload"), "settings")
    } else {
      this.takeEditors(get(item, "payload"))
    }
  }

  private subscribe(model: ThreadModel): void {
    const socket = this.socket
    if (!socket || this.phase !== "online") {
      return
    }
    if (this.threadStream !== "") {
      socket.cancel(this.threadStream)
    }
    let stream = ""
    stream = socket.stream(
      "orchestration.subscribeThread",
      {
        threadId: model.id,
        requestCompletionMarker: true,
        acceptBoundedSnapshot: true,
        acceptTextDeltas: true,
        acceptPrunedOffWindowMessages: true,
      },
      (item) => {
        if (this.thread !== model) {
          return
        }
        if (!model.apply(item)) {
          this.subscribe(model)
        }
        this.events.changed()
      },
      (reason) => {
        if (this.thread === model && this.threadStream === stream && reason !== "") {
          model.error = reason
          this.events.changed()
        }
      },
    )
    this.threadStream = stream
  }

  /** Shows a thread: at once from what was kept, then as the server has it. */
  open(id: string): ThreadModel {
    if (this.thread?.id === id) {
      return this.thread
    }
    const model = this.kept.get(id) ?? new ThreadModel(id)
    this.kept.delete(id)
    this.kept.set(id, model)
    if (this.kept.size > KEPT_THREADS) {
      for (const oldest of this.kept.keys()) {
        this.kept.delete(oldest)
        break
      }
    }
    this.thread = model
    this.subscribe(model)
    this.visit(id)
    return model
  }

  close(): void {
    if (this.threadStream !== "") {
      this.socket?.cancel(this.threadStream)
      this.threadStream = ""
    }
    this.thread = null
  }

  call(tag: string, payload: Obj): Promise<unknown> {
    const socket = this.socket
    if (!socket || this.phase !== "online") {
      return Promise.reject(new Error("Not connected."))
    }
    return socket.call(tag, payload)
  }

  command(type: string, threadId: string, fields: Obj = {}): Promise<unknown> {
    return this.call("orchestration.dispatchCommand", {
      type,
      commandId: randomUUID(),
      threadId,
      ...fields,
    })
  }

  /** Marks a thread as read. Losing this is harmless, so a failure says nothing. */
  visit(id: string): void {
    if (this.phase === "online") {
      const visitedAt = new Date().toISOString()
      this.command("thread.visit", id, { visitedAt }).catch(() => {})
    }
  }

  /** Gives the server the files of a message, and returns them as the message names them. */
  private async upload(files: Attached[]): Promise<unknown[]> {
    const out: unknown[] = []
    for (const file of files) {
      const about = { type: file.image ? "image" : "file", name: file.name, mimeType: file.mime, sizeBytes: file.bytes.length }
      const slot = await this.call("attachments.createUploadUrl", about)
      await this.store(str(slot, "relativeUrl"), file)
      const id = str(slot, "attachmentId")
      if (file.swatches) {
        this.swatches.set(id, file.swatches)
      }
      out.push({ ...about, id })
    }
    return out
  }

  /** Reads the colors of an image that was sent, once. */
  async readSwatches(id: string): Promise<void> {
    this.swatches.set(id, [])
    this.swatches.set(id, await swatchesOf(await this.attachment(id)))
  }

  /** The bytes of an image or a file that was sent. */
  async attachment(id: string): Promise<Buffer> {
    const slot = await this.call("assets.createUrl", { resource: { _tag: "attachment", attachmentId: id } })
    const path = str(slot, "relativeUrl")
    if (path === "") {
      throw new Error("The server does not have it.")
    }
    return await this.fetched(path)
  }

  protected fetched(path: string): Promise<Buffer> {
    return download(`${this.base}${path}`)
  }

  protected store(path: string, file: Attached): Promise<void> {
    return upload(`${this.base}${path}`, file.mime, file.bytes)
  }

  async send(threadId: string, text: string, queue: boolean, files: Attached[]): Promise<unknown> {
    const attachments = await this.upload(files)
    const seed = titleOf(text, files)
    return await this.command("message.dispatch", threadId, {
      createdBy: "user",
      creationSource: "web",
      messageId: randomUUID(),
      text,
      attachments,
      // Names a side chat by its first message. The server ignores it where there is a name.
      ...(seed === "" ? {} : { titleSeed: seed }),
      dispatchMode: { type: queue ? "queue_after_active" : "start_immediately" },
      ...(queue ? {} : { deliveryIntent: "auto" }),
    })
  }

  async launch(input: {
    projectId: string
    text: string
    model: Obj
    runtimeMode: string
    interactionMode: string
    worktree: boolean
    files: Attached[]
  }): Promise<string> {
    const attachments = await this.upload(input.files)
    const threadId = randomUUID()
    await this.call("orchestration.launchThread", {
      commandId: randomUUID(),
      threadId,
      projectId: input.projectId,
      title: titleOf(input.text, input.files) || "New thread",
      generateTitle: true,
      modelSelection: input.model,
      runtimeMode: input.runtimeMode,
      interactionMode: input.interactionMode,
      workspaceStrategy: input.worktree ? { type: "worktree" } : { type: "root" },
      initialMessage: { text: input.text, attachments },
    })
    return threadId
  }

  /** Starts a side chat: a copy of the thread so far, to ask in without the thread hearing of it. */
  async sideChat(sourceThreadId: string): Promise<string> {
    const targetThreadId = randomUUID()
    await this.call("orchestration.dispatchCommand", {
      type: "thread.fork",
      commandId: randomUUID(),
      createdBy: "user",
      creationSource: "web",
      sourceThreadId,
      targetThreadId,
      sourcePoint: { type: "latest_stable" },
      sideChat: true,
      title: "Side chat",
    })
    return targetThreadId
  }

  /** Starts a thread of its own with what another held up to the end of a turn. */
  async fork(from: ForkPoint, title: string): Promise<string> {
    const targetThreadId = randomUUID()
    await this.call("orchestration.dispatchCommand", {
      type: "thread.fork",
      commandId: randomUUID(),
      createdBy: "user",
      creationSource: "web",
      sourceThreadId: from.threadId,
      targetThreadId,
      sourcePoint: { type: "run", runId: from.runId },
      title,
    })
    return targetThreadId
  }

  /** Stops the agent. Queued messages wait instead of starting the next turn. */
  interrupt(model: ThreadModel): Promise<unknown> {
    const run = model.activeRun()
    if (!run) {
      // Between turns, what it waits for is all there is to stop.
      return this.command("thread.stop", model.id)
    }
    return this.command("run.interrupt", model.id, { runId: str(run, "id"), holdQueue: true })
  }

  /** A thread's relatives, with the ended agents that the list of threads leaves out. */
  async family(id: string): Promise<ThreadRow[]> {
    const found = await this.call("orchestration.getThreadFamily", { threadId: id })
    return list(found, "threads").filter(isObj).map((raw) => new ThreadRow(raw))
  }

  /** The folder's changes that are not committed. */
  async uncommitted(cwd: string): Promise<string> {
    const found = await this.call("review.getDiffPreview", { cwd, sourceKind: "working-tree" })
    let out = ""
    for (const source of list(found, "sources")) {
      if (str(source, "kind") === "working-tree") {
        out += str(source, "diff")
      }
    }
    return out
  }

  async browse(folder: string): Promise<Found> {
    try {
      const found = await this.call("filesystem.browse", { partialPath: folder })
      const folders: Folder[] = []
      for (const entry of list(found, "entries")) {
        folders.push({ name: str(entry, "name"), path: str(entry, "fullPath") })
      }
      return { state: "ready", path: str(found, "parentPath"), folders, problem: "" }
    } catch (error) {
      const sent = error instanceof CallError ? error.sent : null
      const cause = str(get(get(sent, "cause"), "cause"), "message")
      const missing = bool(sent, "pathMissing") || cause.startsWith("ENOENT")
      const problem = cause.startsWith("ENOTDIR")
        ? "That is a file, not a folder."
        : str(sent, "failure") === "windows_path_unsupported"
          ? "This server does not run Windows, so it has no such path."
          : messageOf(error)
      return { state: missing ? "missing" : "failed", path: "", folders: [], problem }
    }
  }

  /** Moves a thread to another project, or to none. Its agent works in the folder this returns from then on. */
  async move(threadId: string, projectId: string): Promise<string> {
    const target = projectId === "" ? { type: "scratch" } : { type: "project", projectId }
    return str(await this.call("threads.moveWorkspace", { threadId, target }), "cwd")
  }

  /** Which of these folders hold a Git repository, or a worktree of one. */
  async repositories(paths: string[]): Promise<string[]> {
    const found = await this.call("filesystem.getMetadata", { paths: paths.map((path) => under(path, ".git")) })
    const entries = list(found, "entries")
    return paths.filter((_path, index) => isObj(entries[index]))
  }

  /** Makes a project of a folder, and the folder too when it is to be a new one. */
  async addProject(path: string, create: boolean): Promise<string> {
    const projectId = randomUUID()
    const title = path.replace(/[/\\]+$/, "").split(/[/\\]/).pop() ?? path
    const made = await this.call("projects.mutate", {
      type: "project.create",
      commandId: randomUUID(),
      projectId,
      title: title === "" ? path : title,
      workspaceRoot: path,
      ...(create ? { createWorkspaceRootIfMissing: true } : {}),
    })
    return str(made, "id") || projectId
  }

  async searchFiles(cwd: string, query: string): Promise<{ path: string; folder: boolean }[]> {
    const found = await this.call("projects.searchEntries", { cwd, query, limit: 30 })
    const out: { path: string; folder: boolean }[] = []
    for (const entry of list(found, "entries")) {
      out.push({ path: str(entry, "path"), folder: str(entry, "kind") === "directory" })
    }
    return out
  }

  /** The changes of one turn, or of every turn so far. */
  async diff(model: ThreadModel, whole: boolean): Promise<string> {
    const to = model.turns
    if (to < 1) {
      return ""
    }
    const found = whole
      ? await this.call("orchestration.getFullThreadDiff", { threadId: model.id, toTurnCount: to })
      : await this.call("orchestration.getTurnDiff", {
          threadId: model.id,
          fromTurnCount: to - 1,
          toTurnCount: to,
        })
    let out = str(found, "diff")
    for (const repository of list(found, "repositories")) {
      const more = str(repository, "diff")
      if (more !== "") {
        out += `${out === "" || out.endsWith("\n") ? "" : "\n"}${more}`
      }
    }
    return out
  }

  /** Loads a row's full output, which the server leaves out of the stream when it is long. */
  async loadItem(model: ThreadModel, id: string): Promise<void> {
    const found = get(await this.call("orchestration.getTurnItem", { threadId: model.id, itemId: id }), "item")
    if (isObj(found)) {
      model.apply({ kind: "event", event: { type: "turn-item.updated", payload: found } })
      this.events.changed()
    }
  }

  async loadHistory(model: ThreadModel): Promise<void> {
    if (!model.hasMore || model.loadingHistory || this.phase !== "online") {
      return
    }
    model.loadingHistory = true
    this.events.changed()
    try {
      const page = await historyPage(this.base, this.server.token, model.id, model.cursor)
      model.prepend(list(page, "items"))
      model.cursor = str(page, "nextCursor")
      model.hasMore = get(page, "hasMoreHistory") === true && model.cursor !== ""
    } catch (error) {
      model.error = messageOf(error)
      model.hasMore = false
    } finally {
      model.loadingHistory = false
      this.events.changed()
    }
  }

  /** Waits for one more page of history. */
  async earlier(model: ThreadModel): Promise<void> {
    const { cursor } = model
    while (model.loadingHistory) {
      await new Promise((done) => setTimeout(done, 50))
    }
    if (model.hasMore && model.cursor === cursor) {
      await this.loadHistory(model)
    }
    if (model.hasMore && model.cursor === cursor) {
      throw new Error("The earlier messages could not be loaded.")
    }
  }

  contextUsed(model: ThreadModel): number {
    const max = num(model.context, "maxTokens")
    return max > 0 ? Math.min(1, num(model.context, "usedTokens") / max) : -1
  }
}
