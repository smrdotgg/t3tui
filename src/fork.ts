import { list, str } from "./json.ts"
import type { Item, ThreadModel } from "./store.ts"

/** Where the server forks a thread: at the end of a turn, in the thread that turn belongs to. */
export interface ForkPoint {
  threadId: string
  runId: string
}

/** The turns that are over. The server forks from no other. */
const OVER = ["completed", "waiting", "failed", "interrupted", "cancelled"]
const REPLIES = ["assistant_message", "sent_message", "proposed_plan"]

/** Whether a person wrote it, and not another thread or T3 Code itself. */
function byPerson(item: Item): boolean {
  const from = str(item.raw, "createdBy")
  return item.type === "user_message" && (from === "user" || from === "")
}

function pointOf(model: ThreadModel, item: Item): ForkPoint {
  // What a fork shows of the thread it came from is still that thread's.
  return { threadId: str(item.raw, "threadId") || model.id, runId: item.runId }
}

/**
 * How a thread can be forked from a message: "after" the turn of a reply, or "before" what a person
 * wrote, which is then written again. "" when it cannot.
 */
export function forks(model: ThreadModel, item: Item): "" | "after" | "before" {
  if (byPerson(item)) {
    return "before"
  }
  if (!REPLIES.includes(item.type) || item.runId === "") {
    return ""
  }
  const status = str(model.runs.get(item.runId), "status")
  // Turns of the thread that this one was forked from are over, and may not be listed here.
  return OVER.includes(status) || (status === "" && !item.local) ? "after" : ""
}

export function forkAfter(model: ThreadModel, item: Item): ForkPoint {
  return pointOf(model, item)
}

/** Whether nothing is said after a reply in its turn, so that a fork ends with it. */
export function endsTurn(model: ThreadModel, item: Item): boolean {
  return model.items.findLast((other) => other.runId === item.runId && REPLIES.includes(other.type)) === item
}

/**
 * The end of the turn before a message, or null when no turn is loaded before it. `messages` are what
 * the person wrote in the message's own turn up to it: a turn is forked whole or not at all, so what
 * was sent while the agent worked takes along what the turn began with.
 */
export function forkBefore(model: ThreadModel, item: Item): { point: ForkPoint | null; messages: Item[]; first: boolean } {
  const at = model.items.indexOf(item)
  const before = model.items.slice(0, at)
  const last = before.findLast((other) => other.runId !== "" && other.runId !== item.runId)
  return {
    point: last ? pointOf(model, last) : null,
    messages: [...before.filter((other) => item.runId !== "" && other.runId === item.runId && byPerson(other)), item],
    first: !last && !before.some((other) => other.runId === "" && (REPLIES.includes(other.type) || other.type === "user_message")),
  }
}

/** The messages to choose from, the latest first. Of what the agent said in a turn, only the end is a place of its own. */
export function forkPlaces(model: ThreadModel): Item[] {
  const out: Item[] = []
  const seen = new Set<string>()
  for (let index = model.items.length - 1; index >= 0; index--) {
    const item = model.items[index]
    const how = item ? forks(model, item) : ""
    if (!item || how === "" || (how === "after" && seen.has(item.runId))) {
      continue
    }
    if (how === "after") {
      seen.add(item.runId)
    }
    out.push(item)
  }
  return out
}

/** What a message says in one line, or what it brings when it says nothing. */
export function gist(item: Item): string {
  const text = str(item.raw, item.type === "proposed_plan" ? "markdown" : "text")
  // Without the marks of a heading, a list or a quote, and those of bold and code.
  const line = text.split("\n").map((part) => part.replace(/^\s*(?:#+|[-*>]|\d+\.)\s+/, "").replace(/\*\*|`/g, "").trim()).find((part) => /[^\s-]/.test(part))
  return line || list(item.raw, "attachments").map((file) => str(file, "name")).join(", ")
}
