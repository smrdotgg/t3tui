import { hostname } from "node:os"
import { get, num, parse, str } from "./json.ts"
import type { Server } from "./config.ts"

export const PROTOCOL = 2

/** A request the server answered with a failure. `auth` says the saved token no longer works. */
export class ApiError extends Error {
  auth: boolean
  /** The HTTP status, or 0 when there was no answer to take one from. */
  status: number
  constructor(message: string, auth: boolean, status = 0) {
    super(message)
    this.name = "ApiError"
    this.auth = auth
    this.status = status
  }
}

export function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

async function request(
  url: string,
  init: { method: string; headers: Record<string, string>; body?: string },
): Promise<unknown> {
  const abort = new AbortController()
  const timer = setTimeout(() => abort.abort(), 15_000)
  let status = 0
  let body = ""
  try {
    const response = await fetch(url, {
      method: init.method,
      headers: init.headers,
      signal: abort.signal,
      ...(init.body === undefined ? {} : { body: init.body }),
    })
    status = response.status
    body = await response.text()
  } catch (error) {
    if (abort.signal.aborted) {
      throw new ApiError("The server did not answer in time.", false)
    }
    throw new ApiError(`Could not reach the server: ${messageOf(error)}`, false)
  } finally {
    clearTimeout(timer)
  }
  const value = parse(body)
  if (status >= 200 && status < 300) {
    return value
  }
  const detail = str(value, "message") || str(value, "reason") || str(value, "code")
  const said = detail === "" ? `HTTP ${status}` : `${detail} (HTTP ${status})`
  throw new ApiError(said, status === 401 || status === 403, status)
}

/** The bytes at an address the server gave. */
export async function download(url: string): Promise<Buffer> {
  const abort = new AbortController()
  const timer = setTimeout(() => abort.abort(), 60_000)
  try {
    const response = await fetch(url, { signal: abort.signal })
    if (response.status !== 200) {
      throw new ApiError(`HTTP ${response.status}`, false, response.status)
    }
    return Buffer.from(await response.arrayBuffer())
  } finally {
    clearTimeout(timer)
  }
}

/** Sends a file's bytes to the address the server gave for them. */
export async function upload(url: string, mime: string, bytes: Buffer): Promise<void> {
  const abort = new AbortController()
  const timer = setTimeout(() => abort.abort(), 120_000)
  let status = 0
  let said = ""
  try {
    const response = await fetch(url, { method: "POST", headers: { "content-type": mime }, body: new Uint8Array(bytes), signal: abort.signal })
    status = response.status
    said = await response.text()
  } catch (error) {
    throw new ApiError(`The upload failed: ${abort.signal.aborted ? "it took too long." : messageOf(error)}`, false)
  } finally {
    clearTimeout(timer)
  }
  if (status < 200 || status >= 300) {
    throw new ApiError(`The upload failed: ${said.trim() || `HTTP ${status}`}`, false, status)
  }
}

/** What a server says about itself, before any sign-in. */
export interface Descriptor {
  id: string
  label: string
  version: string
  protocol: number
}

export async function describe(base: string): Promise<Descriptor> {
  let value: unknown = null
  try {
    value = await request(`${base}/.well-known/t3/environment`, { method: "GET", headers: {} })
  } catch (error) {
    if (!(error instanceof ApiError) || error.status !== 404) {
      throw error
    }
  }
  const id = str(value, "environmentId")
  if (id === "") {
    throw new ApiError("That address answered, but it is not a T3 Code server.", false)
  }
  return {
    id,
    label: str(value, "label") || base,
    version: str(value, "serverVersion"),
    protocol: num(value, "orchestrationProtocolVersion", 1),
  }
}

function osName(): string {
  if (process.platform === "darwin") {
    return "macOS"
  }
  return process.platform === "win32" ? "Windows" : "Linux"
}

/** Trades a one-time pairing code for an access token, and names the server it came from. */
export async function pair(base: string, code: string, ssh = ""): Promise<Server> {
  const about = await describe(base)
  if (about.protocol !== PROTOCOL) {
    throw new ApiError(protocolProblem(about), false)
  }
  const fields: [string, string][] = [
    ["grant_type", "urn:ietf:params:oauth:grant-type:token-exchange"],
    ["subject_token", code],
    ["subject_token_type", "urn:t3:params:oauth:token-type:environment-bootstrap"],
    ["requested_token_type", "urn:ietf:params:oauth:token-type:access_token"],
    ["client_label", `t3tui on ${hostname()}`],
    ["client_device_type", "desktop"],
    ["client_os", osName()],
  ]
  let value: unknown
  try {
    value = await request(`${base}/oauth/token`, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: fields.map(([key, item]) => `${key}=${encodeURIComponent(item)}`).join("&"),
    })
  } catch (error) {
    if (error instanceof ApiError && error.auth) {
      throw new ApiError("That pairing code was not accepted. Codes work once and expire.", true)
    }
    throw error
  }
  const token = str(value, "access_token")
  if (token === "") {
    throw new ApiError("The server did not return an access token.", false)
  }
  return {
    id: about.id,
    name: about.label,
    base,
    token,
    expiresAt: Date.now() + num(value, "expires_in") * 1000,
    ssh,
    route: "",
  }
}

export function protocolProblem(about: Descriptor): string {
  return about.protocol > PROTOCOL
    ? `${about.label} runs T3 Code ${about.version}, which is newer than this t3tui supports. Run: t3tui update`
    : `${about.label} runs T3 Code ${about.version}, which is older than this t3tui supports. Update T3 Code on it.`
}

/** The URL of an RPC socket, with a ticket so the access token stays out of it. */
export async function socketUrl(base: string, token: string): Promise<string> {
  const value = await request(`${base}/api/auth/websocket-ticket`, {
    method: "POST",
    headers: { authorization: `Bearer ${token}` },
  })
  const ticket = get(value, "ticket")
  if (typeof ticket !== "string") {
    throw new ApiError("The server did not return a socket ticket.", false)
  }
  const query = `orchestrationProtocol=${PROTOCOL}&clientSurface=cli&clientOs=${osName()}`
  return `${base.replace(/^http/, "ws")}/ws?${query}&wsTicket=${encodeURIComponent(ticket)}`
}

export async function historyPage(
  base: string,
  token: string,
  threadId: string,
  cursor: string,
): Promise<unknown> {
  const path = `/api/orchestration/threads/${encodeURIComponent(threadId)}/history`
  return await request(`${base}${path}?cursor=${encodeURIComponent(cursor)}`, {
    method: "GET",
    headers: {
      authorization: `Bearer ${token}`,
      "x-t3-orchestration-protocol": String(PROTOCOL),
    },
  })
}
