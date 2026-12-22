import assert from "node:assert/strict"
import { mkdtempSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { test } from "node:test"
import { gitProblem } from "../src/aside.ts"
import type { Obj } from "../src/json.ts"
import { remoteUrl, routeOf } from "../src/open.ts"
import { CallError } from "../src/rpc.ts"
import { loadConfig } from "../src/config.ts"
import { at, item, mouse, project, server, snapshot, start, threadRow, tick } from "./demo.ts"

process.env.T3TUI_HOME = mkdtempSync(join(tmpdir(), "t3tui-aside-"))

type Started = ReturnType<typeof start>
const calls = (t: Started, tag: string) => t.session.calls.filter((call) => call.tag === tag).map((call) => call.payload)

/** What the panel says, row by row. */
const panel = (t: Started) => t.app.aside.rows().filter((row) => row.kind !== "gap").map((row) => [row.label, row.detail, row.end].filter((part) => part !== "").join(" | "))

function press(t: Started, label: string, other = false): void {
  const row = t.app.aside.rows().find((entry) => entry.label.startsWith(label))
  assert.ok(row, `no row "${label}" in ${panel(t).join(", ")}`)
  const run = other ? row.other?.run : row.run
  assert.ok(run, `nothing happens on "${label}"`)
  run()
  t.screen.settle()
}

function wide(options: Parameters<typeof start>[2] = {}): Started {
  const t = start(160, 44, options)
  t.stream(snapshot("t1", [item("user_message", { text: "Go", createdBy: "user" })]))
  return t
}

const git = (local: Obj = {}, remote: Obj | null = {}) => ({
  _tag: "snapshot",
  local: { isRepo: true, refName: "port-env", hasPrimaryRemote: true, hasWorkingTreeChanges: false, workingTree: { files: [], insertions: 0, deletions: 0 }, ...local },
  remote: remote === null ? null : { hasUpstream: true, aheadCount: 0, behindCount: 0, aheadOfDefaultCount: 0, pr: null, ...remote },
})
const dirty = { hasWorkingTreeChanges: true, workingTree: { files: [{}, {}], insertions: 18, deletions: 4 } }

// The panel itself

test("the panel sits beside the thread where there is room, and over it where there is not", () => {
  const t = wide()
  assert.match(t.text(), /Side chats/)
  t.screen.press("ctrl+r")
  assert.equal(t.app.aside.focus, true)
  t.screen.press("ctrl+r")
  assert.doesNotMatch(t.text(), /Side chats/)
  assert.equal(t.app.config.aside, false)
  const small = start(80, 24)
  assert.doesNotMatch(small.text(), /Side chats/)
  small.screen.press("ctrl+r")
  assert.match(small.text(), /Side chats/)
  small.screen.press("escape")
  assert.doesNotMatch(small.text(), /Side chats/)
})

test("arrows move through the panel, enter opens a row, and x does its other thing", () => {
  const t = wide()
  t.watched("terminals", { type: "snapshot", terminals: [{ threadId: "t1", terminalId: "term-1", label: "term-1", status: "running", hasRunningSubprocess: false }] })
  t.screen.press("ctrl+r")
  for (let step = 0; step < 20 && t.app.aside.at !== "terminal:term-1"; step++) {
    t.screen.press("down")
  }
  assert.equal(t.app.aside.at, "terminal:term-1")
  assert.match(t.text(), /enter open {3}x close {3}esc back/)
  t.screen.press("x")
  assert.equal(calls(t, "terminal.close")[0]?.["terminalId"], "term-1")
  t.screen.press("enter")
  assert.equal(t.app.terminal?.id, "term-1")
  assert.equal(t.app.aside.focus, false)
})

test("a click on a row does what enter does", () => {
  const t = wide()
  t.watched("git", git(dirty))
  const place = t.screen.find("2 changed files")
  t.screen.click(place?.x ?? 0, place?.y ?? 0)
  assert.equal(t.app.viewer?.what, "files")
  assert.equal(calls(t, "review.getDiffPreview")[0]?.["cwd"], "/home/dev/shop")
})

test("the panel fits any window", () => {
  for (const [columns, rows] of [[80, 24], [50, 12], [30, 8], [12, 4], [3, 2], [240, 70]] as const) {
    const t = start(columns, rows)
    t.watched("git", git(dirty, { aheadCount: 2, behindCount: 1 }))
    for (const key of ["ctrl+r", "down", "down", "end", "up", "pagedown", "escape", "ctrl+r", "ctrl+r"]) {
      t.screen.press(key)
    }
    assert.equal(t.screen.screen().length, rows)
  }
})

// Agents, tasks, and side chats

test("lists the agents that run and those that ran, opens one, and stops one", async () => {
  const t = wide()
  const agent = (id: string, title: string, status: string, more: Obj = {}) => ({ id, title, status, threadId: "t1", runId: "r1", childThreadId: `c-${id}`, origin: "app_owned", startedAt: at(4), completedAt: status === "running" ? null : at(2), ...more })
  t.stream(snapshot("t1", [], { subagents: [agent("a", "Check the deploy", "running"), agent("b", "Find every use", "completed"), agent("c", "Run the tests", "failed")] }))
  const said = panel(t)
  assert.ok(said.includes("Agents | 1 running"), said.join("\n"))
  assert.ok(said.some((line) => /^Check the deploy \| 4m/.test(line)))
  assert.ok(said.includes("Find every use | 2m"))
  press(t, "Check the deploy", true)
  await tick()
  assert.deepEqual(t.session.sent("subagent.stop").map((sent) => [sent["runId"], sent["subagentId"]]), [["r1", "a"]])
  t.event("subagent.updated", agent("a", "Check the deploy", "completed", { completedAt: at(0) }))
  assert.ok(!panel(t).some((line) => line.includes("running")))
  press(t, "Find every use")
  assert.equal(t.app.thread?.id, "c-b")
  t.stream(snapshot("c-b", [item("assistant_message", { text: "Two places." })], { thread: threadRow("c-b", "Find every use", { lineage: { relationshipToParent: "subagent", parentThreadId: "t1" } }) }))
  assert.match(t.text(), /‹ Read the port.*Find every use/)
  t.screen.press("alt+u")
  assert.equal(t.app.thread?.id, "t1")
})

test("shows the agent's list of tasks", () => {
  const t = wide()
  const steps = ["one", "two", "three"].map((text, index) => ({ id: text, text, status: index === 0 ? "completed" : index === 1 ? "running" : "pending" }))
  t.stream(snapshot("t1", [], { plans: [{ id: "p", kind: "todo_list", status: "active", runId: "r1", steps }] }))
  assert.ok(panel(t).includes("Tasks | 1/3"))
  assert.match(t.text(), /✓ one/)
})

test("starts a side chat, shows it under its thread, and drops it when nothing was asked", async () => {
  const t = wide()
  press(t, "New side chat")
  await tick()
  t.screen.settle()
  const fork = t.session.sent("thread.fork")[0]
  assert.deepEqual([fork?.["sourceThreadId"], fork?.["sideChat"]], ["t1", true])
  const id = String(fork?.["targetThreadId"])
  assert.equal(t.app.thread?.id, id)
  const row = threadRow(id, "Side chat", { lineage: { relationshipToParent: "fork", parentThreadId: "t1", sideChat: true } })
  t.shell({ kind: "thread.updated", thread: row })
  t.stream(snapshot(id, [], { thread: row }))
  assert.match(t.text(), /‹ Read the port/)
  t.screen.press("alt+u")
  await tick()
  assert.equal(t.app.thread?.id, "t1")
  assert.deepEqual(t.session.sent("thread.delete").map((sent) => [sent["threadId"], sent["onlyIfUnused"]]), [[id, true]])
  // One in which something was asked stays, and is no thread of its own in the sidebar.
  t.shell({ kind: "thread.updated", thread: { ...row, title: "Is 3000 free?" } })
  assert.ok(panel(t).some((line) => line.startsWith("Is 3000 free?")))
  assert.equal(t.app.ordered().some((entry) => entry.id === id), false)
  press(t, "Is 3000 free?", true)
  t.screen.press("enter")
  assert.equal(t.session.sent("thread.delete").length, 1)
  press(t, "Is 3000 free?", true)
  t.screen.press("down")
  t.screen.press("enter")
  assert.deepEqual([t.session.sent("thread.delete")[1]?.["threadId"], t.session.sent("thread.delete")[1]?.["onlyIfUnused"]], [id, undefined])
})

// Git

test("says how the branch stands, and offers what can be done with it", () => {
  const t = wide()
  const actions = () => t.app.aside.gitActions().map((action) => action.label)
  t.watched("git", git({}, null))
  assert.deepEqual(actions(), [])
  t.watched("git", git(dirty, { aheadCount: 1, aheadOfDefaultCount: 1 }))
  assert.ok(panel(t).includes("port-env | ↑1"))
  assert.ok(panel(t).includes("2 changed files | +18 -4"))
  assert.deepEqual(actions(), ["Commit…", "Commit and push…", "Commit, push and open a pull request…", "Push 1 commit", "Open a pull request"])
  t.watched("git", git({}, { behindCount: 3 }))
  assert.deepEqual(actions(), ["Pull 3 commits"])
  t.watched("git", git({}, { aheadCount: 1, aheadOfDefaultCount: 1, pr: { number: 7, title: "Port", url: "https://github.com/x/y/pull/7", state: "open" } }))
  assert.deepEqual(actions(), ["Push 1 commit"])
  press(t, "#7 Port")
  t.watched("git", { _tag: "snapshot", local: { isRepo: false }, remote: null })
  assert.ok(panel(t).includes("shop | no repository"))
})

test("commits with a typed message, or one the server writes, and says how it went", async () => {
  const t = wide()
  t.watched("git", git(dirty))
  press(t, "Commit…")
  t.screen.type("Read the port")
  assert.match(t.text(), /Commit with this message/)
  t.screen.press("enter")
  assert.equal(t.session.runs.length, 1)
  const first = t.session.runs[0]
  assert.equal(first?.tag, "git.runStackedAction")
  assert.deepEqual([first?.payload["action"], first?.payload["commitMessage"], first?.payload["cwd"], first?.payload["featureBranch"]], ["commit", "Read the port", "/home/dev/shop", undefined])
  assert.equal(first?.payload["expectedBranch"], "port-env")
  first?.take({ kind: "phase_started", label: "Committing..." })
  t.screen.settle()
  assert.ok(panel(t).includes("Committing"))
  first?.take({ kind: "action_finished", result: { toast: { title: "Committed abc123", description: "Read the port" } } })
  first?.end()
  await tick()
  t.screen.settle()
  assert.match(t.text(), /Committed abc123 · Read the port/)
  press(t, "Commit…")
  t.screen.press("enter")
  assert.equal(t.session.runs[1]?.payload["commitMessage"], undefined)
  t.session.runs[1]?.take({ kind: "action_failed", message: "The hook said no." })
  t.session.runs[1]?.end()
  await tick()
  t.screen.settle()
  assert.match(t.text(), /The hook said no\./)
})

test("says why Git refused, as far as the server tells", () => {
  const refused = (sent: Obj) => new CallError("Git command failed.", sent)
  assert.match(gitProblem(refused({ reason: "push_rejected_non_fast_forward", detail: "x" }), ""), /Pull first/)
  assert.equal(gitProblem(refused({ detail: "Git command exited with a non-zero status." }), "lint: 2 errors"), "A hook refused: lint: 2 errors")
  assert.match(gitProblem(refused({ detail: "Git command exited with a non-zero status." }), ""), /Try it in a terminal/)
  assert.equal(gitProblem(refused({ detail: "Nothing to push." }), ""), "Nothing to push.")
  assert.equal(gitProblem(new Error("Not connected."), ""), "Not connected.")
})

test("a pull request from the main branch gets a branch of its own", () => {
  const t = wide()
  t.watched("git", git({ ...dirty, refName: "main", isDefaultRef: true }))
  press(t, "Commit…", true)
  t.screen.type("pull request")
  t.screen.press("enter")
  t.screen.type("Fix it")
  t.screen.press("enter")
  assert.deepEqual([t.session.runs[0]?.payload["action"], t.session.runs[0]?.payload["featureBranch"]], ["commit_push_pr", true])
})

test("switches the branch, or makes one, but not under a working agent", async () => {
  const t = wide()
  t.watched("git", git())
  t.session.answers.set("vcs.listRefs", { refs: [{ name: "port-env", current: true }, { name: "main", isDefault: true }] })
  press(t, "port-env")
  await tick()
  t.screen.settle()
  t.screen.type("main")
  t.screen.press("enter")
  await tick()
  assert.deepEqual(calls(t, "vcs.switchRef").map((call) => call["refName"]), ["main"])
  assert.equal(t.session.sent("thread.metadata.update")[0]?.["branch"], "main")
  press(t, "port-env")
  await tick()
  t.screen.type("try it")
  t.screen.press("enter")
  assert.deepEqual(calls(t, "vcs.createRef").map((call) => [call["refName"], call["switchRef"]]), [["try-it", true]])
  t.event("run.updated", { id: "r2", status: "running", ordinal: 2, startedAt: at(0) })
  t.app.picker = null
  press(t, "port-env")
  assert.equal(t.app.picker, null)
})

test("an action goes where it was picked, whatever is on screen when it runs", async () => {
  const other = threadRow("t2", "In a worktree", { worktreePath: "/home/dev/shop-2", branch: "two" })
  const t = wide({ threads: [threadRow("t1", "Read the port", { latestUserMessageAt: at(1) }), other] })
  t.watched("git", git(dirty))
  press(t, "Commit…")
  t.screen.type("One")
  t.app.openThread("t2")
  t.screen.settle()
  t.watched("git", git({ ...dirty, refName: "two" }))
  t.screen.press("enter")
  const sent = t.session.runs[0]
  assert.deepEqual([sent?.payload["cwd"], sent?.payload["expectedBranch"], sent?.payload["threadId"]], ["/home/dev/shop", "port-env", "t1"])
  // It holds up its own folder only.
  assert.ok(panel(t).includes("Commit… | x more"), panel(t).join())
  sent?.end()
  await tick()
  t.screen.settle()
  assert.match(t.text(), /shop: Done\./)
  t.app.openThread("t1")
  t.screen.settle()
  t.watched("git", git())
  t.session.answers.set("vcs.listRefs", { refs: [{ name: "main" }] })
  press(t, "port-env")
  await tick()
  t.screen.type("main")
  t.screen.press("enter")
  t.app.openThread("t2")
  await tick()
  assert.deepEqual(t.session.sent("thread.metadata.update").map((call) => [call["threadId"], call["branch"]]), [["t1", "main"]])
})

// Opening things on this computer

test("opens the folder in an editor here, over the SSH route the server is reached by", async () => {
  const over = { ...server, ssh: "dev@devbox" }
  const t = wide({ config: { servers: [over], editor: "cursor" } })
  t.screen.press("alt+o")
  await tick()
  assert.deepEqual(t.log.opened, ["cursor://vscode-remote/ssh-remote+dev%40devbox/home/dev/shop?windowId=_blank"])
  // With no screen of its own, as inside SSH, the link is for the person to open.
  t.log.opens = false
  t.screen.press("alt+o")
  await tick()
  t.screen.settle()
  assert.equal(t.log.copied.length, 1)
  assert.match(t.text(), /Copied a link that opens this folder in Cursor/)
})

test("asks once for the SSH host when nothing tells it", async () => {
  const t = wide({ config: { servers: [{ ...server }] } })
  t.screen.press("alt+o")
  assert.match(t.text(), /SSH host of this server/)
  t.screen.type("me@box")
  t.screen.press("enter")
  await tick()
  assert.match(t.log.opened[0] ?? "", /^vscode:\/\/vscode-remote\/ssh-remote\+me%40box\/home\/dev\/shop/)
  t.screen.press("alt+o")
  await tick()
  assert.equal(t.log.opened.length, 2)
})

test("makes the links T3 Code makes", () => {
  const route = { host: "box", user: "me" }
  assert.equal(remoteUrl("vscode", route, "/a b/c#d"), "vscode://vscode-remote/ssh-remote+me%40box/a%20b/c%23d?windowId=_blank")
  assert.equal(remoteUrl("vscodium", { host: "box", user: "" }, "C:\\code\\x"), "vscodium://vscode-remote/ssh-remote+box/C%3A/code/x?windowId=_blank")
  assert.equal(remoteUrl("zed", route, "/a/b"), "zed://ssh/me@box/a/b")
  assert.equal(remoteUrl("zed", route, "C:\\code"), "zed://ssh/me@box/code")
  const plus = remoteUrl("vscode", { host: "box", user: "me+x" }, "/a")
  assert.deepEqual(JSON.parse(Buffer.from(/remote\+([0-9a-f]+)\//.exec(plus)?.[1] ?? "", "hex").toString()), { hostName: "box", user: "me+x" })
  assert.equal(remoteUrl("idea", route, "/a/b"), "jetbrains://gateway/ssh/environment?h=box&launchIde=true&ideHint=IU&projectHint=%2Fa%2Fb&u=me")
  assert.deepEqual(routeOf("me@box"), { host: "box", user: "me" })
})

test("opens only web links", async () => {
  const t = wide()
  t.app.aside.openLink("file:///etc/passwd")
  t.app.aside.openLink("javascript:alert(1)")
  t.app.aside.openLink("https://github.com/x/y/pull/7")
  await tick()
  assert.deepEqual(t.log.opened, ["https://github.com/x/y/pull/7"])
})

// The rest

test("shows this thread's servers, automations, scripts and usage", async () => {
  const t = wide()
  t.shell({ kind: "project.updated", project: { ...project, scripts: [{ name: "Dev server", command: "npm run dev" }] } })
  t.watched("servers", { servers: [{ port: 3000, processName: "node", pid: 9, url: "http://localhost:3000", terminal: { threadId: "t1" } }, { port: 4000, processName: "other", pid: 8, url: "http://localhost:4000", terminal: { threadId: "t2" } }] })
  t.watched("automations", { tasks: [{ id: "x", threadId: "t1", title: "Check CI", enabled: true, nextRunAt: at(-30) }, { id: "y", threadId: "t2", title: "Not here", enabled: true }] })
  const said = panel(t)
  assert.ok(said.includes("Dev server | npm run dev"))
  assert.ok(said.includes(":3000 | node"))
  assert.ok(!said.join().includes("4000") && !said.join().includes("Not here"))
  assert.ok(said.some((line) => /^Check CI \| in (29|30)m$/.test(line)), said.join("\n"))
  press(t, ":3000")
  await tick()
  assert.deepEqual(t.log.opened, ["http://localhost:3000/"])
  press(t, ":3000", true)
  assert.deepEqual(calls(t, "preview.stopLocalServer")[0], { pid: 9, port: 3000 })
  press(t, "Check CI")
  t.screen.press("enter")
  assert.deepEqual(calls(t, "scheduledTasks.runNow"), [{ id: "x" }])
})

test("asks the server for less while the panel is hidden", () => {
  const t = start(80, 24)
  const asked = (name: string) => t.session["watches"].get(name)?.payload ?? null
  assert.equal(asked("servers"), null)
  assert.equal((asked("git") as Obj)["includeRemote"], false)
  t.screen.press("ctrl+r")
  assert.deepEqual(asked("servers"), {})
  assert.equal((asked("git") as Obj)["includeRemote"], true)
})

test("what a server names cannot send escapes to the terminal", () => {
  const t = wide()
  t.watched("git", git({ refName: "a\x1b]52;c;aGk=\x07b" }))
  t.watched("terminals", { type: "snapshot", terminals: [{ threadId: "t1", terminalId: "term-1", label: "x\x1b[2Jy", status: "running" }] })
  assert.ok(!t.app.aside.rows().some((row) => /[\x00-\x1f]/.test(row.label + row.detail + row.end)))
})

// Its width

const edge = (t: Started) => (t.screen.screen()[20] ?? "").lastIndexOf("│")
const drag = (t: Started, from: number, ...to: number[]) => {
  mouse(t, 0, from, 20)
  for (const x of to) {
    mouse(t, 32, x, 20)
  }
  t.screen.settle()
}
const drop = (t: Started, x: number) => {
  mouse(t, 0, x, 20, true)
  t.screen.settle()
}

test("the panel's divider moves with the mouse, and stays there the next time", () => {
  const t = wide({ config: { sidebarColumns: 30 } })
  assert.equal(edge(t), 122)
  mouse(t, 35, 122, 20)
  assert.ok(t.log.terminal.some((sent) => sent.includes("ew-resize")))
  drag(t, 122, 118, 110)
  assert.equal(edge(t), 110)
  drop(t, 110)
  assert.equal(loadConfig().asideColumns, 50)
  assert.equal(loadConfig().sidebarColumns, 30)
  // The thread keeps its room, and the rows of the panel theirs.
  drag(t, 110, 40)
  assert.equal(edge(t), 94)
  drag(t, 94, 142)
  assert.equal(edge(t), 134)
  assert.match(t.text(), /New side chat/)
  drop(t, 142)
  // In a smaller window it gives way.
  const small = start(136, 32, { config: { asideColumns: 60 } })
  small.stream(snapshot("t1", []))
  assert.equal(edge(small), 98)
})

test("dragged to the edge the panel hides, and comes back as wide as it was", () => {
  const t = wide({ config: { asideColumns: 44 } })
  assert.equal(edge(t), 116)
  drag(t, 116, 130, 155)
  assert.doesNotMatch(t.text(), /Side chats/)
  // Not yet let go, it can be drawn out again.
  mouse(t, 32, 120, 20)
  t.screen.settle()
  assert.equal(edge(t), 120)
  mouse(t, 32, 157, 20)
  drop(t, 157)
  assert.equal(loadConfig().aside, false)
  t.screen.press("ctrl+r")
  assert.equal(edge(t), 116)
})

test("two clicks on the panel's divider put it back, and one on each does not", () => {
  const t = wide({ config: { asideColumns: 50, sidebarColumns: 40 } })
  const click = (x: number) => {
    mouse(t, 0, x, 20)
    drop(t, x)
  }
  click(39)
  click(110)
  assert.equal(edge(t), 110)
  click(110)
  assert.equal(edge(t), 122)
  assert.equal(t.app.config.sidebarColumns, 40)
})

test("the panel over a thread can be dragged too", () => {
  const t = start(100, 32, { config: { sidebar: false } })
  t.stream(snapshot("t1", []))
  t.screen.press("ctrl+r")
  assert.equal(edge(t), 62)
  drag(t, 62, 50)
  assert.equal(edge(t), 50)
  drag(t, 50, 97)
  drop(t, 97)
  assert.equal(t.app.aside.focus, false)
  assert.doesNotMatch(t.text(), /Side chats/)
  // It was only over the thread, so where there is room it still shows beside one.
  assert.equal(t.app.config.aside, true)
})
