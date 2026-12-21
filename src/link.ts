/** Where a server is and the one-time code that pairs with it. */
export interface Pairing {
  base: string
  code: string
}

function param(source: string, name: string): string {
  for (const part of source.replace(/^[?#]/, "").split("&")) {
    const at = part.indexOf("=")
    if (at > 0 && part.slice(0, at) === name) {
      try {
        return decodeURIComponent(part.slice(at + 1).replaceAll("+", " "))
      } catch {
        return ""
      }
    }
  }
  return ""
}

/** The origin of an address, adding `http://` to a bare `host:port`. Empty when it isn't one. */
export function originOf(input: string): string {
  const value = input.trim()
  const full = /^[a-z][a-z0-9+.-]*:\/\//i.test(value) ? value : `http://${value}`
  const match = /^(https?):\/\/([^/?#\s]+)/i.exec(full)
  if (match === null) {
    return ""
  }
  const host = match[2] ?? ""
  // Credentials in an address would be saved with it.
  return host.includes("@") ? "" : `${(match[1] ?? "http").toLowerCase()}://${host.toLowerCase()}`
}

/**
 * Reads what T3 Code hands out for pairing: a `/pair#token=` link, a `t3code://pair` app link, a
 * hosted link that names its server in `host`, or an address and a code with a space between.
 */
export function parsePairing(input: string): Pairing | null {
  const value = input.trim()
  if (value === "") {
    return null
  }
  if (value.toLowerCase().startsWith("t3code://")) {
    const inner = param(value.slice(value.indexOf("?") + 1), "pairingUrl")
    return inner === "" || inner.toLowerCase().startsWith("t3code://") ? null : parsePairing(inner)
  }
  const words = value.split(/\s+/)
  if (words.length === 2) {
    const base = originOf(words[0] ?? "")
    return base === "" ? null : { base, code: words[1] ?? "" }
  }
  if (words.length > 2) {
    return null
  }
  const hashAt = value.indexOf("#")
  const hash = hashAt < 0 ? "" : value.slice(hashAt + 1)
  const beforeHash = hashAt < 0 ? value : value.slice(0, hashAt)
  const queryAt = beforeHash.indexOf("?")
  const query = queryAt < 0 ? "" : beforeHash.slice(queryAt + 1)
  const code = param(hash, "token") || param(query, "token")
  const base = originOf(param(query, "host") || value)
  return base === "" ? null : { base, code }
}
