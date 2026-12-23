import assert from "node:assert/strict"
import { mkdtempSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { test } from "node:test"
import type { Obj } from "../src/json.ts"
import { sentMessage } from "../src/sent.ts"
import { item, snapshot, start } from "./demo.ts"

process.env.T3TUI_HOME = mkdtempSync(join(tmpdir(), "t3tui-sent-"))

const TEXT = "**Yes**, that is a mistake:\n\n```ts\nconst port = 1\n```"
const call = (more: Obj = {}) => ({ toolName: "mcp__t3-code__send_to_user", input: { message: TEXT }, output: { sentMessage: TEXT }, status: "completed", ...more })

test("knows the message in every way an agent reports the tool", () => {
  const result = { sentMessage: TEXT, message: "Shown to the user." }
  for (const output of [result, JSON.stringify(result), [{ type: "text", text: JSON.stringify(result) }], { structuredContent: result }, { content: [{ type: "text", text: JSON.stringify(result) }] }, undefined]) {
    assert.equal(sentMessage(call({ output })), TEXT)
  }
  for (const toolName of ["send_to_user", "t3-code.send_to_user", "t3_code__send_to_user", "t3-code/send_to_user"]) {
    assert.equal(sentMessage(call({ toolName })), TEXT)
  }
  assert.equal(sentMessage(call({ toolName: "execute", input: { code: "…" } })), TEXT)
  assert.equal(sentMessage(call({ toolName: "execute", output: "done" })), "")
  // Another server's tool of the same name is not T3 Code speaking.
  assert.equal(sentMessage(call({ toolName: "mcp__other__send_to_user" })), "")
  assert.equal(sentMessage(call({ output: { isError: true, content: [] } })), "")
  assert.equal(sentMessage(call({ output: undefined, status: "running" })), "")
})

test("a message sent in the middle of the work stands on its own, whole, between the folded steps", () => {
  const t = start(110, 32)
  const step = () => item("command_execution", { input: "npm test", output: "ok", exitCode: 0 })
  t.stream(snapshot("t1", [item("user_message", { text: "Is that right?", createdBy: "user" }), step(), step(), item("dynamic_tool", call()), step()]))
  const text = t.text()
  assert.match(text, /Ran 2 commands[\s\S]*Yes, that is a mistake:[\s\S]*const port = 1[\s\S]*npm test/)
  assert.doesNotMatch(text, /send_to_user|\*\*Yes|used 1 tool/)
  const sent = t.app.thread?.items.find((entry) => entry.type === "sent_message")
  assert.ok(sent)
  assert.deepEqual(t.app.actions(sent).map((action) => action.label), ["Copy message", "Quote in your message", "Fork the thread from here"])
})
