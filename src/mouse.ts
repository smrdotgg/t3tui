import { spawnSync } from "node:child_process"
import { own } from "./console.ts"

/** Why the mouse does not reach t3tui: the terminal keeps it, or tmux does. */
export type NoMouse = "" | "terminal" | "tmux"

/** Pixels, and more than the largest cell: a move this long is one the terminal reports. */
const FAR = 60
/** How many of those say enough. */
const MOVES = 5

/** Counts the moves of the mouse over the window that the terminal said nothing of. */
export class Unheard {
  private last = 0
  private moves = 0

  /** Takes where the mouse is, 0 for elsewhere, and returns whether it has moved enough to be sure. */
  at(place: number): boolean {
    if (place !== 0 && this.last !== 0) {
      const across = Math.abs((place % 65536) - (this.last % 65536))
      const down = Math.abs(Math.floor(place / 65536) - Math.floor(this.last / 65536))
      if (across < FAR && down < FAR) {
        return false
      }
      this.moves++
    }
    this.last = place
    return this.moves >= MOVES
  }
}

/** Whether tmux keeps the mouse, as it does until it is told not to. */
function tmuxKeeps(): boolean {
  return (process.env.TMUX ?? "") !== "" && (spawnSync("tmux", ["show-options", "-Av", "mouse"], { encoding: "utf8", timeout: 2_000 }).stdout ?? "").trim() === "off"
}

/** Whether this terminal passes on what it is asked for sure, or shares its window with what is not t3tui. */
export function trusted(): boolean {
  const set = (name: string) => (process.env[name] ?? "") !== ""
  return set("WT_SESSION") || set("T3TUI_WINDOW") || set("TERMINAL_EMULATOR") || ["vscode", "WezTerm", "Tabby", "Hyper", "zed"].includes(process.env.TERM_PROGRAM ?? "")
}

/** Calls `found` once it is sure that the mouse does not get here. `heard` says that it did. */
export function watchMouse(heard: () => boolean, found: (why: NoMouse) => void): void {
  if (tmuxKeeps()) {
    found("tmux")
    return
  }
  const pointer = own.pointer
  if (pointer === null || trusted()) {
    return
  }
  const unheard = new Unheard()
  const timer = setInterval(() => {
    if (heard()) {
      clearInterval(timer)
    } else if (unheard.at(pointer())) {
      clearInterval(timer)
      found("terminal")
    }
  }, 100)
}
