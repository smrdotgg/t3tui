import { bool, get, isObj, type Obj, parse, str } from "./json.ts"

// T3 Code's own tool, by the names agents call it: `mcp__t3-code__send_to_user`, `t3-code.send_to_user`, or bare.
const TOOL = /^(?:(?:mcp[-_]{1,2})?t3[-_ ]?code.*[-_.:/ ])?send_to_user$/i
// OpenCode reports the tools a script of its called as one, with the script's result.
const SCRIPT = "execute"

/** Finds what was shown in a tool's result, however an agent wraps it. Null is a call that failed. */
function shown(value: unknown, depth = 0): string | null {
  if (depth > 6) {
    return ""
  }
  if (typeof value === "string") {
    return /^\s*[{[]/.test(value) ? shown(parse(value), depth + 1) : ""
  }
  if (Array.isArray(value)) {
    let found = ""
    for (const part of value as unknown[]) {
      const text = shown(get(part, "text"), depth + 1)
      if (text === null) {
        return null
      }
      found ||= text
    }
    return found
  }
  if (!isObj(value)) {
    return ""
  }
  if (bool(value, "isError") || bool(value, "is_error") || str(value, "_tag") === "OrchestratorMcpFailure" || (value["error"] !== undefined && value["error"] !== null)) {
    return null
  }
  const own = str(value, "sentMessage")
  return own !== "" ? own : shown(value["structuredContent"] ?? value["content"], depth + 1)
}

/** The Markdown an agent showed a person with T3 Code's `send_to_user`, or "" for any other tool. */
export function sentMessage(raw: Obj): string {
  const name = str(raw, "toolName").trim()
  const own = TOOL.test(name)
  if (!own && name !== SCRIPT) {
    return ""
  }
  const text = shown(raw["output"])
  if (text === null) {
    return ""
  }
  // Its input has the same text, for a result that does not repeat it.
  const found = text !== "" || !own || str(raw, "status") !== "completed" ? text : str(raw["input"], "message")
  return found.trim() === "" ? "" : found
}
