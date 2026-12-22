import { randomUUID } from "node:crypto"
import { existsSync } from "node:fs"
import { messageOf } from "./api.ts"
import type { App, Choice } from "./app.ts"
import { saveConfig } from "./config.ts"
import { ago, baseName, clean, oneLine, plural, took } from "./format.ts"
import { bool, get, isObj, list, num, type Obj, obj, str, time } from "./json.ts"
import { fileOf } from "./links.ts"
import { editorName, isJetBrains, remoteEditors, remoteUrl, routeOf } from "./open.ts"
import { isLoopback } from "./remote.ts"
import { CallError } from "./rpc.ts"
import type { Route } from "./session.ts"
import { type Agent, active, type Background, type ThreadRow } from "./store.ts"
import { readTerminal, type TerminalRow } from "./terminal.ts"
import { openTunnel, type Tunnel, validTarget } from "./tunnel.ts"

export type Tone = "plain" | "dim" | "accent" | "good" | "bad" | "warn" | "add"

/** One row of the panel. */
export interface AsideRow {
  id: string
  kind: "heading" | "row" | "gap"
  mark: string
  tone: Tone
  /** Its mark turns while what it names goes on. */
  spins: boolean
  label: string
  detail: string
  end: string
  run: (() => void) | null
  /** What `x` does to it, and the word for that. */
  other: { word: string; run: () => void } | null
}

interface Git {
  repository: boolean
  branch: string
  isDefault: boolean
  hasRemote: boolean
  hasUpstream: boolean
  changed: boolean
  files: number
  added: number
  removed: number
  ahead: number
  behind: number
  aheadOfDefault: number
}

interface GitPlace {
  folder: string
  branch: string
  isDefault: boolean
  threadId: string
  projectId: string
}

interface PullRequest {
  number: number
  title: string
  url: string
  state: string
}

interface LocalServer {
  port: number
  name: string
  pid: number
  url: string
  threadId: string
}

interface Script {
  name: string
  command: string
}

/** How many ended agents and side chats show before "more" is pressed. */
const FEW = 4

export function agentMark(status: string): { mark: string; tone: Tone } {
  switch (status) {
    case "completed":
    case "idle":
      return { mark: "✓", tone: "good" }
    case "failed":
      return { mark: "×", tone: "bad" }
    case "cancelled":
    case "interrupted":
      return { mark: "■", tone: "dim" }
    default:
      return { mark: "○", tone: "accent" }
  }
}

const GIT_PROBLEMS: { [reason: string]: string } = {
  authentication_failed: "Git could not sign in to the remote from the server.",
  branch_already_exists: "There is a branch with that name already.",
  branch_checked_out_in_worktree: "That branch is checked out in another worktree.",
  config_locked: "Another Git command holds this repository's config.",
  host_key_unverified: "The server does not know the remote's SSH host key yet.",
  push_hook_failed: "The pre-push hook refused.",
  push_rejected_by_remote: "The remote refused the push.",
  push_rejected_non_fast_forward: "The remote has commits this branch does not. Pull first.",
  ref_name_conflict: "Another branch's name is in the way of that one.",
  ref_not_found: "Git found no such branch.",
  remote_unreachable: "The server cannot reach the remote.",
}

/** Why a Git action failed. The server keeps what Git itself printed out of what it sends. */
export function gitProblem(error: unknown, hook: string): string {
  const sent = error instanceof CallError ? error.sent : null
  const known = GIT_PROBLEMS[str(sent, "reason")] ?? ""
  if (known !== "") {
    return known
  }
  if (hook !== "") {
    return `A hook refused: ${oneLine(clean(hook))}`
  }
  const said = str(sent, "detail") || messageOf(error)
  return said.includes("non-zero status") ? "Git refused, and the server does not say why. Try it in a terminal, on ctrl+t." : oneLine(clean(said))
}

/** What surrounds the thread on screen: its folder and branch, agents, side chats, terminals and servers. */
export class Aside {
  private app: App
  /** Drawn beside the thread, or over it, now. */
  shown = false
  /** Whether there is room for it beside the thread, and whether it is there. */
  fits = false
  beside = false
  focus = false
  at = ""
  top = 0
  /** Set while the wheel, not the selection, decides what shows. */
  held = false
  x = 0
  /** The most columns there is room for. */
  most = 0
  terminals = new Map<string, TerminalRow>()
  private git: Git | null = null
  private branchRequest: PullRequest | null = null
  private folder = ""
  private servers: LocalServer[] = []
  private automations: unknown[] = []
  /** The Git action under way in each folder, as the server words it. */
  private actions = new Map<string, string>()
  private opened = new Set<string>()
  private family = new Map<string, ThreadRow[]>()
  private tunnels = new Map<number, Promise<Tunnel>>()

  constructor(app: App) {
    this.app = app
  }

  /** Forgets one server's state for another's. */
  reset(): void {
    this.terminals.clear()
    this.git = null
    this.branchRequest = null
    this.folder = ""
    this.servers = []
    this.automations = []
    this.actions.clear()
    this.family.clear()
    this.stop()
  }

  /** Closes the ways opened to the server's ports. */
  stop(): void {
    for (const tunnel of this.tunnels.values()) {
      tunnel.then(
        (open) => open.stop(),
        () => {},
      )
    }
    this.tunnels.clear()
  }

  /** Asks the server for what the screen shows, and to stop sending the rest. */
  follow(): void {
    const session = this.app.session
    if (session === null) {
      return
    }
    session.watch("terminals", "subscribeTerminalMetadata", {}, (item) => this.takeTerminals(item))
    const folder = this.app.folder()
    if (folder !== this.folder) {
      this.folder = folder
      this.git = null
      this.branchRequest = null
    }
    // Only an open panel has the server ask the remote again and again.
    const ask = folder === "" ? null : { cwd: folder, includeRemote: this.shown, omitWorkingTreeFiles: true }
    session.watch("git", "subscribeVcsStatus", ask, (item) => this.takeGit(folder, item))
    const thread = this.app.thread?.id ?? ""
    const wanted = this.shown && thread !== ""
    session.watch("servers", "subscribeDiscoveredLocalServers", wanted ? {} : null, (item) => this.takeServers(item))
    session.watch("automations", "scheduledTasks.subscribe", wanted ? {} : null, (item) => {
      this.automations = list(item, "tasks")
    })
    if (wanted && session.phase === "online" && !this.family.has(thread)) {
      // The list of threads leaves out agents that ended.
      this.family.set(thread, [])
      session.family(thread).then(
        (rows) => {
          this.family.set(thread, rows)
          this.app.redraw()
        },
        () => {},
      )
    }
  }

  private takeTerminals(item: unknown): void {
    const type = str(item, "type")
    const put = (raw: unknown) => {
      const terminal = readTerminal(raw)
      this.terminals.set(`${terminal.threadId}/${terminal.id}`, terminal)
    }
    if (type === "snapshot") {
      this.terminals.clear()
      list(item, "terminals").forEach(put)
    } else if (type === "upsert") {
      put(get(item, "terminal"))
    } else if (type === "remove") {
      this.terminals.delete(`${str(item, "threadId")}/${str(item, "terminalId")}`)
    }
  }

  private takeGit(folder: string, item: unknown): void {
    if (folder !== this.folder) {
      return
    }
    const local = get(item, "local")
    const remote = get(item, "remote")
    const git: Git = this.git ?? {
      repository: false,
      branch: "",
      isDefault: false,
      hasRemote: false,
      hasUpstream: false,
      changed: false,
      files: 0,
      added: 0,
      removed: 0,
      ahead: 0,
      behind: 0,
      aheadOfDefault: 0,
    }
    if (isObj(local)) {
      const tree = get(local, "workingTree")
      git.repository = bool(local, "isRepo")
      git.branch = str(local, "refName")
      git.isDefault = bool(local, "isDefaultRef")
      git.hasRemote = bool(local, "hasPrimaryRemote")
      git.changed = bool(local, "hasWorkingTreeChanges")
      git.files = num(tree, "fileCount", list(tree, "files").length)
      git.added = num(tree, "insertions")
      git.removed = num(tree, "deletions")
    }
    if (isObj(remote)) {
      const request = get(remote, "pr")
      git.hasUpstream = bool(remote, "hasUpstream")
      git.ahead = num(remote, "aheadCount")
      git.behind = num(remote, "behindCount")
      git.aheadOfDefault = num(remote, "aheadOfDefaultCount", git.ahead)
      this.branchRequest = isObj(request)
        ? { number: num(request, "number"), title: str(request, "title"), url: str(request, "url"), state: bool(request, "isDraft") ? "draft" : str(request, "state") }
        : null
    }
    this.git = git
  }

  private takeServers(item: unknown): void {
    this.servers = list(item, "servers").map((server) => ({
      port: num(server, "port"),
      name: str(server, "processName"),
      pid: num(server, "pid"),
      url: str(server, "url"),
      threadId: str(get(server, "terminal"), "threadId") || str(get(server, "agent"), "threadId"),
    }))
  }

  // What there is

  /** The folder's changes that are not committed, or null when there are none to tell of. */
  changes(): { added: number; removed: number; files: number } | null {
    return this.git?.repository && this.git.changed ? this.git : null
  }

  /** The Git action under way in the folder on screen, or "". */
  doing(): string {
    return this.actions.get(this.folder) ?? ""
  }

  branch(): string {
    return this.git?.branch || str(this.app.threadRaw(), "branch")
  }

  /** This thread's terminals, in the order they were made. */
  ownTerminals(): TerminalRow[] {
    const thread = this.app.thread?.id ?? ""
    const number = (id: string) => Number(/^term-(\d+)$/.exec(id)?.[1] ?? 1e6)
    return [...this.terminals.values()].filter((row) => row.threadId === thread).sort((left, right) => number(left.id) - number(right.id) || (left.id < right.id ? -1 : 1))
  }

  /** The agents of the thread on screen: what it says itself, and the ones only the server's family list has. */
  agents(): Agent[] {
    const thread = this.app.thread
    if (thread === null) {
      return []
    }
    const out = thread.agents()
    const known = new Set(out.map((agent) => agent.threadId))
    for (const row of this.family.get(thread.id) ?? []) {
      const lineage = obj(row.raw, "lineage")
      if (str(lineage, "parentThreadId") === thread.id && str(lineage, "relationshipToParent") === "subagent" && !known.has(row.id)) {
        const latest = this.app.session?.shell.threads.get(row.id) ?? row
        out.push({
          id: latest.id,
          title: latest.title,
          status: latest.working ? "running" : latest.status,
          threadId: latest.id,
          runId: "",
          model: str(obj(latest.raw, "modelSelection"), "model"),
          progress: "",
          startedAt: time(latest.raw, "createdAt"),
          endedAt: latest.activity(),
          own: str(latest.raw, "creationSource") !== "provider",
          raw: latest.raw,
        })
      }
    }
    return out
  }

  runningAgents(): number {
    return this.agents().filter(active).length
  }

  /** What the thread on screen has running in its background. */
  background(): Background[] {
    const thread = this.app.thread
    return thread === null ? [] : thread.background(this.app.session?.shell.threads.get(thread.id)?.raw ?? null)
  }

  /** The side chats of the thread on screen, newest first. */
  sideChats(): ThreadRow[] {
    const thread = this.app.thread?.id ?? ""
    const out: ThreadRow[] = []
    for (const row of thread === "" ? [] : (this.app.session?.shell.threads.values() ?? [])) {
      const lineage = obj(row.raw, "lineage")
      if (bool(lineage, "sideChat") && str(lineage, "parentThreadId") === thread && str(row.raw, "archivedAt") === "" && str(row.raw, "deletedAt") === "") {
        out.push(row)
      }
    }
    return out.sort((left, right) => right.activity() - left.activity())
  }

  scripts(): Script[] {
    const project = this.app.session?.shell.projects.get(this.app.projectId())
    const settings = this.app.session?.settings ?? {}
    if (!project) {
      return []
    }
    const usual = list(settings, "defaultProjectScripts")
    const override = get(obj(obj(settings, "projectSettingsOverrides"), project.id), "defaultProjectScripts")
    const older = get(obj(settings, "projectScriptOverrides"), project.id)
    const own = list(project.raw, "scripts")
    const found = Array.isArray(override)
      ? (override as unknown[])
      : bool(settings, "projectSettingsFolded") || older === null
        ? usual
        : Array.isArray(older)
          ? (older as unknown[])
          : own.length > 0
            ? own
            : usual
    return found.map((script) => ({ name: str(script, "name"), command: str(script, "command") })).filter((script) => script.command !== "")
  }

  private requests(): PullRequest[] {
    const out: PullRequest[] = []
    const raw = this.app.draft === null ? this.app.threadRaw() : {}
    for (const link of list(raw, "pullRequests")) {
      const known = get(link, "snapshot")
      if (str(link, "url") !== "" && str(link, "source") !== "stack-dismissed") {
        out.push({ number: num(link, "number"), title: str(known, "title"), url: str(link, "url"), state: bool(known, "isDraft") ? "draft" : str(known, "state") })
      }
    }
    const own = this.branchRequest
    if (own !== null) {
      const known = out.findIndex((item) => item.url === own.url)
      if (known >= 0) {
        out[known] = own
      } else {
        out.push(own)
      }
    }
    return out
  }

  // The panel's rows

  rows(): AsideRow[] {
    const out: AsideRow[] = []
    const app = this.app
    const session = app.session
    if (session === null || !session.shell.ready) {
      return out
    }
    const gap = () => out.push({ id: "", kind: "gap", mark: "", tone: "plain", spins: false, label: "", detail: "", end: "", run: null, other: null })
    const heading = (label: string, end = "", tone: Tone = "dim") => {
      if (out.length > 0) {
        gap()
      }
      out.push({ id: "", kind: "heading", mark: "", tone, spins: false, label, detail: "", end, run: null, other: null })
    }
    const row = (id: string, mark: string, tone: Tone, label: string, run: (() => void) | null, more: Partial<AsideRow> = {}) =>
      out.push({ id, kind: "row", mark, tone, spins: false, label: clean(label), detail: "", end: "", run, other: null, ...more })
    const now = Date.now()
    const thread = app.thread

    const parent = app.parent()
    if (parent !== "") {
      row("parent", "‹", "accent", app.titleOf(parent) || "Main thread", () => app.openThread(parent), { end: "alt+u" })
      gap()
    }

    this.workspace(row)

    const steps = thread?.steps() ?? []
    if (steps.length > 0) {
      const done = steps.filter((step) => step.status === "completed").length
      heading("Tasks", `${done}/${steps.length}`)
      const at = steps.findIndex((step) => step.status !== "completed")
      const all = this.opened.has("tasks") || steps.length <= 6
      const shown = all ? steps : steps.slice(Math.max(0, Math.min(steps.length - 5, at < 0 ? steps.length : at - 1))).slice(0, 5)
      for (const step of shown) {
        const running = step.status === "running"
        const finished = step.status === "completed"
        row("", finished ? "✓" : "○", finished ? "good" : running ? "accent" : "dim", step.text, null, { spins: running })
      }
      if (!all) {
        this.more(row, "tasks", steps.length - shown.length)
      }
    }

    if (thread !== null) {
      this.agentRows(heading, row, now)
      this.backgroundRows(heading, row, now)
      this.sideRows(heading, row, now)
      this.terminalRows(heading, row)
    }

    const servers = this.servers.filter((server) => server.threadId === thread?.id)
    if (servers.length > 0) {
      heading("Servers")
      for (const server of servers) {
        row(`server:${server.port}`, "●", "good", `:${server.port}`, () => this.openServer(server), {
          detail: server.name,
          other: { word: "stop", run: () => app.report(session.call("preview.stopLocalServer", { pid: server.pid, port: server.port })) },
        })
      }
    }

    const automations = this.automations.filter((task) => str(task, "threadId") === thread?.id)
    if (automations.length > 0) {
      heading("Automations")
      for (const task of automations) {
        const next = time(task, "nextRunAt")
        const on = bool(task, "enabled")
        const failed = str(task, "lastRunStatus") === "failed"
        row(`automation:${str(task, "id")}`, failed ? "×" : on ? "◷" : "‖", failed ? "bad" : on ? "accent" : "dim", str(task, "title"), () => this.pickAutomation(task), {
          end: !on ? "paused" : next > now ? `in ${ago(now, next)}`.replace("in now", "soon") : "",
        })
      }
    }

    const limits = app.provider(str(app.selection(), "instanceId"))?.limits ?? []
    if (limits.length > 0) {
      heading("Usage")
      for (const limit of limits) {
        const left = limit.resetsAt > now ? took(Math.ceil((limit.resetsAt - now) / 60_000) * 60_000).split(" ")[0] : ""
        row(`limit:${limit.label}`, "", limit.used >= 90 ? "bad" : limit.used >= 75 ? "warn" : "plain", limit.label, () => app.usage.show("limits"), {
          end: `${Math.round(limit.used)}%${left === "" ? "" : ` · resets in ${left}`}`,
        })
      }
    }
    return out
  }

  private more(row: (id: string, mark: string, tone: Tone, label: string, run: () => void) => void, name: string, count: number): void {
    row(`more:${name}`, "", "dim", `${count} more`, () => {
      this.opened.add(name)
    })
  }

  private workspace(row: (id: string, mark: string, tone: Tone, label: string, run: (() => void) | null, more?: Partial<AsideRow>) => void): void {
    const git = this.git
    const folder = this.app.folder()
    if (folder === "") {
      return
    }
    row("editor", "↗", "accent", `Open in ${editorName(this.editor())}`, () => this.openEditor(), {
      end: "alt+o",
      other: { word: "choose", run: () => this.pickEditor() },
    })
    if (git === null || !git.repository) {
      row("folder", "", "plain", baseName(folder), () => this.copyFolder(), { end: git === null ? "" : "no repository" })
      return
    }
    const apart = `${git.ahead > 0 ? `↑${git.ahead}` : ""}${git.ahead > 0 && git.behind > 0 ? " " : ""}${git.behind > 0 ? `↓${git.behind}` : ""}`
    row("branch", "", "plain", git.branch || "No branch", () => this.pickBranch(), {
      end: apart || (str(this.app.threadRaw(), "worktreePath") !== "" && this.app.draft === null ? "worktree" : ""),
    })
    if (git.changed) {
      row("changes", "", "plain", git.files > 0 ? `${plural(git.files, "changed file")}` : "Changed files", () => this.app.showDiff("files"), { end: `+${git.added} -${git.removed}`, tone: "add" })
    }
    if (this.doing() !== "") {
      row("", "○", "accent", this.doing(), null, { spins: true })
    } else {
      const actions = this.gitActions()
      if (actions.length > 0) {
        const first = actions[0]
        row("git", "", "plain", first?.label ?? "", () => first?.run(), {
          end: actions.length > 1 ? "x more" : "",
          other: actions.length > 1 ? { word: "more", run: () => this.pickGit() } : null,
        })
      }
    }
    for (const request of this.requests()) {
      const tone: Tone = request.state === "open" ? "good" : request.state === "merged" ? "accent" : "dim"
      row(`pr:${request.url}`, "", "plain", `#${request.number} ${request.title}`, () => this.openLink(request.url), {
        end: request.state,
        tone,
        other: { word: "copy", run: () => this.app.copyText(request.url, "Copied the link.") },
      })
    }
  }

  private agentRows(
    heading: (label: string, end?: string, tone?: Tone) => void,
    row: (id: string, mark: string, tone: Tone, label: string, run: (() => void) | null, more?: Partial<AsideRow>) => void,
    now: number,
  ): void {
    const agents = this.agents()
    if (agents.length === 0) {
      return
    }
    const running = agents.filter(active).length
    heading("Agents", running > 0 ? `${running} running` : "", running > 0 ? "accent" : "dim")
    const most = this.opened.has("agents") ? agents.length : Math.max(running, FEW)
    for (const agent of agents.slice(0, most)) {
      const { mark, tone } = agentMark(agent.status)
      const works = active(agent)
      row(`agent:${agent.id}`, mark, tone, oneLine(agent.title), () => this.openAgent(agent), {
        spins: agent.status === "running" || agent.status === "pending",
        end: works ? (agent.startedAt > 0 ? took(now - agent.startedAt) : "") : ago(agent.endedAt, now),
        other: works && (agent.threadId !== "" || agent.runId !== "") ? { word: "stop", run: () => this.stopAgent(agent) } : null,
      })
    }
    if (agents.length > most) {
      this.more(row, "agents", agents.length - most)
    }
  }

  private backgroundRows(
    heading: (label: string, end?: string, tone?: Tone) => void,
    row: (id: string, mark: string, tone: Tone, label: string, run: (() => void) | null, more?: Partial<AsideRow>) => void,
    now: number,
  ): void {
    const tasks = this.background()
    if (tasks.length === 0) {
      return
    }
    heading("Background", `${tasks.length} running`, "accent")
    const most = this.opened.has("background") ? tasks.length : FEW
    for (const task of tasks.slice(0, most)) {
      const spent = task.startedAt > 0 ? took(now - task.startedAt) : ""
      row(`background:${task.id}`, task.needsPerson ? "!" : "●", task.needsPerson ? "warn" : task.awaited ? "accent" : "good", oneLine(task.label), () => this.openBackground(task), {
        // Turns while the agent waits for it: one it left running, such as a dev server, only is there.
        spins: task.awaited && !task.needsPerson,
        detail: task.command === task.label ? "" : oneLine(task.command),
        end: task.needsPerson ? "needs you" : task.awaited ? `awaited ${spent}`.trim() : spent,
        other: task.command !== "" ? { word: "copy", run: () => this.app.copyText(task.command, "Copied the command.") } : null,
      })
    }
    if (tasks.length > most) {
      this.more(row, "background", tasks.length - most)
    }
  }

  private sideRows(
    heading: (label: string, end?: string, tone?: Tone) => void,
    row: (id: string, mark: string, tone: Tone, label: string, run: (() => void) | null, more?: Partial<AsideRow>) => void,
    now: number,
  ): void {
    if (this.app.parent() !== "") {
      return
    }
    heading("Side chats")
    const chats = this.sideChats()
    const most = this.opened.has("sides") ? chats.length : FEW
    for (const chat of chats.slice(0, most)) {
      const attention = chat.attention()
      const works = attention === "working" || attention === "waiting"
      const asks = attention === "approval" || attention === "input"
      row(`side:${chat.id}`, works ? "○" : asks ? "!" : attention === "done" ? "●" : "", asks ? "warn" : attention === "done" ? "good" : "accent", chat.title, () => this.app.openThread(chat.id), {
        spins: works,
        end: ago(chat.activity(), now),
        other: { word: "delete", run: () => this.deleteSideChat(chat) },
      })
    }
    if (chats.length > most) {
      this.more(row, "sides", chats.length - most)
    }
    row("side+", "+", "accent", "New side chat", () => this.app.sideChat())
  }

  private terminalRows(
    heading: (label: string, end?: string, tone?: Tone) => void,
    row: (id: string, mark: string, tone: Tone, label: string, run: (() => void) | null, more?: Partial<AsideRow>) => void,
  ): void {
    heading("Terminals")
    for (const terminal of this.ownTerminals()) {
      row(`terminal:${terminal.id}`, terminal.ended ? "×" : terminal.busy ? "●" : "›", terminal.busy ? "good" : "dim", terminal.label, () => this.app.openTerminal(terminal.id), {
        end: terminal.ended ? "ended" : "",
        other: { word: "close", run: () => this.app.closeTerminal(terminal.id) },
      })
    }
    row("terminal+", "+", "accent", "New terminal", () => this.app.newTerminal(), { end: this.ownTerminals().length === 0 ? "ctrl+t" : "" })
    for (const script of this.scripts()) {
      row(`script:${script.name}`, "▸", "accent", script.name, () => this.app.runScript(script.command), { detail: oneLine(script.command) })
    }
  }

  private deleteSideChat(chat: ThreadRow): void {
    const choice = (label: string, run: () => void): Choice => ({ label, detail: "", end: "", current: false, run })
    this.app.openPicker(`Delete "${oneLine(chat.title)}" for good?`, "Search", () => [
      choice("Keep it", () => {}),
      choice("Delete it and what was said in it", () => {
        const session = this.app.session
        if (session !== null) {
          this.app.report(session.command("thread.delete", chat.id))
        }
      }),
    ])
  }

  // Agents

  private openAgent(agent: Agent): void {
    if (agent.threadId !== "") {
      this.app.openThread(agent.threadId)
    } else if (!this.app.reveal(agent.id)) {
      this.app.say("Its provider keeps this agent's work to itself.")
    }
  }

  /** Goes to where the work was started. */
  private openBackground(task: Background): void {
    if (task.url !== "") {
      this.openLink(task.url)
    } else if (task.itemId !== "") {
      this.app.revealItem(task.itemId)
    } else if (task.threadId !== this.app.thread?.id) {
      this.app.openThread(task.threadId)
    } else {
      this.app.say(this.app.thread?.hasMore ? "It started further up. Scroll there to load it." : "The thread has no row for it.")
    }
  }

  private stopAgent(agent: Agent): void {
    const session = this.app.session
    const thread = this.app.thread
    if (session === null || thread === null) {
      return
    }
    const ask = agent.runId === "" ? Promise.resolve(null) : session.command("subagent.stop", thread.id, { runId: agent.runId, subagentId: agent.id })
    this.app.report(
      agent.own && agent.threadId !== ""
        ? // Its own thread can go on when the parent has lost track of it.
          ask.catch(() => null).then(() => session.command("thread.stop", agent.threadId))
        : ask,
    )
    this.app.say(`Stopping ${oneLine(agent.title)}.`)
  }

  // The folder

  private copyFolder(): void {
    this.app.copyText(this.app.folder(), "Copied the folder's path.")
  }

  /** Whether the server's folders are this machine's own. */
  private here(): boolean {
    const server = this.app.session?.server
    return server !== undefined && server.ssh === "" && isLoopback(server.base) && existsSync(this.app.folder())
  }

  private editors(): string[] {
    const own = this.app.session?.editors ?? []
    return this.here() && own.length > 0 ? own : remoteEditors().map((editor) => editor.id)
  }

  /** The editor chosen last, or the first one there is. */
  editor(): string {
    const all = this.editors()
    const chosen = this.app.config.editor
    return all.includes(chosen) ? chosen : (all[0] ?? "vscode")
  }

  /** How this machine reaches the server over SSH, or null when nobody has said. */
  private route(): Route | null {
    const session = this.app.session
    const server = session?.server
    if (!session || !server) {
      return null
    }
    const said = server.route !== "" ? server.route : server.ssh
    if (said !== "") {
      return routeOf(said)
    }
    const offered = session.routes[0]
    if (offered && offered.host !== "") {
      return offered
    }
    const host = /^https?:\/\/(\[[^\]]+\]|[^/:]+)/.exec(server.base)?.[1] ?? ""
    return host === "" || isLoopback(server.base) ? null : { host, user: "" }
  }

  openEditor(id = this.editor()): void {
    const session = this.app.session
    const folder = this.app.folder()
    if (session === null || folder === "") {
      this.app.say("Choose a project first.")
      return
    }
    const name = editorName(id)
    if (this.here() && session.editors.includes(id)) {
      this.app.report(session.call("shell.openInEditor", { cwd: folder, editor: id, position: {} }).then(() => this.app.say(`Opening ${baseName(folder)} in ${name}.`)))
      return
    }
    const route = this.route()
    if (route === null) {
      this.askRoute(() => this.openEditor(id))
      return
    }
    const url = remoteUrl(id, route, folder)
    this.launch(url, `Opening ${baseName(folder)} in ${name}, over SSH to ${route.host}.`, `Copied a link that opens this folder in ${name}. Open it on your own computer.`)
  }

  private launch(url: string, opening: string, copied: string): void {
    this.app.open(url).then(
      (opened) => {
        if (opened) {
          this.app.say(opening)
        } else {
          this.app.copyText(url, copied)
        }
      },
      () => this.app.copyText(url, copied),
    )
  }

  private askRoute(then: () => void): void {
    this.app.openPicker("SSH host of this server", "you@server", () => [], (target) => {
      const server = this.app.session?.server
      if (!validTarget(target)) {
        this.app.say(`"${target}" is not an SSH host.`, true)
      } else if (server) {
        server.route = target
        saveConfig(this.app.config)
        then()
      }
    })
  }

  /** Opens what a link in a thread or a terminal leads to: a page, or a file of the project. */
  visit(link: string): void {
    const page = /^https?:\/\/(\[[^\]]+\]|[^/:?#]+)(?::(\d+))?/i.exec(link)
    if (page) {
      const secure = /^https/i.test(link)
      if (isLoopback(link) && !secure) {
        // The server's machine means itself by that, and not this one.
        this.openServer({ port: Number(page[2] ?? 80), url: link })
      } else {
        this.openLink(link)
      }
      return
    }
    const file = fileOf(link)
    if (file === null) {
      this.app.copyText(link, "Copied the link.")
      return
    }
    const folder = this.app.folder()
    const absolute = /^(?:[/\\~]|[A-Za-z]:[\\/])/.test(file.path)
    this.openFile(absolute || folder === "" ? file.path : `${folder.replace(/[/\\]$/, "")}/${file.path.replace(/^\.\//, "")}`, file.line, file.column)
  }

  private openFile(path: string, line: number, column: number): void {
    const session = this.app.session
    if (session === null) {
      return
    }
    const id = this.editor()
    const name = editorName(id)
    if (this.here() && session.editors.includes(id)) {
      this.app.report(session.call("shell.openInEditor", { cwd: path, editor: id, position: { line, column } }).then(() => this.app.say(`Opening ${baseName(path)} in ${name}.`)))
      return
    }
    if (isJetBrains(id) || path.startsWith("~")) {
      this.app.copyText(path, "Copied the file's path.")
      return
    }
    const route = this.route()
    if (route === null) {
      this.askRoute(() => this.openFile(path, line, column))
      return
    }
    this.launch(remoteUrl(id, route, path, `:${line}:${column}`), `Opening ${baseName(path)} in ${name}, over SSH to ${route.host}.`, `Copied a link that opens this file in ${name}. Open it on your own computer.`)
  }

  pickEditor(): void {
    const found = new Set(remoteEditors().filter((editor) => editor.found).map((editor) => editor.id))
    this.app.openPicker("Open in", "Search editors", () => {
      const out: Choice[] = this.editors().map((id) => ({
        label: editorName(id),
        detail: this.here() ? "" : isJetBrains(id) ? "with JetBrains Toolbox" : found.size > 0 && !found.has(id) ? "not found on this computer" : "",
        end: "",
        current: id === this.editor(),
        run: () => {
          this.app.config.editor = id
          saveConfig(this.app.config)
          this.openEditor(id)
        },
      }))
      const plain = (label: string, detail: string, run: () => void): Choice => ({ label, detail, end: "", current: false, stays: true, run })
      if (!this.here()) {
        const route = this.route()
        out.push(plain("Change the SSH host…", route === null ? "" : `${route.user === "" ? "" : `${route.user}@`}${route.host}`, () => this.askRoute(() => this.openEditor())))
      }
      out.push(plain("Copy the folder's path", this.app.folder(), () => this.copyFolder()))
      return out
    })
  }

  openLink(url: string): void {
    if (/^https?:\/\//.test(url)) {
      this.launch(url, "Opening it in your browser.", "Copied the link. Open it on your own computer.")
    }
  }

  private openServer(server: { port: number; url: string }): void {
    const session = this.app.session
    if (session === null) {
      return
    }
    const path = /^https?:\/\/[^/]+(\/.*)?$/.exec(server.url)?.[1] ?? "/"
    if (session.server.ssh === "") {
      const host = isLoopback(session.server.base) ? "localhost" : (/^https?:\/\/(\[[^\]]+\]|[^/:]+)/.exec(session.server.base)?.[1] ?? "localhost")
      this.openLink(`http://${host}:${server.port}${path}`)
      return
    }
    // Only the server's own machine hears that port, so it comes through SSH as the server does.
    const known = this.tunnels.get(server.port)
    if (known) {
      known.then(
        (open) => {
          if (open.alive()) {
            this.openLink(`${open.base}${path}`)
          } else {
            // Its ssh ended, as it does when the computer sleeps.
            this.tunnels.delete(server.port)
            this.openServer(server)
          }
        },
        () => {},
      )
      return
    }
    this.app.say(`Reaching port ${server.port} through SSH.`)
    const tunnel = openTunnel(session.server.ssh, `http://127.0.0.1:${server.port}`)
    this.tunnels.set(server.port, tunnel)
    tunnel.then(
      (open) => this.openLink(`${open.base}${path}`),
      (error: unknown) => {
        this.tunnels.delete(server.port)
        this.app.say(messageOf(error), true)
      },
    )
  }

  private pickAutomation(task: unknown): void {
    const session = this.app.session
    const id = str(task, "id")
    const on = bool(task, "enabled")
    if (session === null) {
      return
    }
    const choice = (label: string, run: () => void): Choice => ({ label, detail: "", end: "", current: false, run })
    this.app.openPicker(clean(str(task, "title")), "Search", () => [
      choice("Run now", () => this.app.report(session.call("scheduledTasks.runNow", { id }))),
      choice(on ? "Pause" : "Resume", () => this.app.report(session.call("scheduledTasks.setEnabled", { id, enabled: !on }))),
    ])
  }

  // Git

  /** Where a Git action goes: what was on screen when it was picked, whatever is there when it runs. */
  private place(): GitPlace {
    return { folder: this.folder, branch: this.git?.branch ?? "", isDefault: this.git?.isDefault === true, threadId: this.app.thread?.id ?? "", projectId: this.app.projectId() }
  }

  /** What can be done with the branch now, the likeliest first. */
  gitActions(): { label: string; run: () => void }[] {
    const git = this.git
    const out: { label: string; run: () => void }[] = []
    if (git === null || !git.repository || this.doing() !== "") {
      return out
    }
    const place = this.place()
    const open = this.branchRequest !== null && (this.branchRequest.state === "open" || this.branchRequest.state === "draft")
    const add = (label: string, run: () => void) => out.push({ label, run })
    if (git.behind > 0 && !git.changed && git.ahead === 0) {
      add(`Pull ${plural(git.behind, "commit")}`, () => this.pull(place))
    }
    if (git.changed) {
      add("Commit…", () => this.askMessage("commit", place))
      if (git.hasRemote && git.branch !== "" && git.behind === 0) {
        add("Commit and push…", () => this.askMessage("commit_push", place))
        if (!open) {
          add("Commit, push and open a pull request…", () => this.askMessage("commit_push_pr", place))
        }
      }
    }
    if (git.hasRemote && git.branch !== "" && git.behind === 0) {
      if (git.ahead > 0) {
        add(`Push ${plural(git.ahead, "commit")}`, () => this.runGit("push", place))
      }
      if (!open && !git.isDefault && git.aheadOfDefault > 0) {
        add("Open a pull request", () => this.runGit("create_pr", place))
      }
    }
    if (git.behind > 0 && (git.changed || git.ahead > 0)) {
      add(`Pull ${plural(git.behind, "commit")}`, () => this.pull(place))
    }
    return out
  }

  pickGit(): void {
    const actions = this.gitActions()
    if (this.git !== null && !this.git.repository) {
      this.app.say("This folder is not a Git repository.")
      return
    }
    this.app.openPicker("Git", "Search", () => [
      ...actions.map((action) => ({ label: action.label, detail: "", end: "", current: false, run: action.run })),
      { label: "Uncommitted changes", detail: "", end: "", current: false, run: () => this.app.showDiff("files") },
      { label: "Switch branch…", detail: this.branch(), end: "", current: false, run: () => this.pickBranch() },
    ])
  }

  private askMessage(action: string, place: GitPlace): void {
    const title = action === "commit" ? "Commit" : action === "commit_push" ? "Commit and push" : "Commit, push and open a pull request"
    this.app.openPicker(`${title} · ${place.branch}`, "Type a message, or press enter", () => {
      const message = (this.app.picker?.query ?? "").trim()
      const make = (branch: boolean): Choice => ({
        label: `${message === "" ? "Write the message for me" : `${title} with this message`}${branch ? ", on a new branch" : ""}`,
        detail: "",
        end: "",
        current: false,
        stays: true,
        run: () => this.runGit(action, place, message, branch),
      })
      // A pull request needs a branch of its own.
      return !place.isDefault ? [make(false)] : action === "commit_push_pr" ? [make(true)] : [make(false), make(true)]
    })
  }

  /** Says how an action went, and where, once something else is on screen. */
  private done(place: GitPlace, text: string, bad = false): void {
    this.actions.delete(place.folder)
    this.app.say(place.folder === this.folder ? text : `${baseName(place.folder)}: ${text}`, bad)
  }

  private runGit(action: string, place: GitPlace, message = "", newBranch = false): void {
    const session = this.app.session
    if (session === null || this.actions.has(place.folder)) {
      return
    }
    let failed = ""
    let hook = ""
    let result: unknown = null
    this.actions.set(place.folder, action.startsWith("commit") ? "Committing" : action === "push" ? "Pushing" : "Opening a pull request")
    const payload: Obj = {
      actionId: randomUUID(),
      cwd: place.folder,
      action,
      ...(message === "" ? {} : { commitMessage: message }),
      ...(newBranch ? { featureBranch: true } : {}),
      // The server refuses when an agent has switched the branch since.
      ...(place.branch === "" ? {} : { expectedBranch: place.branch }),
      ...(place.threadId === "" ? {} : { threadId: place.threadId }),
      projectId: place.projectId,
    }
    session
      .run("git.runStackedAction", payload, (item) => {
        const kind = str(item, "kind")
        const label = oneLine(str(item, "label")).replace(/(\.\.\.|…)$/, "")
        if (kind === "phase_started" && label !== "") {
          this.actions.set(place.folder, label)
        } else if (kind === "hook_output" && str(item, "text").trim() !== "") {
          hook = str(item, "text").trim()
        } else if (kind === "hook_finished" && num(item, "exitCode") === 0) {
          hook = ""
        } else if (kind === "action_failed") {
          failed = str(item, "message")
        } else if (kind === "action_finished") {
          result = get(item, "result")
        }
      })
      .then(
        () => {
          if (failed !== "") {
            this.done(place, oneLine(failed), true)
            return
          }
          const toast = get(result, "toast")
          const said = [str(toast, "title"), str(toast, "description")].filter((part) => part !== "").join(" · ")
          this.done(place, said === "" ? "Done." : said)
        },
        (error: unknown) => this.done(place, gitProblem(error, hook), true),
      )
  }

  private pull(place: GitPlace): void {
    const session = this.app.session
    if (session === null || this.actions.has(place.folder)) {
      return
    }
    this.actions.set(place.folder, "Pulling")
    session.call("vcs.pull", { cwd: place.folder }).then(
      (found) => this.done(place, str(found, "status") === "pulled" ? `Pulled ${str(found, "refName")}.` : "Nothing new to pull."),
      (error: unknown) => this.done(place, gitProblem(error, ""), true),
    )
  }

  pickBranch(): void {
    const session = this.app.session
    const cwd = this.folder
    if (session === null || cwd === "") {
      return
    }
    if (this.app.thread?.activeRun()) {
      this.app.say("The agent is working in this folder. Stop it before you switch branches.")
      return
    }
    const threadId = this.app.thread?.id ?? ""
    let refs: unknown[] = []
    const move = (tag: string, name: string) => {
      this.app.report(
        session.call(tag, { cwd, refName: name, ...(tag === "vcs.createRef" ? { switchRef: true } : {}) }).then(async () => {
          if (threadId !== "") {
            await session.command("thread.metadata.update", threadId, { branch: name })
          }
          this.app.say(`On ${name}.`)
        }),
      )
    }
    this.app.openPicker("Switch branch", "Search, or name a new branch", () => {
      const out: Choice[] = refs.map((ref) => {
        const name = str(ref, "name")
        const elsewhere = str(ref, "worktreePath")
        return {
          label: name,
          detail: bool(ref, "isDefault") ? "default" : "",
          end: elsewhere !== "" && !bool(ref, "current") ? "in another worktree" : "",
          current: bool(ref, "current"),
          run: () => {
            if (!bool(ref, "current")) {
              move("vcs.switchRef", name)
            }
          },
        }
      })
      const typed = (this.app.picker?.query ?? "").trim().replace(/\s+/g, "-")
      if (typed !== "" && !refs.some((ref) => str(ref, "name") === typed)) {
        out.push({ label: `Create ${typed}`, detail: `from ${this.branch()}`, end: "", current: false, stays: true, run: () => move("vcs.createRef", typed) })
      }
      return out
    })
    session.call("vcs.listRefs", { cwd, limit: 200, refKind: "local" }).then(
      (found) => {
        refs = list(found, "refs")
        this.app.redraw()
      },
      (error: unknown) => this.app.say(messageOf(error), true),
    )
  }
}

