import { readFileSync, readlinkSync } from "node:fs"
import { own } from "./console.ts"

const NAME = /^[A-Za-z][\w+-]*(?:\/[\w+-]+)*$/

/** The IANA name in the path of a zone file, or "". */
export function zoneOf(path: string): string {
  const at = path.lastIndexOf("zoneinfo/")
  const name = at < 0 ? path : path.slice(at + 9)
  return NAME.test(name) ? name : ""
}

/** A zone that is always as far from UTC as this machine is now. Its sign is the wrong way around. */
export function fixedZone(minutes: number): string {
  const hours = Math.round(minutes / 60)
  return hours === 0 ? "UTC" : `Etc/GMT${hours > 0 ? "+" : "-"}${Math.abs(hours)}`
}

function read(from: () => string): string {
  try {
    return zoneOf(from().trim())
  } catch {
    return ""
  }
}

/**
 * This machine's time zone. `Intl` would say, but the native builds have none, so there it is read
 * from where the system keeps it. `T3TUI_ZONE` goes before all of that.
 */
export function timeZone(): string {
  const told = process.env.T3TUI_ZONE ?? ""
  const set = (process.env.TZ ?? "").replace(/^:/, "")
  return (
    zoneOf(told) ||
    (set.includes("/") || set === "UTC" ? zoneOf(set) : "") ||
    (own.zone === null ? "" : zoneOf(own.zone())) ||
    read(() => readlinkSync("/etc/localtime")) ||
    read(() => readFileSync("/etc/timezone", "utf8")) ||
    fixedZone(new Date().getTimezoneOffset())
  )
}
