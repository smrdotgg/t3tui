/** Reads server JSON without trusting its shape: a missing or odd field becomes an empty value. */
export type Obj = { [key: string]: unknown }

export function isObj(value: unknown): value is Obj {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}

export function get(value: unknown, key: string): unknown {
  return isObj(value) ? value[key] : undefined
}

export function obj(value: unknown, key: string): Obj {
  const found = get(value, key)
  return isObj(found) ? found : {}
}

export function str(value: unknown, key: string): string {
  const found = get(value, key)
  return typeof found === "string" ? found : ""
}

export function num(value: unknown, key: string, fallback = 0): number {
  const found = get(value, key)
  return typeof found === "number" ? found : fallback
}

export function bool(value: unknown, key: string): boolean {
  return get(value, key) === true
}

export function list(value: unknown, key: string): unknown[] {
  const found = get(value, key)
  return Array.isArray(found) ? (found as unknown[]) : []
}

/** Milliseconds for an ISO time, or 0. */
export function time(value: unknown, key: string): number {
  const found = str(value, key)
  if (found === "") {
    return 0
  }
  const at = Date.parse(found)
  return Number.isFinite(at) ? at : 0
}

export function parse(source: string): unknown {
  try {
    return JSON.parse(source)
  } catch {
    return null
  }
}
