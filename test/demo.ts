import { type ColorDepth, createTestApp } from "tui"
import { App } from "../src/app.ts"
import type { Attached, Clip } from "../src/clipboard.ts"
import type { Config, Server } from "../src/config.ts"
import type { Obj } from "../src/json.ts"
import { theme } from "../src/look.ts"
import { CallError } from "../src/rpc.ts"
import { Session, type SessionEvents } from "../src/session.ts"
import { draw } from "../src/view.ts"

export const server: Server = {
  id: "env-1",
  name: "devbox",
  base: "http://127.0.0.1:3773",
  token: "secret",
  expiresAt: Date.now() + 1e9,
  ssh: "",
  route: "",
}

/** A session with no socket: what it is asked is recorded, and tests say what the server sends. */
export class FakeSession extends Session {
  calls: { tag: string; payload: Obj }[] = []
  answers = new Map<string, unknown>()
  runs: { tag: string; payload: Obj; take: (item: unknown) => void; end: (error?: string) => void }[] = []
  /** The folders of a made-up disk, by path; null for one that cannot be read. */
  disk: { [path: string]: string[] | null } | null = null
  repositoriesAt: string[] = []
  refuse = ""
  stored: { path: string; file: Attached }[] = []

  constructor(to: Server, events: SessionEvents) {
    super(to, events)
    this.phase = "online"
  }

  override start(): void {}

  override call(tag: string, payload: Obj): Promise<unknown> {
    if (this.phase !== "online") {
      return Promise.reject(new Error("Not connected."))
    }
    this.calls.push({ tag, payload })
    if (this.disk !== null && tag === "filesystem.browse") {
      const asked = String(payload["partialPath"]).replace(/^~/, "/home/dev")
      const path = asked.replace(/[^/]+\/\.\.\/$/, "").replace(/(.)\/$/, "$1")
      const names = this.disk[path]
      if (!names) {
        return Promise.reject(new CallError("Failed to browse.", names === undefined ? { pathMissing: true } : { cause: { cause: { message: "ENOTDIR: not a directory" } } }))
      }
      return Promise.resolve({ parentPath: path, entries: names.map((name) => ({ name, fullPath: path === "/" ? `/${name}` : `${path}/${name}` })) })
    }
    if (tag === "filesystem.getMetadata") {
      return Promise.resolve({ entries: (payload["paths"] as string[]).map((path) => (this.repositoriesAt.includes(path.replace(/\/\.git$/, "")) ? { kind: "directory" } : null)) })
    }
    return this.refuse === "" ? Promise.resolve(this.answers.get(tag) ?? {}) : Promise.reject(new Error(this.refuse))
  }

  override run(tag: string, payload: Obj, take: (item: unknown) => void): Promise<void> {
    return new Promise((resolve, reject) => {
      this.runs.push({ tag, payload, take, end: (error) => (error === undefined ? resolve() : reject(new Error(error))) })
    })
  }

  protected override store(path: string, file: Attached): Promise<void> {
    this.stored.push({ path, file })
    return Promise.resolve()
  }

  sent(type: string): Obj[] {
    return this.calls.filter((call) => call.payload["type"] === type).map((call) => call.payload)
  }
}

export const at = (minutes: number) => new Date(Date.now() - minutes * 60_000).toISOString()

export function threadRow(id: string, title: string, more: Obj = {}): Obj {
  return {
    id,
    projectId: "p1",
    title,
    status: "completed",
    branch: "main",
    worktreePath: null,
    modelSelection: { instanceId: "claude", model: "opus" },
    runtimeMode: "full-access",
    interactionMode: "default",
    lineage: { relationshipToParent: null },
    pendingRuntimeRequest: null,
    createdAt: at(300),
    latestUserMessageAt: at(200),
    latestRunCompletedAt: at(190),
    lastVisitedAt: at(1),
    archivedAt: null,
    deletedAt: null,
    settledOverride: null,
    snoozedUntil: null,
    pinnedAt: null,
    ...more,
  }
}

export const project = { id: "p1", title: "shop", workspaceRoot: "/home/dev/shop", archivedAt: null }

export const providers = [
  {
    instanceId: "claude",
    displayName: "Claude",
    enabled: true,
    installed: true,
    slashCommands: [{ name: "review", description: "Review the changes" }],
    skills: [{ name: "tidy", description: "Tidy up", enabled: true }],
    models: [
      {
        slug: "opus",
        name: "Claude Opus 5.6",
        isDefault: true,
        capabilities: {
          optionDescriptors: [
            {
              id: "effort",
              label: "Reasoning",
              type: "select",
              options: [
                { id: "low", label: "Low" },
                { id: "high", label: "High", isDefault: true },
              ],
            },
          ],
        },
      },
      { slug: "haiku", name: "Claude Haiku 5.5", capabilities: {} },
    ],
  },
]

let ordinal = 0
export function item(type: string, more: Obj = {}): Obj {
  ordinal++
  return {
    id: `item-${ordinal}`,
    type,
    ordinal,
    runId: "r1",
    status: "completed",
    title: null,
    startedAt: at(5),
    completedAt: at(5),
    ...more,
  }
}

export function snapshot(id: string, items: Obj[], more: Obj = {}, extra: Obj = {}): Obj {
  return {
    kind: "snapshot",
    snapshotSequence: 1,
    historyCursor: null,
    hasMoreHistory: false,
    projection: {
      thread: threadRow(id, "Read the port from the environment"),
      runs: [{ id: "r1", status: "completed", startedAt: at(6), completedAt: at(5) }],
      runtimeRequests: [],
      messages: [],
      visibleTurnItems: items.map((entry, position) => ({ position, visibility: "local", item: entry })),
      checkpoints: [],
      providerThreads: [],
      ...more,
    },
    ...extra,
  }
}

export function start(columns = 110, rows = 32, options: { threads?: Obj[]; config?: Partial<Config>; colors?: ColorDepth } = {}) {
  const config: Config = { servers: [server], last: server.id, model: null, sidebar: true, aside: true, editor: "", open: [], ...options.config }
  const log = { quit: 0, terminal: [] as string[], copied: [] as string[], opened: [] as string[], opens: true, clip: { files: [], text: "", problem: "" } as Clip }
  let session: FakeSession | null = null
  const app: App = new App(config, {
    redraw: () => screen.frame.redraw(),
    quit: () => {
      log.quit++
    },
    terminal: (sequence) => log.terminal.push(sequence),
    clipboard: () => Promise.resolve(log.clip),
    copy: (value) => log.copied.push(value),
    open: (url) => {
      log.opened.push(url)
      return Promise.resolve(log.opens)
    },
    openSession: (to, events) => {
      session = new FakeSession(to, events)
      return session
    },
  })
  const screen = createTestApp({ columns, rows, mouse: true, theme, colors: options.colors ?? "16", view: (frame) => draw(app, frame) })
  app.start(config.servers[0] ?? null)
  const made = session as FakeSession | null
  if (made !== null) {
    made["config"]({ type: "snapshot", config: { providers, settings: { defaultRuntimeMode: "full-access" } } })
    made["heard"]({
      kind: "snapshot",
      snapshot: { projects: [project], threads: options.threads ?? [threadRow("t1", "Read the port")] },
    })
  }
  screen.settle()
  return {
    app,
    screen,
    log,
    /** The session of a started app. */
    get session(): FakeSession {
      return made as FakeSession
    },
    text: () => screen.screen().join("\n"),
    stream: (value: unknown) => {
      const ok = app.thread?.apply(value) ?? true
      made?.["events"].changed()
      screen.settle()
      return ok
    },
    /** What the stream of projects and threads says. */
    shell: (value: Obj) => {
      made?.["heard"](value)
      screen.settle()
    },
    patch: (threadId: string, patch: Obj) => {
      made?.["heard"]({ kind: "thread.patched", threadId, patch })
      screen.settle()
    },
    /** An item of a stream the screen follows, by its name there. */
    watched: (name: string, value: unknown) => {
      made?.["watches"].get(name)?.take(value)
      made?.["events"].changed()
      screen.settle()
    },
    event: (type: string, payload: Obj) => {
      app.thread?.apply({ kind: "event", event: { type, payload } })
      made?.["events"].changed()
      screen.settle()
    },
  }
}

export const tick = (ms = 0) => new Promise<void>((resolve) => setTimeout(resolve, ms))

/** What the terminal says of the mouse: a press, a drag with 32 added, or letting go. */
export const mouse = (t: ReturnType<typeof start>, code: number, x: number, y: number, up = false) =>
  t.screen.input(`\x1b[<${code};${x + 1};${y + 1}${up ? "m" : "M"}`)
