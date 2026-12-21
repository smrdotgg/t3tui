import { createHash, randomBytes } from "node:crypto"
import { connect as connectPlain, isIP, type Socket } from "node:net"
import { connect as connectTls } from "node:tls"

const GUID = "258EAFA5-E914-47DA-95CA-C5AB0DC85B11"
const TEXT = 1
const CLOSE = 8
const PING = 9
const PONG = 10
/** No message a server sends comes near this; a length past it is not a message. */
const MOST_BYTES = 512 * 1024 * 1024

/** A frame from a client, which must mask what it sends. */
export function encodeFrame(kind: number, payload: Buffer): Buffer {
  const size = payload.length
  const extra = size < 126 ? 0 : size < 65_536 ? 2 : 8
  const out = Buffer.alloc(2 + extra + 4 + size)
  out.writeUInt8(0x80 | kind, 0)
  if (extra === 0) {
    out.writeUInt8(0x80 | size, 1)
  } else if (extra === 2) {
    out.writeUInt8(0x80 | 126, 1)
    out.writeUInt16BE(size, 2)
  } else {
    out.writeUInt8(0x80 | 127, 1)
    out.writeUInt32BE(Math.floor(size / 0x1_0000_0000), 2)
    out.writeUInt32BE(size % 0x1_0000_0000, 6)
  }
  const mask = randomBytes(4)
  const start = 2 + extra
  mask.copy(out, start)
  for (let index = 0; index < size; index++) {
    out.writeUInt8((payload.readUInt8(index) ^ mask.readUInt8(index % 4)) & 0xff, start + 4 + index)
  }
  return out
}

export interface FrameEvents {
  text: (value: string) => void
  ping: (payload: Buffer) => void
  close: () => void
  /** The bytes were not a WebSocket's. */
  broken: () => void
}

/** Reads a server's frames from however the network splits them. */
export class FrameReader {
  private chunks: Buffer[] = []
  private held = 0
  /** How many bytes the next step needs, so a long message is joined once and not per chunk. */
  private needed = 2
  private parts: Buffer[] = []
  private events: FrameEvents
  private done = false

  constructor(events: FrameEvents) {
    this.events = events
  }

  push(chunk: Buffer): void {
    if (this.done || chunk.length === 0) {
      return
    }
    this.chunks.push(chunk)
    this.held += chunk.length
    if (this.held < this.needed) {
      return
    }
    const joined = this.chunks.length === 1 ? chunk : Buffer.concat(this.chunks)
    let at = 0
    this.needed = 2
    while (!this.done && joined.length - at >= 2) {
      const first = joined.readUInt8(at)
      const second = joined.readUInt8(at + 1)
      const short = second & 0x7f
      const extra = short === 126 ? 2 : short === 127 ? 8 : 0
      if ((second & 0x80) !== 0 || (first & 0x70) !== 0) {
        this.fail()
        return
      }
      if (joined.length - at < 2 + extra) {
        this.needed = 2 + extra
        break
      }
      const size =
        extra === 0
          ? short
          : extra === 2
            ? joined.readUInt16BE(at + 2)
            : joined.readUInt32BE(at + 2) * 0x1_0000_0000 + joined.readUInt32BE(at + 6)
      if (size > MOST_BYTES) {
        this.fail()
        return
      }
      if (joined.length - at < 2 + extra + size) {
        this.needed = 2 + extra + size
        break
      }
      const start = at + 2 + extra
      const payload = joined.subarray(start, start + size)
      at = start + size
      this.frame(first & 0x0f, (first & 0x80) !== 0, payload)
    }
    const rest = joined.subarray(at)
    this.chunks = rest.length > 0 ? [rest] : []
    this.held = rest.length
  }

  private fail(): void {
    this.done = true
    this.events.broken()
  }

  private frame(kind: number, last: boolean, payload: Buffer): void {
    if (kind === PING) {
      this.events.ping(payload)
    } else if (kind === CLOSE) {
      this.done = true
      this.events.close()
    } else if (kind !== PONG) {
      this.parts.push(payload)
      if (last) {
        const whole = this.parts.length === 1 ? payload : Buffer.concat(this.parts)
        this.parts = []
        this.events.text(whole.toString("utf8"))
      }
    }
  }
}

export interface SocketEvents {
  open: () => void
  message: (value: string) => void
  /** Called once, whatever ended it. */
  closed: (reason: string) => void
}

/**
 * A WebSocket for text, over a plain or TLS connection. The one built into the native runtime asks
 * for its upgrade with a chunked body, and Node servers then read its frames as that body.
 */
export class TextSocket {
  private socket: Socket
  private events: SocketEvents
  private reader: FrameReader
  private ready = false
  private ended = false
  private head: Buffer = Buffer.alloc(0)
  private expected: string

  constructor(url: string, events: SocketEvents) {
    this.events = events
    const target = new URL(url)
    const secure = target.protocol === "wss:"
    const host = target.hostname.replace(/^\[|\]$/g, "")
    const port = target.port === "" ? (secure ? 443 : 80) : Number(target.port)
    const key = randomBytes(16).toString("base64")
    this.expected = createHash("sha1").update(`${key}${GUID}`).digest("base64")
    this.reader = new FrameReader({
      text: (value) => this.events.message(value),
      ping: (payload) => this.write(PONG, payload),
      close: () => this.end("The server closed the connection."),
      broken: () => this.end("The server sent something unreadable."),
    })
    const request = [
      `GET ${target.pathname}${target.search} HTTP/1.1`,
      `Host: ${target.host}`,
      "Upgrade: websocket",
      "Connection: Upgrade",
      `Sec-WebSocket-Key: ${key}`,
      "Sec-WebSocket-Version: 13",
      "",
      "",
    ].join("\r\n")
    const begin = () => {
      this.socket.write(request)
    }
    if (secure) {
      // An address cannot be named in TLS's hello.
      this.socket = connectTls({ host, port, servername: isIP(host) === 0 ? host : "", ALPNProtocols: ["http/1.1"] }, begin)
    } else {
      this.socket = connectPlain({ host, port }, begin)
    }
    this.socket.on("data", (chunk) => {
      this.take(typeof chunk === "string" ? Buffer.from(chunk, "utf8") : chunk)
    })
    this.socket.on("error", (error) => this.end(`The connection failed: ${error.message}`))
    this.socket.on("close", () => this.end("The connection closed."))
  }

  private take(chunk: Buffer): void {
    if (this.ended) {
      return
    }
    if (this.ready) {
      this.reader.push(chunk)
      return
    }
    this.head = Buffer.concat([this.head, chunk])
    const at = this.head.indexOf("\r\n\r\n")
    if (at < 0) {
      if (this.head.length > 65_536) {
        this.end("The server did not answer as a T3 Code server does.")
      }
      return
    }
    const answer = this.head.subarray(0, at).toString("latin1")
    const rest = this.head.subarray(at + 4)
    this.head = Buffer.alloc(0)
    const status = /^HTTP\/1\.[01] (\d{3})/.exec(answer)?.[1] ?? ""
    const accepted = /\r\nsec-websocket-accept:[ \t]*(\S+)/i.exec(answer)?.[1] ?? ""
    if (status !== "101" || accepted !== this.expected) {
      this.end(`The server refused the connection${status === "" ? "" : ` (HTTP ${status})`}.`)
      return
    }
    this.ready = true
    this.events.open()
    this.reader.push(rest)
  }

  private write(kind: number, payload: Buffer): void {
    if (this.ready && !this.ended) {
      this.socket.write(encodeFrame(kind, payload))
    }
  }

  send(value: string): void {
    this.write(TEXT, Buffer.from(value, "utf8"))
  }

  close(): void {
    this.write(CLOSE, Buffer.alloc(0))
    this.end("Closed.")
  }

  private end(reason: string): void {
    if (this.ended) {
      return
    }
    this.ended = true
    this.socket.destroy()
    this.events.closed(reason)
  }
}
