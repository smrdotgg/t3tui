import assert from "node:assert/strict"
import { createHash } from "node:crypto"
import { createServer, type Socket } from "node:net"
import { test } from "node:test"
import { RpcSocket } from "../src/rpc.ts"
import { encodeFrame, FrameReader } from "../src/socket.ts"

/** A server's frame: like a client's, without the mask. */
function frame(kind: number, payload: Buffer, last = true): Buffer {
  const size = payload.length
  const head =
    size < 126
      ? Buffer.from([(last ? 0x80 : 0) | kind, size])
      : size < 65_536
        ? Buffer.from([(last ? 0x80 : 0) | kind, 126, size >> 8, size & 255])
        : Buffer.from([(last ? 0x80 : 0) | kind, 127, 0, 0, 0, 0, (size >>> 24) & 255, (size >> 16) & 255, (size >> 8) & 255, size & 255])
  return Buffer.concat([head, payload])
}

function unmask(data: Buffer): { kind: number; text: string; size: number } {
  const short = (data[1] ?? 0) & 0x7f
  const extra = short === 126 ? 2 : 0
  const size = extra === 2 ? data.readUInt16BE(2) : short
  const mask = data.subarray(2 + extra, 6 + extra)
  const body = Buffer.from(data.subarray(6 + extra, 6 + extra + size))
  for (let index = 0; index < body.length; index++) {
    body[index] = (body[index] ?? 0) ^ (mask[index % 4] ?? 0)
  }
  return { kind: (data[0] ?? 0) & 15, text: body.toString(), size: 6 + extra + size }
}

test("reads frames however the network splits them", () => {
  const long = "é漢🚀".repeat(20_000)
  const bytes = Buffer.concat([
    frame(1, Buffer.from("short")),
    frame(1, Buffer.from(long)),
    frame(1, Buffer.from("first "), false),
    frame(9, Buffer.from("p")),
    frame(0, Buffer.from("second")),
    frame(1, Buffer.alloc(300, 97)),
  ])
  for (const step of [1, 7, 4096, bytes.length]) {
    const got: string[] = []
    let pings = 0
    const reader = new FrameReader({ text: (value) => got.push(value), ping: () => pings++, close: () => {}, broken: () => assert.fail("broken") })
    for (let from = 0; from < bytes.length; from += step) {
      reader.push(bytes.subarray(from, from + step))
    }
    assert.deepEqual(got, ["short", long, "first second", "a".repeat(300)], `in steps of ${step}`)
    assert.equal(pings, 1)
  }
})

test("refuses bytes that are not a server's frames", () => {
  let broken = 0
  const reader = new FrameReader({ text: () => {}, ping: () => {}, close: () => {}, broken: () => broken++ })
  reader.push(encodeFrame(1, Buffer.from("masked")))
  reader.push(Buffer.from("more"))
  assert.equal(broken, 1)
})

test("masks what it sends at every length", () => {
  for (const size of [0, 5, 125, 126, 65_535]) {
    const text = "x".repeat(size)
    const got = unmask(encodeFrame(1, Buffer.from(text)))
    assert.equal(got.text, text)
  }
  assert.equal(encodeFrame(1, Buffer.alloc(70_000)).length, 70_000 + 14)
})

test("speaks the RPC protocol over a real connection", async () => {
  const heard: string[] = []
  let peer: Socket | null = null
  const server = createServer((socket) => {
    peer = socket
    let ready = false
    let held: Buffer = Buffer.alloc(0)
    socket.on("error", () => {})
    socket.on("data", (chunk) => {
      held = Buffer.concat([held, chunk])
      if (!ready) {
        const at = held.indexOf("\r\n\r\n")
        if (at < 0) {
          return
        }
        const request = held.subarray(0, at).toString()
        assert.match(request, /^GET \/ws\?a=1 HTTP\/1\.1\r\n/)
        assert.doesNotMatch(request, /transfer-encoding/i)
        const key = /Sec-WebSocket-Key: (\S+)/.exec(request)?.[1] ?? ""
        const accept = createHash("sha1").update(`${key}258EAFA5-E914-47DA-95CA-C5AB0DC85B11`).digest("base64")
        // The first frame comes in the same packet as the answer.
        socket.write(
          Buffer.concat([
            Buffer.from(`HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${accept}\r\n\r\n`),
            frame(1, Buffer.from('{"_tag":"Ping"}')),
          ]),
        )
        held = held.subarray(at + 4)
        ready = true
      }
      while (held.length >= 6) {
        const next = unmask(held)
        held = held.subarray(next.size)
        if (next.kind !== 1) {
          continue
        }
        heard.push(next.text)
        const message = JSON.parse(next.text) as { _tag: string; id: string; tag: string }
        const say = (value: unknown) => socket.write(frame(1, Buffer.from(JSON.stringify(value))))
        if (message.tag === "echo") {
          say({ _tag: "Exit", requestId: message.id, exit: { _tag: "Success", value: "hi" } })
        } else if (message.tag === "bad") {
          say({
            _tag: "Exit",
            requestId: message.id,
            exit: { _tag: "Failure", cause: [{ _tag: "Fail", error: { _tag: "Nope", message: "Not that." } }] },
          })
        } else if (message.tag === "stream") {
          say([{ _tag: "Chunk", requestId: message.id, values: [1, 2] }])
          say({ _tag: "Chunk", requestId: message.id, values: [3] })
        }
      }
    })
  })
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve))
  const address = server.address()
  const port = typeof address === "object" && address !== null ? address.port : 0
  const values: unknown[] = []
  const closed: string[] = []
  const client = await new Promise<RpcSocket>((resolve) => {
    const socket: RpcSocket = new RpcSocket(`ws://127.0.0.1:${port}/ws?a=1`, () => resolve(socket), (reason) => closed.push(reason))
  })
  assert.equal(await client.call("echo", {}), "hi")
  await assert.rejects(client.call("bad", {}), /Not that\./)
  await new Promise<void>((resolve) => {
    client.stream("stream", {}, (value) => {
      values.push(value)
      if (values.length === 3) {
        resolve()
      }
    }, () => {})
  })
  assert.deepEqual(values, [1, 2, 3])
  await new Promise((resolve) => setTimeout(resolve, 30))
  assert.ok(heard.includes('{"_tag":"Pong"}'))
  assert.equal(heard.filter((text) => text.includes('"Ack"')).length, 2)
  // A call in flight fails when the connection does, and only one close is reported.
  const waiting = client.call("never", {})
  ;(peer as Socket | null)?.destroy()
  await assert.rejects(waiting, /closed|failed/i)
  await assert.rejects(client.call("echo", {}), /Not connected/)
  assert.equal(closed.length, 1)
  server.close()
})

test("says why a server that is not one refused", async () => {
  const server = createServer((socket) => {
    socket.on("error", () => {})
    socket.once("data", () => socket.end("HTTP/1.1 403 Forbidden\r\ncontent-length: 0\r\n\r\n"))
  })
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve))
  const address = server.address()
  const port = typeof address === "object" && address !== null ? address.port : 0
  const reason = await new Promise<string>((resolve) => {
    new RpcSocket(`ws://127.0.0.1:${port}/`, () => assert.fail("opened"), resolve)
  })
  assert.match(reason, /HTTP 403/)
  server.close()
})
