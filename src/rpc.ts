import { get, isObj, list, type Obj, parse, str } from "./json.ts"
import { TextSocket } from "./socket.ts"

/** Quiet for this long, and the client asks whether the server is still there. */
const PING_AFTER = 15_000
/** Quiet for this long after asking, and the connection counts as lost. */
const PING_TIMEOUT = 15_000
const OPEN_TIMEOUT = 15_000

interface Pending {
  value: ((value: unknown) => void) | null
  done: (value: unknown) => void
  failed: (error: Error) => void
}

/** A call the server refused, with the error it sent. */
export class CallError extends Error {
  sent: unknown
  constructor(message: string, sent: unknown) {
    super(message)
    this.name = "CallError"
    this.sent = sent
  }
}

/** What a failed call said, from the causes Effect's RPC sends. */
export function failureOf(exit: unknown): string {
  for (const cause of list(exit, "cause")) {
    const tag = str(cause, "_tag")
    if (tag === "Fail") {
      const error = get(cause, "error")
      const detail = str(error, "detail")
      const message = str(error, "message") || detail || str(error, "_tag") || "The request failed."
      return detail === "" || message.includes(detail) ? message : `${message} ${detail}`
    }
    if (tag === "Die") {
      const defect = get(cause, "defect")
      return typeof defect === "string"
        ? defect
        : str(defect, "message") || "The server hit an error."
    }
  }
  return "The request was interrupted."
}

/** One RPC socket: Effect's JSON protocol, a request an id, streams acknowledged a chunk at a time. */
export class RpcSocket {
  private socket: TextSocket
  private next = 1
  private pending = new Map<string, Pending>()
  private heard = Date.now()
  private pinged = false
  private closed = false
  private timer: ReturnType<typeof setInterval>
  private started = Date.now()
  private opened = false
  private onClose: (reason: string) => void

  constructor(url: string, onOpen: () => void, onClose: (reason: string) => void) {
    this.onClose = onClose
    this.socket = new TextSocket(url, {
      open: () => {
        this.opened = true
        this.heard = Date.now()
        onOpen()
      },
      message: (value) => {
        this.heard = Date.now()
        this.pinged = false
        this.receive(value)
      },
      closed: (reason) => this.fail(reason),
    })
    this.timer = setInterval(() => this.check(), 5_000)
  }

  private check(): void {
    const now = Date.now()
    if (!this.opened) {
      if (now - this.started > OPEN_TIMEOUT) {
        this.fail("The server did not answer in time.")
      }
      return
    }
    if (now - this.heard > PING_AFTER + PING_TIMEOUT) {
      this.fail("The server stopped answering.")
    } else if (now - this.heard > PING_AFTER && !this.pinged) {
      this.pinged = true
      this.send({ _tag: "Ping" })
    }
  }

  private send(message: Obj): void {
    if (!this.closed && this.opened) {
      this.socket.send(JSON.stringify(message))
    }
  }

  private receive(source: string): void {
    const value = parse(source)
    if (Array.isArray(value)) {
      for (const item of value as unknown[]) {
        this.take(item)
      }
    } else {
      this.take(value)
    }
  }

  private take(message: unknown): void {
    if (!isObj(message)) {
      return
    }
    const tag = str(message, "_tag")
    const id = str(message, "requestId")
    if (tag === "Chunk") {
      const entry = this.pending.get(id)
      if (entry?.value) {
        for (const value of list(message, "values")) {
          entry.value(value)
        }
      }
      this.send({ _tag: "Ack", requestId: id })
    } else if (tag === "Exit") {
      const entry = this.pending.get(id)
      this.pending.delete(id)
      const exit = get(message, "exit")
      if (str(exit, "_tag") === "Success") {
        entry?.done(get(exit, "value"))
      } else {
        entry?.failed(new CallError(failureOf(exit), get(list(exit, "cause")[0], "error")))
      }
    } else if (tag === "Ping") {
      this.send({ _tag: "Pong" })
    } else if (tag === "Defect" || tag === "ClientProtocolError") {
      this.fail("The server rejected this client's messages.")
    }
  }

  private fail(reason: string): void {
    if (this.closed) {
      return
    }
    this.closed = true
    clearInterval(this.timer)
    const waiting = [...this.pending.values()]
    this.pending.clear()
    for (const entry of waiting) {
      entry.failed(new Error(reason))
    }
    this.socket.close()
    this.onClose(reason)
  }

  close(): void {
    this.fail("Closed.")
  }

  private start(tag: string, payload: Obj, entry: Pending): string {
    if (this.closed || !this.opened) {
      entry.failed(new Error("Not connected."))
      return ""
    }
    const id = String(this.next++)
    this.pending.set(id, entry)
    this.send({ _tag: "Request", id, tag, payload, headers: [] })
    return id
  }

  call(tag: string, payload: Obj): Promise<unknown> {
    return new Promise<unknown>((resolve, reject) => {
      this.start(tag, payload, { value: null, done: resolve, failed: reject })
    })
  }

  /** Starts a stream and returns its id, for `cancel`. `ended` hears why it stopped, or "". */
  stream(
    tag: string,
    payload: Obj,
    onValue: (value: unknown) => void,
    ended: (reason: string) => void,
  ): string {
    return this.start(tag, payload, {
      value: onValue,
      done: () => ended(""),
      failed: (error) => ended(error.message),
    })
  }

  cancel(id: string): void {
    if (this.pending.delete(id)) {
      this.send({ _tag: "Interrupt", requestId: id })
    }
  }
}
