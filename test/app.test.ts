import assert from "node:assert/strict"
import { mkdtempSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { test } from "node:test"
import { list, str } from "../src/json.ts"
import { at, item, snapshot, start, threadRow, tick } from "./demo.ts"

process.env.T3TUI_HOME = mkdtempSync(join(tmpdir(), "t3tui-app-"))

const talk = () => [
  item("user_message", { text: "Use PORT", createdBy: "user", inputIntent: "turn_start" }),
  item("reasoning", { text: "Look first.", streaming: false }),
  item("command_execution", { input: "npm test", output: "ok 12\nok 13", exitCode: 1 }),
  item("file_change", { fileName: "/home/dev/shop/src/a.ts", additions: 2, deletions: 1, oldStr: "a", newStr: "b\nc" }),
  item("assistant_message", { text: "It reads **PORT** now.", streaming: false }),
]

test("opens the newest thread and shows its timeline", () => {
  const t = start(110, 32, { threads: [threadRow("old", "Old one"), threadRow("new", "New one", { latestUserMessageAt: at(3) })] })
  assert.equal(t.app.thread?.id, "new")
  t.stream(snapshot("new", talk()))
  const text = t.text()
  assert.match(text, /┃ Use PORT/)
  assert.match(text, /× \$ npm test {2}exit 1/)
  assert.match(text, /✓ Edit src\/a\.ts {2}\+2 -1/)
  assert.match(text, /It reads PORT now\./)
  assert.match(text, /Claude Opus 5\.6 · High · Full access/)
  assert.ok(text.indexOf("New one") < text.indexOf("Old one"))
})

test("fits 80 by 24 and smaller, down to a sliver", () => {
  for (const [columns, rows] of [[80, 24], [50, 12], [30, 8], [12, 4], [3, 2], [200, 60]] as const) {
    const t = start(columns, rows)
    t.stream(snapshot("t1", talk()))
    for (const key of ["ctrl+k", "escape", "f1", "escape", "ctrl+b", "ctrl+b", "ctrl+g", "escape", "ctrl+n"]) {
      t.screen.press(key)
    }
    assert.equal(t.screen.screen().length, rows)
  }
})

test("the empty snapshot that only refreshes repository names keeps the threads", () => {
  const t = start()
  t.session.shell.apply({ kind: "snapshot", snapshot: { projects: [], threads: [] }, resolvedRepositoryIdentityRoots: [] })
  assert.equal(t.session.shell.threads.size, 1)
})

test("applies streamed text, and asks again when a piece is missing", () => {
  const t = start()
  const message = item("assistant_message", { text: "Hel", streaming: true, status: "running" })
  t.stream(snapshot("t1", [message]))
  const delta = { kind: "text-delta", target: "message", id: "m", mirrorItemId: message["id"], offset: 3, chunk: "lo", done: false }
  assert.equal(t.stream(delta), true)
  assert.match(t.text(), /Hello/)
  assert.equal(t.stream({ ...delta, offset: 9 }), false)
  assert.equal(t.stream({ ...delta, mirrorItemId: "other" }), false)
})

test("puts events in order, and hides queued and rolled back rows", () => {
  const t = start()
  const [first, second, third] = [item("assistant_message", { text: "one" }), item("assistant_message", { text: "two" }), item("assistant_message", { text: "three" })]
  t.stream(snapshot("t1", [first]))
  t.event("turn-item.updated", third)
  t.event("turn-item.updated", second)
  const text = t.text()
  assert.ok(text.indexOf("one") < text.indexOf("two") && text.indexOf("two") < text.indexOf("three"))
  t.event("run.updated", { id: "r2", status: "rolled_back" })
  t.event("turn-item.updated", { ...second, runId: "r2" })
  assert.doesNotMatch(t.text(), /two/)
})

test("an item from a newer server still shows, and odd values do no harm", () => {
  const t = start()
  t.stream(snapshot("t1", [item("hologram", { title: "Projected a cat" }), item("todo_list", { steps: "no" }), item("dynamic_tool", { toolName: null, input: [1], output: { a: 1 } })]))
  assert.match(t.text(), /Projected a cat/)
  t.screen.press("ctrl+o")
  assert.match(t.text(), /Projected a cat/)
})

test("text from the agent cannot send escapes to the terminal", () => {
  const t = start()
  t.stream(snapshot("t1", [item("assistant_message", { text: "a\x1b]52;c;ZXZpbA==\x07b" }), item("command_execution", { input: "x", output: "\x1b[2Jgone" })]))
  t.screen.press("ctrl+o")
  assert.match(t.text(), /ab/)
  assert.match(t.text(), /│ gone/)
  assert.ok(!t.text().includes("\x1b"))
})

test("sends, and gives the message back when the server refuses it", async () => {
  const t = start()
  t.stream(snapshot("t1", talk()))
  t.screen.type("hello there")
  t.screen.press("enter")
  assert.equal(t.app.text(), "")
  assert.match(t.text(), /Sending {2}hello there/)
  await tick()
  const sent = t.session.sent("message.dispatch")[0]
  assert.equal(sent?.["text"], "hello there")
  assert.deepEqual(sent?.["dispatchMode"], { type: "start_immediately" })
  t.session.refuse = "No."
  t.screen.type("again")
  t.screen.press("enter")
  await tick()
  t.screen.settle()
  assert.equal(t.app.text(), "again")
  assert.match(t.text(), /No\./)
})

test("offline, the message stays in the composer", () => {
  const t = start()
  t.stream(snapshot("t1", talk()))
  t.session.phase = "offline"
  t.screen.type("hello")
  t.screen.press("enter")
  assert.equal(t.app.text(), "hello")
  assert.match(t.text(), /Not connected/)
})

const running = { runs: [{ id: "r1", status: "running", startedAt: at(1) }] }

test("steers with enter, queues with tab, and stops with two escapes", async () => {
  const t = start()
  t.stream(snapshot("t1", talk(), running))
  assert.match(t.text(), /Working 1m/)
  t.screen.type("steer")
  t.screen.press("enter")
  t.screen.type("later")
  t.screen.press("tab")
  await tick()
  assert.deepEqual(t.session.sent("message.dispatch").map((sent) => [sent["text"], str(sent["dispatchMode"], "type")]), [
    ["steer", "start_immediately"],
    ["later", "queue_after_active"],
  ])
  t.event("message.updated", { id: "m2", role: "user", text: "later" })
  t.event("run.created", { id: "r2", status: "queued", ordinal: 2, userMessageId: "m2" })
  assert.match(t.text(), /Queued {2}later/)
  t.screen.press("escape")
  assert.equal(t.session.sent("run.interrupt").length, 0)
  assert.match(t.text(), /esc again/)
  t.screen.press("escape")
  assert.deepEqual(t.session.sent("run.interrupt").map((sent) => [sent["runId"], sent["holdQueue"]]), [["r1", true]])
})

const approval = () => {
  const request = item("approval_request", {
    requestId: "q1",
    requestKind: "command",
    prompt: "rm -rf build",
    status: "running",
    options: [
      { decision: "accept", label: "Allow once" },
      { decision: "decline", label: "Decline" },
    ],
  })
  return snapshot("t1", [...talk(), request], { ...running, runtimeRequests: [{ id: "q1", status: "pending", kind: "command" }] })
}

test("keys typed as an approval appears do not answer it", async () => {
  const t = start()
  t.stream(snapshot("t1", talk(), running))
  t.screen.type("ab")
  t.stream(approval())
  t.screen.type("1")
  t.screen.press("enter")
  assert.equal(t.session.sent("runtime-request.respond").length, 0)
  assert.equal(t.app.text(), "ab1")
  assert.match(t.text(), /Run this command\?/)
  assert.match(t.text(), /rm -rf build/)
  await tick(800)
  t.screen.press("2")
  assert.deepEqual(t.session.sent("runtime-request.respond").map((sent) => [sent["requestId"], sent["decision"]]), [["q1", "decline"]])
  // It answers once, and the composer comes back with what was typed.
  t.screen.press("1")
  assert.equal(t.session.sent("runtime-request.respond").length, 1)
  t.event("runtime-request.updated", { id: "q1", status: "resolved", decision: "decline" })
  assert.match(t.text(), /× Declined rm -rf build/)
  assert.match(t.text(), /› ab1/)
})

test("a long command to approve is shown whole", () => {
  const t = start(80, 40)
  const lines = Array.from({ length: 18 }, (_, index) => `step ${index}`).join("\n")
  const request = item("approval_request", { requestId: "q1", requestKind: "command", prompt: lines })
  t.stream(snapshot("t1", [request], { runtimeRequests: [{ id: "q1", status: "pending" }] }))
  assert.match(t.text(), /step 0/)
  assert.match(t.text(), /step 17/)
})

test("answers questions: one choice, several, and typed", async () => {
  const t = start()
  const questions = [
    { id: "a", header: "Color", question: "Which?", options: [{ label: "Red", description: "Warm" }, { label: "Blue", description: "Cool", value: "blue" }] },
    { id: "b", header: "Sizes", question: "Which ones?", multiSelect: true, options: [{ label: "S", description: "S" }, { label: "M", description: "M" }] },
    { id: "c", header: "Name", question: "What name?", options: [] },
  ]
  const request = item("user_input_request", { requestId: "q2", questions })
  t.stream(snapshot("t1", [request], { ...running, runtimeRequests: [{ id: "q2", status: "pending", kind: "user_input" }] }))
  assert.match(t.text(), /Color \(1 of 3\)/)
  await tick(550)
  t.screen.press("2")
  assert.match(t.text(), /Sizes \(2 of 3\)/)
  t.screen.press("space")
  t.screen.press("down")
  t.screen.press("space")
  assert.match(t.text(), /\[x\] S/)
  t.screen.press("enter")
  t.screen.type("2 names")
  t.screen.press("enter")
  assert.deepEqual(t.session.sent("runtime-request.respond").map((sent) => sent["answers"]), [{ a: "blue", b: ["S", "M"], c: "2 names" }])
})

test("starts a thread in the project, with what was chosen", async () => {
  const t = start()
  t.screen.press("ctrl+n")
  assert.match(t.text(), /Project {4}shop/)
  t.screen.press("alt+w")
  t.screen.press("shift+tab")
  t.screen.press("alt+e")
  t.screen.type("low")
  t.screen.press("enter")
  assert.match(t.text(), /Low · Full access · Plan mode/)
  assert.match(t.text(), /New worktree/)
  t.screen.type("Build it")
  t.screen.press("shift+enter")
  t.screen.type("now")
  t.screen.press("enter")
  await tick()
  const launch = t.session.calls.find((call) => call.tag === "orchestration.launchThread")?.payload
  assert.equal(launch?.["projectId"], "p1")
  assert.equal(launch?.["title"], "Build it")
  assert.equal(launch?.["interactionMode"], "plan")
  assert.deepEqual(launch?.["workspaceStrategy"], { type: "worktree" })
  assert.deepEqual(launch?.["modelSelection"], { instanceId: "claude", model: "opus", options: [{ id: "effort", value: "low" }] })
  assert.equal(str(launch?.["initialMessage"], "text"), "Build it\nnow")
  assert.equal(t.app.thread?.id, launch?.["threadId"])
})

test("completes commands, skills and files", async () => {
  const t = start()
  t.stream(snapshot("t1", talk()))
  t.screen.type("/re")
  assert.match(t.text(), /\/review +Review the changes/)
  t.screen.press("escape")
  t.screen.press("ctrl+c")
  t.screen.type("/revi")
  t.screen.press("enter")
  assert.equal(t.app.text(), "/review ")
  t.screen.press("ctrl+c")
  t.screen.type("use $ti")
  t.screen.press("tab")
  assert.equal(t.app.text(), "use $tidy ")
  t.session.answers.set("projects.searchEntries", { entries: [{ path: "src/a.ts", kind: "file" }] })
  t.screen.type("on @a")
  await tick(150)
  t.screen.settle()
  t.screen.press("enter")
  assert.equal(t.app.text(), "use $tidy on [a.ts](src/a.ts) ")
  assert.deepEqual(t.session.calls.find((call) => call.tag === "projects.searchEntries")?.payload, { cwd: "/home/dev/shop", query: "a", limit: 30 })
})

test("each thread keeps its own draft", () => {
  const t = start(110, 32, { threads: [threadRow("a", "First"), threadRow("b", "Second")] })
  t.screen.type("for one")
  const one = t.app.thread?.id
  t.screen.press("alt+down")
  assert.notEqual(t.app.thread?.id, one)
  assert.equal(t.app.text(), "")
  t.screen.type("for two")
  t.screen.press("alt+up")
  assert.equal(t.app.text(), "for one")
})

test("recalls earlier prompts from an empty composer, and returns to it", () => {
  const t = start()
  t.stream(snapshot("t1", talk()))
  t.screen.press("up")
  assert.equal(t.app.text(), "Use PORT")
  t.screen.press("down")
  assert.equal(t.app.text(), "")
})

test("the palette finds threads and runs commands", () => {
  const t = start(110, 32, { threads: [threadRow("a", "Fix the login"), threadRow("b", "Add dark mode")] })
  t.screen.press("ctrl+k")
  t.screen.type("login")
  t.screen.press("enter")
  assert.equal(t.app.thread?.id, "a")
  t.screen.press("ctrl+k")
  t.screen.type("rename")
  t.screen.press("enter")
  t.screen.type("Log in")
  t.screen.press("enter")
  assert.deepEqual(t.session.sent("thread.metadata.update").map((sent) => [sent["threadId"], sent["title"]]), [["a", "Log in"]])
})

test("the sidebar takes the keys on tab and gives them back", () => {
  const t = start(110, 32, { threads: [threadRow("a", "First"), threadRow("b", "Second")] })
  t.screen.press("tab")
  t.screen.press("j")
  t.screen.press("p")
  assert.deepEqual(t.session.sent("thread.pin").map((sent) => sent["threadId"]), ["b"])
  t.screen.press("enter")
  assert.equal(t.app.thread?.id, "b")
  t.screen.type("typed")
  assert.equal(t.app.text(), "typed")
})

test("clicks open threads, unfold work, and pick what the status line shows", () => {
  const t = start(110, 32, { threads: [threadRow("a", "First"), threadRow("b", "Second")] })
  const other = t.screen.find("Second")
  t.screen.click(other?.x ?? 0, other?.y ?? 0)
  assert.equal(t.app.thread?.id, "b")
  t.stream(snapshot("b", talk()))
  const command = t.screen.find("npm test")
  t.screen.click(command?.x ?? 0, command?.y ?? 0)
  assert.match(t.text(), /│ ok 12/)
  const model = t.screen.find("Claude Opus")
  t.screen.click(model?.x ?? 0, model?.y ?? 0)
  assert.match(t.text(), /Haiku/)
  const haiku = t.screen.find("Claude Haiku")
  t.screen.click(haiku?.x ?? 0, haiku?.y ?? 0)
  assert.deepEqual(t.session.sent("thread.model-selection.set").map((sent) => str(sent["modelSelection"], "model")), ["haiku"])
})

test("scrolling holds its place while more arrives, and earlier history loads above it", () => {
  const t = start(100, 24)
  const many = Array.from({ length: 40 }, (_, index) => item("assistant_message", { text: `line ${index}` }))
  t.stream(snapshot("t1", many))
  assert.match(t.text(), /line 39/)
  t.screen.press("pageup")
  t.screen.press("pageup")
  // The rows of the timeline, without the scroll bar, which does change.
  const seen = () => t.text().match(/line \d+/g)
  const before = seen()
  t.event("turn-item.updated", item("assistant_message", { text: "newest" }))
  assert.deepEqual(seen(), before)
  t.app.thread?.prepend([{ visibility: "local", item: { ...item("assistant_message", { text: "earlier" }), ordinal: 0 } }])
  t.app.setFocused(true)
  t.screen.press("shift+down")
  t.screen.press("shift+up")
  assert.deepEqual(seen(), before)
  t.screen.press("ctrl+end")
  assert.match(t.text(), /newest/)
})

test("shows a diff and moves between its files", async () => {
  const t = start()
  t.stream(snapshot("t1", talk(), { checkpoints: [{ appRunOrdinal: 1 }] }))
  const lines = Array.from({ length: 60 }, (_, index) => `+row ${index}`).join("\n")
  t.session.answers.set("orchestration.getFullThreadDiff", {
    diff: `diff --git a/one.ts b/one.ts\n--- /dev/null\n+++ b/one.ts\n@@ -0,0 +1,60 @@\n${lines}\ndiff --git a/two.ts b/two.ts\n--- a/two.ts\n+++ b/two.ts\n@@ -1 +1 @@\n-x\n+y\n`,
  })
  t.screen.press("ctrl+g")
  await tick()
  t.screen.settle()
  assert.match(t.text(), /2 files {2}\+61 -1/)
  assert.match(t.text(), /1 \+ row 0/)
  t.screen.press("n")
  assert.match(t.text(), /two\.ts/)
  t.screen.press("q")
  assert.match(t.text(), /› Reply/)
})

test("builds a plan when it is ready and nothing is written", async () => {
  const t = start()
  const plan = snapshot("t1", [item("user_message", { text: "Plan", createdBy: "user" }), item("proposed_plan", { markdown: "# Steps\n\n1. Do it" })])
  const thread = threadRow("t1", "Plan", { interactionMode: "plan" })
  t.stream({ ...plan, projection: { ...(plan["projection"] as object), thread } })
  assert.match(t.text(), /enter builds this plan/)
  t.screen.press("enter")
  await tick()
  assert.equal(t.session.sent("thread.interaction-mode.set")[0]?.["interactionMode"], "default")
  assert.equal(t.session.sent("message.dispatch")[0]?.["text"], "PLEASE IMPLEMENT THIS PLAN:\n# Steps\n\n1. Do it")
})

test("rings for a thread that finishes out of sight, and not for one on screen", () => {
  const t = start(110, 32, { threads: [threadRow("a", "First", { status: "running" }), threadRow("b", "Second", { status: "running" })] })
  const finish = (id: string) => {
    const row = t.session.shell.threads.get(id)
    const before = row?.attention() ?? ""
    t.session.shell.apply({ kind: "thread.patched", threadId: id, patch: { status: "completed", latestRunCompletedAt: at(-1) } })
    const now = t.session.shell.threads.get(id)
    if (now) {
      t.session["events"].row(before, now)
    }
  }
  const on = t.app.thread?.id ?? ""
  finish(on)
  assert.ok(!t.log.terminal.includes("\x07"))
  finish(on === "a" ? "b" : "a")
  assert.ok(t.log.terminal.includes("\x07"))
})

test("ctrl+c clears, then warns, then quits", () => {
  const t = start()
  t.screen.type("text")
  t.screen.press("ctrl+c")
  assert.equal(t.app.text(), "")
  t.screen.press("ctrl+c")
  assert.equal(t.log.quit, 0)
  t.screen.press("ctrl+c")
  assert.equal(t.log.quit, 1)
})

test("settling moves to the next thread, and settled ones fold away", async () => {
  const t = start(110, 32, { threads: [threadRow("a", "First"), threadRow("b", "Second"), threadRow("c", "Third", { settledOverride: "settled" })] })
  const on = t.app.thread?.id
  assert.match(t.text(), /▸ Settled 1/)
  assert.doesNotMatch(t.text(), /Third/)
  t.screen.press("ctrl+s")
  await tick()
  assert.equal(t.session.sent("thread.settle")[0]?.["threadId"], on)
  assert.notEqual(t.app.thread?.id, on)
})

test("without a server it asks for one, and explains a link with no code", async () => {
  const t = start(90, 24, { config: { servers: [] } })
  assert.match(t.text(), /Connect to a T3 Code server/)
  t.screen.type("http://box:3773")
  t.screen.press("enter")
  await tick()
  t.screen.settle()
  assert.match(t.text(), /has no pairing code/)
  assert.equal(list(t.app.config, "servers").length, 0)
})
