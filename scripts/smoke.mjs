// Runs a built t3tui against a stand-in server: node scripts/smoke.mjs <binary>
// or only the server, for scripts/try-app: node scripts/smoke.mjs --serve <port>
// It pairs, lists threads, and with node-pty installed also draws and types in a real terminal.
import assert from "node:assert/strict"
import { spawn, spawnSync } from "node:child_process"
import { createHash } from "node:crypto"
import { chmodSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from "node:fs"
import { createServer } from "node:http"
import { tmpdir } from "node:os"
import { delimiter, join, resolve } from "node:path"

const binary = resolve(process.argv[2] ?? "")
const home = mkdtempSync(join(tmpdir(), "t3tui-smoke-"))
const now = new Date().toISOString()
const thread = {
  id: "t1", projectId: "p1", title: "Smoke signal", status: "completed", branch: "main", worktreePath: null,
  modelSelection: { instanceId: "a", model: "m" }, runtimeMode: "full-access", interactionMode: "default",
  lineage: {}, createdAt: now, latestUserMessageAt: now, latestRunCompletedAt: now, lastVisitedAt: now,
}
const sent = []
const uploads = []
/** What the usage view asked for. */
let usage = null
/** What was typed in the terminal, and how its shell answers. */
let typed = ""
let shell = () => {}
/** Orange all over. */
const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAQAAAAECAIAAAAmkwkpAAAAEElEQVR42mP438AARwzEcQB+ohfxtaDPigAAAABJRU5ErkJggg==", "base64")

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
  } else if (message.tag === "subscribeVcsStatus") {
    const local = { isRepo: true, refName: "side-road", hasPrimaryRemote: false, hasWorkingTreeChanges: true, workingTree: { files: [{}], insertions: 21, deletions: 0 } }
    chunk({ _tag: "snapshot", local, remote: null })
  } else if (message.tag === "server.getUsageSummary") {
    usage = message.payload
  } else if (message.tag === "terminal.attach") {
    shell = (data) => chunk({ type: "output", data })
    chunk({ type: "snapshot", snapshot: { status: "running", history: "old line\r\n$ ", cols: message.payload.cols, rows: message.payload.rows } })
  } else if (message.tag === "terminal.write") {
    typed += message.payload.data
    say({ _tag: "Exit", requestId: message.id, exit: { _tag: "Success", value: null } })
    if (typed.endsWith("\r")) {
      // Colors, a move of the cursor, a wide character, and a question for the terminal to answer.
      shell("\r\n\x1b[31mred\x1b[0m \x1b[38;2;9;8;7mreal\x1b[0m\r\n\x1b[3Cmoved 漢\x1b[6n\r\n")
    }
  } else if (message.tag === "terminal.resize" || message.tag === "terminal.close") {
    say({ _tag: "Exit", requestId: message.id, exit: { _tag: "Success", value: null } })
  } else if (message.tag === "git.runStackedAction") {
    sent.push(message.payload)
    chunk({ kind: "phase_started", label: "Committing..." }, { kind: "action_finished", result: { toast: { title: "Committed 1234abc" } } })
    say({ _tag: "Exit", requestId: message.id, exit: { _tag: "Success", value: null } })
  } else if (message.tag === "attachments.createUploadUrl") {
    const value = { attachmentId: "pending-1", relativeUrl: "/api/attachments/upload/a.b", expiresAt: Date.now() + 60_000 }
    say({ _tag: "Exit", requestId: message.id, exit: { _tag: "Success", value } })
  } else if (message.tag === "filesystem.browse") {
    const path = message.payload.partialPath.replace(/(.)\/$/, "$1")
    const entries = (path === "/srv" ? ["next", "shop"] : []).map((name) => ({ name, fullPath: `${path}/${name}` }))
    say({ _tag: "Exit", requestId: message.id, exit: { _tag: "Success", value: { parentPath: path, entries } } })
  } else if (message.tag === "filesystem.getMetadata") {
    say({ _tag: "Exit", requestId: message.id, exit: { _tag: "Success", value: { entries: message.payload.paths.map(() => null) } } })
  } else if (message.tag === "projects.mutate") {
    sent.push(message.payload)
    say({ _tag: "Exit", requestId: message.id, exit: { _tag: "Success", value: { id: message.payload.projectId } } })
  } else if (message.tag === "orchestration.dispatchCommand") {
    sent.push(message.payload)
    say({ _tag: "Exit", requestId: message.id, exit: { _tag: "Success", value: { sequence: 1 } } })
  }
}

const server = createServer((request, response) => {
  const chunks = []
  request.on("data", (chunk) => chunks.push(chunk))
  request.on("end", () => {
    const body = Buffer.concat(chunks)
    if (request.url === "/api/attachments/upload/a.b" && request.method === "POST") {
      uploads.push(body)
      response.writeHead(204)
      response.end()
      return
    }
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
const serve = process.argv[2] === "--serve"
await new Promise((done) => server.listen(serve ? Number(process.argv[3]) : 0, "127.0.0.1", done))
if (serve) {
  await new Promise(() => {})
}
const base = `http://127.0.0.1:${server.address().port}`
const env = { ...process.env, T3TUI_HOME: home, COLORTERM: "truecolor" }
// It asks GitHub whether there is a newer version, and not where this one was installed from.
delete env.T3TUI_BASE_URL

/** Puts an image on the clipboard, as a screenshot does, and says how a terminal then pastes it. */
function copyImage() {
  const file = join(home, "clip.png")
  writeFileSync(file, PNG)
  const must = (command, args) => {
    const done = spawnSync(command, args, { encoding: "utf8" })
    assert.equal(done.status, 0, `${command}: ${done.stderr}`)
  }
  if (process.platform === "win32") {
    must("powershell.exe", ["-NoProfile", "-STA", "-Command", `Add-Type -AssemblyName System.Windows.Forms, System.Drawing; [Windows.Forms.Clipboard]::SetImage([Drawing.Image]::FromFile('${file}'))`])
    // Windows Terminal keeps ctrl+v, and pastes nothing.
    return "\x1b[200~\x1b[201~"
  }
  if (process.platform === "darwin") {
    must("osascript", ["-e", `set the clipboard to (read (POSIX file "${file}") as «class PNGf»)`])
  } else {
    // A stand-in, since a build machine has no desktop.
    const tool = join(home, "wl-paste")
    writeFileSync(tool, `#!/bin/sh\ncase "$*" in *list-types*) echo image/png ;; *image/png*) cat "${file}" ;; esac\n`)
    chmodSync(tool, 0o755)
    env.WAYLAND_DISPLAY = "wayland-0"
    env.PATH = `${home}${delimiter}${env.PATH}`
  }
  return "\x16"
}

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
// Nothing is newer than the version under test, so this leaves it alone.
assert.match((await run("update")).out, /is the newest version/)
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
  const paste = copyImage()
  const terminal = pty.spawn(binary, [], { name: "xterm-256color", cols: 110, rows: 30, env, cwd: process.cwd() })
  let output = ""
  let asked = false
  terminal.onData((data) => {
    output += data
    if (!asked && output.includes("\x1b]11;?")) {
      asked = true
      terminal.write("\x1b]11;rgb:0000/0000/0000\x1b\\")
    }
  })
  let exit = null
  terminal.onExit((event) => (exit = event.exitCode))
  const until = async (what, check, seconds = 15) => {
    const end = Date.now() + seconds * 1000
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
  if (process.platform !== "win32") {
    // Windows' console keeps the question to itself.
    await until("tints what is raised", () => output.includes("48;2;20;20;20"))
  }
  await type("hi thee")
  terminal.write("\x1b[D")
  await new Promise((done) => setTimeout(done, 200))
  await type("r")
  await type("\r")
  await until("sends a message", () => sent.some((command) => command.type === "message.dispatch" && command.text === "hi there"))
  console.log("ok  draws and sends in a terminal")

  if (process.platform !== "win32") {
    // Without this mode a terminal keeps drags to itself. Windows' console hides it from here.
    assert.ok(output.includes("\x1b[?1003h"), "asks the terminal for drags")
  }
  const point = async (code, x, y, end) => {
    terminal.write(`\x1b[<${code};${x};${y}${end}`)
    await new Promise((done) => setTimeout(done, 60))
  }
  // The agent's message is on the row above the composer's, after an empty one.
  output = ""
  await point(0, 37, 25, "M")
  await point(32, 41, 25, "M")
  await point(0, 41, 25, "m")
  await until("selects in the thread", () => output.includes("what is selected"))
  output = ""
  await point(2, 45, 25, "M")
  await point(2, 45, 25, "m")
  await until("opens the menu", () => output.includes("Copy selection") && output.includes("Copy message"))
  terminal.write("\x1b")
  await new Promise((done) => setTimeout(done, 300))
  terminal.write("\x1b")
  await new Promise((done) => setTimeout(done, 300))
  console.log("ok  selects in the thread, and opens the menu of the right button")

  // The button that hides the sidebar, at the right end of its first row.
  output = ""
  await point(35, 32, 1, "M")
  await until("says what a button does", () => output.includes("Hide the sidebar"))
  await point(35, 60, 10, "M")
  console.log("ok  says what the button under the mouse does")

  // Drags over "old", in the composer's own cells, and types over it.
  await type("an old bug")
  const mouse = async (code, column, end) => {
    terminal.write(`\x1b[<${code};${41 + column};28${end}`)
    await new Promise((done) => setTimeout(done, 60))
  }
  await mouse(0, 3, "M")
  await mouse(32, 5, "M")
  await mouse(32, 6, "M")
  await mouse(0, 6, "m")
  await type("new")
  output = ""
  terminal.write(paste)
  // As long as t3tui itself waits for PowerShell.
  const pasted = Date.now()
  await until("reads the clipboard", () => output.includes("image.png"), 45)
  console.log(`    the clipboard took ${Date.now() - pasted} ms`)
  // Its colors come from its own pixels, so this also takes the image apart. The boxes alone say
  // nothing: there are gray ones until it is read, if that takes long enough to see them.
  await until("shows the image's colors", () => output.includes("38;2;255;128;0") && output.includes("■"))
  await type("\r")
  await until("sends the image", () => sent.some((command) => command.attachments?.length === 1))
  const last = sent.find((command) => command.attachments?.length === 1)
  assert.equal(last.text, "an new bug")
  assert.deepEqual([last.attachments[0].id, last.attachments[0].mimeType, last.attachments[0].sizeBytes], ["pending-1", "image/png", uploads[0].length])
  assert.equal(uploads[0].subarray(1, 4).toString(), "PNG")
  console.log("ok  selects with the mouse, and sends an image from the clipboard")

  // Two files dropped on the window: one that the terminal pastes, and one that it types.
  const files = ["first (1).csv", "second.txt"].map((name) => join(home, name))
  files.forEach((file, index) => writeFileSync(file, `file ${index}`))
  output = ""
  terminal.write(`\x1b[200~"${files[0]}"\x1b[201~`)
  await until("attaches a file that was dropped", () => output.includes("first (1).csv") && output.includes("ctrl+z"))
  terminal.write(`"${files[1]}"`)
  // Its path is on the screen before the file is, so what is sent says whether it was attached.
  await new Promise((done) => setTimeout(done, 1000))
  await type("\r")
  await until("sends the files", () => sent.some((command) => command.attachments?.length === 2))
  const dropped = sent.find((command) => command.attachments?.length === 2)
  assert.equal(dropped.text, "")
  assert.deepEqual(dropped.attachments.map((file) => [file.type, file.name]), [["file", "first (1).csv"], ["file", "second.txt"]])
  assert.deepEqual(uploads.slice(1).map(String), ["file 0", "file 1"])
  console.log("ok  attaches the files dropped on it")
  output = ""
  await type("\x14")
  await until("opens a terminal", () => output.includes("old line"))
  await type("echo\r")
  await until("shows what the shell writes", () => output.includes("red") && output.includes("real") && output.includes("moved") && typed.includes("echo\r"))
  await until("answers where the cursor is", () => /\x1b\[\d+;\d+R/.test(typed))
  output = ""
  terminal.resize(100, 28)
  // The line above the thread ends at the right edge, so it moves.
  await until("draws again at the new size", () => output.includes("side-road") || output.includes("shop"))
  await type("\x14")
  console.log("ok  opens a terminal, types in it, and leaves it")
  output = ""
  await type("\x12")
  await until("shows the panel", () => output.includes("side-road") && output.includes("Commit") && output.includes("New side chat"))
  for (let step = 0; step < 3; step++) {
    terminal.write("\x1b[B")
    await new Promise((done) => setTimeout(done, 60))
  }
  await type("\r")
  await until("asks for a message", () => output.includes("Write the message"))
  await type("Smoke")
  await type("\r")
  await until("commits", () => sent.some((command) => command.action === "commit" && command.commitMessage === "Smoke") && output.includes("1234abc"))
  console.log("ok  commits from the panel")
  await type("\x1b")
  await new Promise((done) => setTimeout(done, 300))
  await type("\x0b")
  await type("add proj")
  await type("\r")
  await until("lists the server's folders", () => output.includes("next/") && output.includes("project"))
  await type("ne")
  await type("\r")
  await until("goes into a folder", () => output.includes("Add next"))
  await type("\r")
  await until("adds the folder", () => sent.some((command) => command.type === "project.create" && command.workspaceRoot === "/srv/next"))
  console.log("ok  finds a folder and adds it as a project")
  terminal.write("\x1bs")
  await until("asks for the usage", () => usage !== null)
  const zoneName = (timeZone) => new Intl.DateTimeFormat("sv", { timeZone }).resolvedOptions().timeZone
  assert.equal(zoneName(usage.timeZone), zoneName())
  assert.equal(usage.untilDay, new Intl.DateTimeFormat("sv").format(new Date()))
  console.log(`ok  asks for usage by the days of ${usage.timeZone}, up to ${usage.untilDay}`)
  await type("\x1b")
  await new Promise((done) => setTimeout(done, 300))
  // Twice: the second time by the one that started it the first time.
  await type("not sent")
  for (let time = 0; time < 2; time++) {
    await type("\x0b")
    await type("restart")
    await new Promise((done) => setTimeout(done, 300))
    output = ""
    await type("\r")
    await until("starts again with what was written", () => output.includes("\x1b[?1049h") && output.includes("Smoke signal") && output.includes("not sent"))
    await new Promise((done) => setTimeout(done, 500))
    output = ""
    await type("!")
    await until("takes the keys", () => output.includes("!"))
    terminal.write("\x7f")
    await new Promise((done) => setTimeout(done, 300))
  }
  assert.deepEqual(readdirSync(home).filter((name) => name.startsWith("resume")), [])
  console.log("ok  starts again where it was")
  // The first clears the message.
  await type("\x03")
  await new Promise((done) => setTimeout(done, 300))
  await type("\x03")
  await type("\x03")
  await until("quits", () => exit !== null)
  assert.equal(exit, 0)
  assert.ok(output.includes("\x1b[?1049l"), "leaves the alternate screen")
  console.log("ok  quits")
}
server.close()
process.exit(0)
