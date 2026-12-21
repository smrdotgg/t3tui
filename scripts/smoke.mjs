// Runs a built t3tui against a stand-in server: node scripts/smoke.mjs <binary>
// It pairs, lists threads, and with node-pty installed also draws and types in a real terminal.
import assert from "node:assert/strict"
import { spawn } from "node:child_process"
import { createHash } from "node:crypto"
import { mkdtempSync, readFileSync } from "node:fs"
import { createServer } from "node:http"
import { tmpdir } from "node:os"
import { join, resolve } from "node:path"

const binary = resolve(process.argv[2] ?? "")
const home = mkdtempSync(join(tmpdir(), "t3tui-smoke-"))
const now = new Date().toISOString()
const thread = {
  id: "t1", projectId: "p1", title: "Smoke signal", status: "completed", branch: "main", worktreePath: null,
  modelSelection: { instanceId: "a", model: "m" }, runtimeMode: "full-access", interactionMode: "default",
  lineage: {}, createdAt: now, latestUserMessageAt: now, latestRunCompletedAt: now, lastVisitedAt: now,
}
const sent = []

function frame(text) {
  const body = Buffer.from(text)
  const head = body.length < 126 ? Buffer.from([0x81, body.length]) : Buffer.from([0x81, 126, body.length >> 8, body.length & 255])
  return Buffer.concat([head, body])
}

function answer(message, say) {
  const chunk = (...values) => say({ _tag: "Chunk", requestId: message.id, values })
  if (message.tag === "orchestration.subscribeShell") {
    const projects = [{ id: "p1", title: "shop", workspaceRoot: "/srv/shop" }]
    chunk({ kind: "snapshot", snapshot: { projects, threads: [thread] } }, { kind: "synchronized" })
  } else if (message.tag === "subscribeServerConfig") {
    const models = [{ slug: "m", name: "Test Model" }]
    const providers = [{ instanceId: "a", displayName: "A", enabled: true, installed: true, models }]
    chunk({ type: "snapshot", config: { providers, settings: {} } })
  } else if (message.tag === "orchestration.subscribeThread") {
    const item = { id: "i1", type: "assistant_message", ordinal: 1, runId: "r1", status: "completed", text: "Hello from the **server**: 漢字" }
    const projection = { thread, runs: [], runtimeRequests: [], messages: [], checkpoints: [], providerThreads: [], visibleTurnItems: [{ visibility: "local", item }] }
    chunk({ kind: "snapshot", projection, hasMoreHistory: false, historyCursor: null })
  } else if (message.tag === "orchestration.dispatchCommand") {
    sent.push(message.payload)
    say({ _tag: "Exit", requestId: message.id, exit: { _tag: "Success", value: { sequence: 1 } } })
  }
}

const server = createServer((request, response) => {
  let body = ""
  request.on("data", (chunk) => (body += chunk))
  request.on("end", () => {
    const say = (value, status = 200) => {
      response.writeHead(status, { "content-type": "application/json" })
      response.end(JSON.stringify(value))
    }
    if (request.url === "/.well-known/t3/environment") {
      say({ environmentId: "env", label: "Smoke box", serverVersion: "1", orchestrationProtocolVersion: 2 })
    } else if (request.url === "/oauth/token") {
      body.includes("subject_token=GOODCODE") ? say({ access_token: "token-1", expires_in: 3600 }) : say({ message: "bad" }, 401)
    } else if (request.url === "/api/auth/websocket-ticket" && request.headers.authorization === "Bearer token-1") {
      say({ ticket: "ticket-1" })
    } else {
      say({ message: "no" }, 404)
    }
  })
})
server.on("upgrade", (request, socket) => {
  assert.match(request.url, /wsTicket=ticket-1/)
  assert.equal(request.headers["transfer-encoding"], undefined)
  const accept = createHash("sha1").update(`${request.headers["sec-websocket-key"]}258EAFA5-E914-47DA-95CA-C5AB0DC85B11`).digest("base64")
  socket.write(`HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${accept}\r\n\r\n`)
  let held = Buffer.alloc(0)
  socket.on("error", () => {})
  socket.on("data", (chunk) => {
    held = Buffer.concat([held, chunk])
    while (held.length >= 6) {
      const extra = (held[1] & 127) === 126 ? 2 : 0
      const size = extra ? held.readUInt16BE(2) : held[1] & 127
      const start = 6 + extra
      if (held.length < start + size) {
        break
      }
      const mask = held.subarray(start - 4, start)
      const text = Buffer.from(held.subarray(start, start + size).map((byte, at) => byte ^ mask[at % 4])).toString()
      const kind = held[0] & 15
      held = held.subarray(start + size)
      if (kind === 1) {
        const message = JSON.parse(text)
        if (message._tag === "Request") {
          answer(message, (value) => socket.write(frame(JSON.stringify(value))))
        }
      }
    }
  })
})
await new Promise((done) => server.listen(0, "127.0.0.1", done))
const base = `http://127.0.0.1:${server.address().port}`
const env = { ...process.env, T3TUI_HOME: home }

function run(...args) {
  return new Promise((done, reject) => {
    const child = spawn(binary, args, { env, stdio: ["ignore", "pipe", "pipe"] })
    const timer = setTimeout(() => {
      child.kill()
      reject(new Error(`t3tui ${args.join(" ")} did not finish`))
    }, 20_000)
    let out = ""
    let err = ""
    child.stdout.on("data", (chunk) => (out += chunk))
    child.stderr.on("data", (chunk) => (err += chunk))
    child.on("error", reject)
    child.on("close", (code) => {
      clearTimeout(timer)
      done({ code, out, err })
    })
  })
}

const version = await run("--version")
assert.match(version.out, /^\d+\.\d+\.\d+\s*$/)
assert.equal(version.code, 0)
const bad = await run(`${base}/pair#token=BAD`)
assert.equal(bad.code, 1)
assert.match(bad.err, /not accepted/)
// A public site, so this fails unless the binary trusts the usual certificates.
const secure = await run("https://github.com/pair#token=NONE")
assert.match(secure.err, /not a T3 Code server/)
const paired = await run(`${base}/pair#token=GOODCODE`)
assert.match(paired.err, /needs a terminal/)
assert.equal(JSON.parse(readFileSync(join(home, "config.json"), "utf8")).servers[0].token, "token-1")
assert.match((await run("servers")).out, /\* Smoke box/)
assert.equal((await run("threads")).out.replaceAll("\r", ""), "Smoke signal\tshop\t\n")
console.log("ok  pairs, saves, and lists threads")

const pty = await import("node-pty").catch(() => null)
if (pty === null) {
  console.log("--  node-pty is not installed, so the interface was not drawn")
} else {
  const terminal = pty.spawn(binary, [], { name: "xterm-256color", cols: 110, rows: 30, env, cwd: process.cwd() })
  let output = ""
  terminal.onData((data) => (output += data))
  let exit = null
  terminal.onExit((event) => (exit = event.exitCode))
  const until = async (what, check) => {
    const end = Date.now() + 15_000
    while (!check()) {
      assert.ok(Date.now() < end, `${what}\n${JSON.stringify(output.slice(-3000))}`)
      await new Promise((done) => setTimeout(done, 50))
    }
  }
  const type = async (text) => {
    for (const key of text) {
      terminal.write(key)
      await new Promise((done) => setTimeout(done, 20))
    }
  }
  await until("draws the thread", () => output.includes("Smoke signal") && output.includes("漢") && output.includes("Test Model"))
  await type("hi thee")
  terminal.write("\x1b[D")
  await new Promise((done) => setTimeout(done, 200))
  await type("r")
  await type("\r")
  await until("sends a message", () => sent.some((command) => command.type === "message.dispatch" && command.text === "hi there"))
  await type("\x03")
  await type("\x03")
  await until("quits", () => exit !== null)
  assert.equal(exit, 0)
  assert.ok(output.includes("\x1b[?1049l"), "leaves the alternate screen")
  console.log("ok  draws, sends, and quits in a terminal")
}
server.close()
process.exit(0)
