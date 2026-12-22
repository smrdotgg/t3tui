import { bool, list, str, time } from "./json.ts"
import type { ThreadRow } from "./store.ts"

/** A run can end just before the next one starts, or before the work it left behind is listed. */
const SETTLE_MS = 1_000
/** A background task that ends wakes the agent, which often goes straight on. */
const WAKE_MS = 5_000

/** What a thread has to tell a person, as a key that is new each time, or "". */
function news(row: ThreadRow): string {
  const asked = row.asks()
  if (asked !== null) {
    return `${asked.kind}:${asked.key}`
  }
  const attention = row.attention()
  if (attention === "failed" || attention === "done") {
    return `${attention}:${str(row.raw, "latestRunCompletedAt")}`
  }
  return ""
}

function silent(row: ThreadRow): boolean {
  if (!row.listed || time(row.raw, "snoozedUntil") > Date.now()) {
    return true
  }
  const attention = row.attention()
  if (attention !== "done" && attention !== "failed") {
    return false
  }
  return bool(row.raw, "latestRunStopRequested") || bool(row.raw, "latestRunQuiet")
}

/** A monitor wakes the agent again and again: only its last word is worth a sound. */
function monitored(row: ThreadRow): boolean {
  return (
    row.attention() === "done" &&
    bool(row.raw, "latestRunBackgroundWake") &&
    list(row.raw, "pendingBackgroundTasks").some((task) => str(task, "kind") === "monitor" && !str(task, "taskId").startsWith("pull-request-watch:"))
  )
}

/** Says when a thread needs a person, once for each thing it has to say. */
export class Notices {
  private told = new Map<string, string>()
  private waiting = new Map<string, ReturnType<typeof setTimeout>>()
  private find: (id: string) => ThreadRow | null
  private ring: (row: ThreadRow) => void

  constructor(find: (id: string) => ThreadRow | null, ring: (row: ThreadRow) => void) {
    this.find = find
    this.ring = ring
  }

  /** A thread that is only now listed has nothing new to say, whatever its state. */
  first(row: ThreadRow): void {
    if (!this.told.has(row.id)) {
      this.told.set(row.id, news(row))
    }
  }

  changed(row: ThreadRow): void {
    const id = row.id
    const said = this.told.get(id)
    if (said === undefined) {
      this.first(row)
      return
    }
    const now = news(row)
    const pending = this.waiting.get(id)
    if (pending !== undefined) {
      clearTimeout(pending)
      this.waiting.delete(id)
    }
    if (now === "" || now === said || monitored(row)) {
      return
    }
    if (silent(row)) {
      this.told.set(id, now)
      return
    }
    const ends = now.startsWith("done") || now.startsWith("failed")
    if (!ends) {
      this.told.set(id, now)
      this.ring(row)
      return
    }
    const wait = bool(row.raw, "latestRunBackgroundWake") ? WAKE_MS : SETTLE_MS
    this.waiting.set(
      id,
      setTimeout(() => {
        this.waiting.delete(id)
        const latest = this.find(id)
        if (latest !== null && news(latest) === now && !silent(latest) && !monitored(latest)) {
          this.told.set(id, now)
          this.ring(latest)
        }
      }, wait),
    )
  }

  stop(): void {
    for (const timer of this.waiting.values()) {
      clearTimeout(timer)
    }
    this.waiting.clear()
  }
}
