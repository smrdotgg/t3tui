import assert from "node:assert/strict"
import { mkdtempSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { test } from "node:test"
import type { Obj } from "../src/json.ts"
import { mouse, project, providers, start, threadRow, tick } from "./demo.ts"

process.env.T3TUI_HOME = mkdtempSync(join(tmpdir(), "t3tui-move-"))

const SCRATCH = "/home/dev/.t3/scratch"
const none = { projectId: "p0", worktreePath: `${SCRATCH}/loose-idea` }

function open(more: Obj = {}, moves = true) {
  const t = start(120, 32, { threads: [threadRow("a", "Loose idea", more), threadRow("b", "Another")] })
  t.session["config"]({ type: "snapshot", config: { providers, scratchWorkspaceRoot: SCRATCH, environment: { capabilities: { threadWorkspaceMoves: moves } } } })
  const projects = [project, { id: "p2", title: "blog", workspaceRoot: "/home/dev/blog", archivedAt: null }, { id: "p0", title: "No project", workspaceRoot: SCRATCH, archivedAt: null }]
  for (const each of projects) {
    t.shell({ kind: "project.updated", project: each })
  }
  return t
}
const labels = (t: ReturnType<typeof open>) => t.app.picked().map((choice) => choice.label)
const asked = (t: ReturnType<typeof open>) => t.session.calls.filter((call) => call.tag === "threads.moveWorkspace").map((call) => call.payload)

test("a thread without a project moves to one, from the menu of the sidebar", async () => {
  const t = open(none)
  assert.deepEqual([...t.session.shell.projects.keys()].sort(), ["p0", "p1", "p2"])
  t.session.answers.set("threads.moveWorkspace", { projectId: "p1", cwd: "/home/dev/shop" })
  const press = (value: string, button: number) => {
    const lines = t.screen.screen()
    // Not the header, which has the title of the thread on screen.
    const y = lines.findIndex((line, row) => row > 1 && line.includes(value))
    assert.ok(y >= 0, `no ${value} in\n${lines.join("\n")}`)
    const x = (lines[y] ?? "").indexOf(value)
    mouse(t, button, x + 1, y)
    mouse(t, button, x + 1, y, true)
    t.screen.settle()
  }
  press("Loose idea", 2)
  press("Move to project…", 0)
  assert.match(t.text(), /its files stay where they are/)
  assert.deepEqual(labels(t), ["blog", "shop"])
  t.screen.type("sho")
  t.screen.press("enter")
  await tick()
  assert.deepEqual(asked(t), [{ threadId: "a", target: { type: "project", projectId: "p1" } }])
  assert.match(t.app.toast?.text ?? "", /^Moved to shop\. Its files are still in .*\/scratch\/loose-idea\.$/)
})

test("a thread leaves its project for none", async () => {
  const t = open()
  t.session.answers.set("threads.moveWorkspace", { projectId: "p0", cwd: `${SCRATCH}/loose-idea` })
  t.app.pickMove("a")
  assert.deepEqual(labels(t), ["blog", "No project"])
  t.app.choose(1)
  await tick()
  assert.deepEqual(asked(t), [{ threadId: "a", target: { type: "scratch" } }])
  assert.match(t.app.toast?.text ?? "", /The agent works in .*loose-idea from now on/)
})

test("what the server refuses is said, and what cannot move is not offered", async () => {
  const t = open(none)
  t.session.refuse = "Finish or stop the thread's current work before moving it."
  t.app.pickMove("a")
  t.app.choose(0)
  await tick()
  assert.equal(t.app.toast?.text, t.session.refuse)
  const side = open({ lineage: { sideChat: true } })
  side.app.pickMove("a")
  assert.equal(side.app.picker, null)
  const old = open(none, false)
  old.app.pickMove("a")
  assert.match(old.app.toast?.text ?? "", /^Update T3 Code/)
})
