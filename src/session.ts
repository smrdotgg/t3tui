import { randomUUID } from "node:crypto"
import { ApiError, describe, historyPage, messageOf, PROTOCOL, protocolProblem, socketUrl, upload } from "./api.ts"
import { type Folder, type Found, under } from "./browse.ts"
import type { Attached } from "./clipboard.ts"
import type { Server } from "./config.ts"
import { bool, get, isObj, list, num, type Obj, obj, str } from "./json.ts"
import { CallError, RpcSocket } from "./rpc.ts"
import { type Provider, readProviders, Shell, ThreadModel, type ThreadRow } from "./store.ts"
import { openTunnel, type Tunnel } from "./tunnel.ts"

/** `blocked` waits for the user: a new pairing, or another version. */
export type Phase = "connecting" | "online" | "offline" | "blocked"

const KEPT_THREADS = 12

export interface SessionEvents {
  changed: () => void
  /** A thread's row changed: what it was and what it is now. */
  row: (before: string, row: ThreadRow) => void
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
        const id = str(item, "threadId") || str(get(item, "thread"), "id")
        const before = id === "" ? "" : (this.shell.threads.get(id)?.attention() ?? "")
        const changed = this.shell.apply(item)
        const row = this.shell.threads.get(changed)
        if (row) {
          this.events.row(before, row)
        }
        this.events.changed()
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
    this.events.changed()
  }

  private streamEnded(socket: RpcSocket, reason: string): void {
    if (this.socket === socket) {
      this.problem = reason
      socket.close()
    }
  }

  private config(item: unknown): void {
    const type = str(item, "type")
    const config = get(item, "config")
    if (type === "snapshot") {
      this.providers = readProviders(list(config, "providers"))
      this.settings = obj(config, "settings")
    } else if (type === "providerStatuses") {
      this.providers = readProviders(list(get(item, "payload"), "providers"))
    } else if (type === "settingsUpdated") {
      this.settings = obj(get(item, "payload"), "settings")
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
      out.push({ ...about, id: str(slot, "attachmentId") })
    }
    return out
  }

  protected store(path: string, file: Attached): Promise<void> {
    return upload(`${this.base}${path}`, file.mime, file.bytes)
  }

  async send(threadId: string, text: string, queue: boolean, files: Attached[]): Promise<unknown> {
    const attachments = await this.upload(files)
    return await this.command("message.dispatch", threadId, {
      createdBy: "user",
      creationSource: "web",
      messageId: randomUUID(),
      text,
      attachments,
      ...(queue
        ? { dispatchMode: { type: "queue_after_active" } }
        : { deliveryIntent: "auto", dispatchMode: { type: "start_immediately" } }),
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
    const first = input.text.trim().split("\n")[0] ?? ""
    await this.call("orchestration.launchThread", {
      commandId: randomUUID(),
      threadId,
      projectId: input.projectId,
      title: first.length > 60 ? `${first.slice(0, 59).trimEnd()}…` : first || input.files[0]?.name || "New thread",
      generateTitle: true,
      modelSelection: input.model,
      runtimeMode: input.runtimeMode,
      interactionMode: input.interactionMode,
      workspaceStrategy: input.worktree ? { type: "worktree" } : { type: "root" },
      initialMessage: { text: input.text, attachments },
    })
    return threadId
  }

  /** Stops the agent. Queued messages wait instead of starting the next turn. */
  interrupt(model: ThreadModel): Promise<unknown> {
    const run = model.activeRun()
    if (!run) {
      return Promise.resolve(null)
    }
    return this.command("run.interrupt", model.id, { runId: str(run, "id"), holdQueue: true })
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

  contextUsed(model: ThreadModel): number {
    const max = num(model.context, "maxTokens")
    return max > 0 ? Math.min(1, num(model.context, "usedTokens") / max) : -1
  }
}
