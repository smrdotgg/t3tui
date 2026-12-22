import { list, num, type Obj, str } from "./json.ts"

/** A time to put a thread off to. */
export interface Snooze {
  label: string
  /** When that is, or "" when the label says so. */
  detail: string
  until: number
}

/** T3 Code's own, for a server that says nothing of them. */
const USUAL: Obj[] = [
  { kind: "after", minutes: 60 },
  { kind: "after", minutes: 180 },
  { kind: "at", day: "today", time: "18:00" },
  { kind: "at", day: "tomorrow", time: "09:00" },
  { kind: "at", day: "monday", time: "09:00" },
]
const DAYS = ["sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday"]
/** T3 Code's time for a thread that stays put off until a person takes it back. */
const NEVER = Date.UTC(9999, 11, 31, 23, 59, 59)

const two = (value: number) => String(value).padStart(2, "0")
const named = (day: string) => day.charAt(0).toUpperCase() + day.slice(1)

function length(minutes: number): string {
  const some = (count: number, one: string) => `${count} ${one}${count === 1 ? "" : "s"}`
  return minutes % 1440 === 0 ? some(minutes / 1440, "day") : minutes % 60 === 0 ? some(minutes / 60, "hour") : some(minutes, "minute")
}

/** The times a person can pick from, which T3 Code's settings can change, the soonest first. */
export function snoozes(settings: unknown, now: Date): Snooze[] {
  const own = list(settings, "snoozePresets")
  const out: Snooze[] = []
  for (const preset of own.length > 0 ? own : USUAL) {
    const minutes = num(preset, "minutes")
    let label = ""
    let wake = new Date(now.getTime() + minutes * 60_000)
    if (str(preset, "kind") === "after" && minutes > 0) {
      label = `In ${length(minutes)}`
    } else {
      const day = str(preset, "day")
      const [hour = 0, minute = 0] = str(preset, "time").split(":").map(Number)
      const ahead = day === "today" ? 0 : day === "tomorrow" ? 1 : (DAYS.indexOf(day) - now.getDay() + 6) % 7 + 1
      if (str(preset, "kind") !== "at" || (ahead > 1 && !DAYS.includes(day)) || Number.isNaN(hour + minute)) {
        continue
      }
      wake = new Date(now.getFullYear(), now.getMonth(), now.getDate() + ahead, hour, minute)
      label = day === "today" ? "Today" : ahead === 1 ? "Tomorrow" : named(day)
    }
    const until = wake.getTime()
    if (until <= now.getTime() || out.some((other) => Math.floor(other.until / 60_000) === Math.floor(until / 60_000))) {
      continue
    }
    const clock = `${two(wake.getHours())}:${two(wake.getMinutes())}`
    const elsewhere = label.startsWith("In ") && wake.getDate() !== now.getDate() ? `${named(DAYS[wake.getDay()] ?? "").slice(0, 3)} ` : ""
    out.push({ label, detail: `${elsewhere}${clock}`, until })
  }
  out.sort((one, other) => one.until - other.until)
  out.push({ label: "Until I wake it", detail: "", until: NEVER })
  return out
}

/** How long until a thread is back, as short as its age. */
export function wakesIn(until: number, now: number): string {
  const minutes = Math.max(1, Math.ceil((until - now) / 60_000))
  return until >= NEVER ? "∞" : minutes < 60 ? `${minutes}m` : minutes < 1440 ? `${Math.ceil(minutes / 60)}h` : `${Math.ceil(minutes / 1440)}d`
}
