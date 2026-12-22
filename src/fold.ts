import { get, bool, list, num, str } from "./json.ts"
import type { Item } from "./store.ts"

/** What is said, asked or reported, and so stands between two batches of work. */
const APART = new Set([
  "user_message",
  "assistant_message",
  "sent_message",
  "proposed_plan",
  "todo_list",
  "user_input_request",
  "checkpoint",
  "compaction",
  "error",
  "system_notice",
  "notification",
  "run_interrupt_request",
  "run_interrupt_result",
  "handoff",
  "fork",
  "thread_created",
  "secret_request",
  "link_request",
  "feedback_request",
  "handoff_request",
])

/** The row that stands for a batch has the id of its first step after this. */
export const FOLD = "fold:"

export function isWork(item: Item): boolean {
  return !APART.has(item.type)
}

export function goesOn(item: Item): boolean {
  return item.status === "running" || item.status === "pending"
}

/** Whether a step went wrong, also where its command ran and said so. */
export function wentWrong(item: Item): boolean {
  const exit = get(item.raw, "exitCode")
  return item.status === "failed" || (item.type === "command_execution" && ((typeof exit === "number" && exit !== 0) || bool(item.raw, "outputIndicatesFailure")))
}

type Kind = "command" | "edit" | "agent" | "read" | "code" | "web" | "tool"

/** What a step did, sorted as T3 Code does it. */
function kindOf(item: Item): Kind {
  if (item.type === "command_execution") {
    return "command"
  }
  if (item.type === "file_change") {
    return "edit"
  }
  if (item.type === "subagent") {
    return "agent"
  }
  if (item.type === "file_search") {
    return "code"
  }
  if (item.type === "web_search") {
    return "web"
  }
  const name = str(item.raw, "toolName").trim()
  // The tools of a server the agent is connected to can be called the same as its own.
  const token = /__|[./]/.test(name) ? "" : name.replace(/[_\s-]/g, "").toLowerCase()
  if (token === "read" || token === "readfile") {
    return "read"
  }
  if (["find", "grep", "glob", "rg", "ls"].includes(token)) {
    return "code"
  }
  if (["terminal", "bash", "shell"].includes(token)) {
    return "command"
  }
  if (["edit", "multiedit", "write", "writefile"].includes(token)) {
    return "edit"
  }
  return "tool"
}

function filesOf(item: Item): string[] {
  const changes = list(item.raw, "changes").map((change) => str(change, "path"))
  const input = get(item.raw, "input")
  const own = str(item.raw, "fileName") || str(input, "file_path") || str(input, "filePath") || str(input, "path")
  const files = changes.length > 0 ? changes : [own]
  // One that does not say which file it was still counts.
  return files.map((file) => (file === "" ? item.id : file))
}

const some = (count: number, one: string) => `${count} ${one}${count === 1 ? "" : "s"}`

function said(kind: Kind, items: Item[]): string {
  if (kind === "edit" || kind === "read") {
    const files = new Set<string>()
    for (const item of items) {
      for (const file of filesOf(item)) {
        files.add(file)
      }
    }
    return `${kind === "edit" ? "changed" : "read"} ${some(files.size, "file")}`
  }
  const count = items.length
  if (kind === "command") {
    return `ran ${some(count, "command")}`
  }
  if (kind === "agent") {
    return `started ${some(count, "agent")}`
  }
  if (kind === "code") {
    return `searched code ${some(count, "time")}`
  }
  return kind === "web" ? `searched the web ${some(count, "time")}` : `used ${some(count, "tool")}`
}

export interface Tally {
  /** What was done, and in how many steps, the most telling first. */
  parts: { text: string; steps: number }[]
  added: number
  removed: number
  failed: number
}

// What changes something comes before what only looks.
const FIRST: Kind[] = ["command", "edit", "agent", "read", "code", "web", "tool"]

/** A batch of steps in one line. */
export function tally(items: Item[]): Tally {
  // Thoughts and answered approvals are about the steps, and are not steps.
  const steps = items.filter((item) => item.type !== "reasoning" && item.type !== "approval_request")
  const out: Tally = { parts: [], added: 0, removed: 0, failed: 0 }
  if (steps.length === 0) {
    const thoughts = items.filter((item) => item.type === "reasoning").length
    out.parts.push({ text: thoughts === 0 ? some(items.length, "approval") : thoughts === 1 ? "thought" : `thought ${thoughts} times`, steps: items.length })
    return out
  }
  const kinds = new Map<Kind, Item[]>()
  for (const item of steps) {
    const kind = kindOf(item)
    const known = kinds.get(kind)
    if (known) {
      known.push(item)
    } else {
      kinds.set(kind, [item])
    }
    if (wentWrong(item)) {
      out.failed++
    }
    if (item.type === "file_change") {
      out.added += num(item.raw, "additions")
      out.removed += num(item.raw, "deletions")
    }
  }
  for (const kind of FIRST) {
    const own = kinds.get(kind)
    if (own) {
      out.parts.push({ text: said(kind, own), steps: own.length })
    }
  }
  return out
}

/** A tally in one sentence of at most `room` characters, where that is enough for its first part. */
export function sentence(parts: Tally["parts"], room: number): string {
  let out = ""
  for (let count = parts.length; count > 0; count--) {
    const said = parts.slice(0, count).map((part) => part.text)
    const left = parts.slice(count).reduce((total, part) => total + part.steps, 0)
    if (left > 0) {
      said.push(`${some(left, "more step")}`)
    }
    const last = said.length > 1 ? ` and ${said.pop() ?? ""}` : ""
    const text = said.join(", ") + last
    out = text.charAt(0).toUpperCase() + text.slice(1)
    if (out.length <= room) {
      break
    }
  }
  return out
}
