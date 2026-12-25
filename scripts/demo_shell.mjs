// The terminals of the stand-in server: a made-up shell with a few commands in it, so that a terminal can
// be looked at without a real one. With DEMO_SHELL=1 they are real shells, which needs `script`.
import { spawn } from "node:child_process"

const PROMPT = "\x1b[32mdev@devbox\x1b[0m:\x1b[34m~/lantern\x1b[0m$ "
const line = (...texts) => texts.map((text) => `${text}\r\n`).join("")

const VITE = line("", "  \x1b[1;32mVITE\x1b[0m v8.1.0  ready in \x1b[1m214 ms\x1b[0m", "", "  \x1b[32m➜\x1b[0m  \x1b[1mLocal\x1b[0m:   \x1b[36mhttp://localhost:5173/\x1b[0m", "  \x1b[2m➜  Network: use --host to expose\x1b[0m", "")

const PAGE = Array.from({ length: 80 }, (_, n) => `${String(n + 1).padStart(3)}  ${["# Setting up", "", "Install what the app needs, then start it:", "", "    pnpm install", "    pnpm dev", "", "It opens at the address it prints. Changes show at once."][n % 8]}`)

/** What each command writes. */
const commands = {
  help: () => line(`Try ${Object.keys(commands).map((name) => `\x1b[1m${name}\x1b[0m`).join(", ")}.`),
  ls: () => line("\x1b[1;34mdocs\x1b[0m   \x1b[1;34msrc\x1b[0m   \x1b[1;34mtest\x1b[0m   package.json   pnpm-lock.yaml   README.md   \x1b[1;32mrun.sh\x1b[0m"),
  "git status": () => line("On branch \x1b[36mfix/offline-sync\x1b[0m", "Changes not staged for commit:", "\t\x1b[31mmodified:   src/sync/queue.ts\x1b[0m", "\t\x1b[31mmodified:   src/sync/socket.ts\x1b[0m", ""),
  test: () => line("", " \x1b[7;34m RUN \x1b[0m v5.0.2 ~/lantern", "", " \x1b[32m✓\x1b[0m src/search/fuzzy.test.ts \x1b[2m(14 tests)\x1b[0m \x1b[32m12ms\x1b[0m", " \x1b[31m❯\x1b[0m src/sync/queue.test.ts \x1b[2m(9 tests | \x1b[0m\x1b[31m1 failed\x1b[0m\x1b[2m)\x1b[0m \x1b[33m318ms\x1b[0m", "   \x1b[31m× keeps the order after a reconnect\x1b[0m", "", " \x1b[2mTest Files\x1b[0m  \x1b[1;31m1 failed\x1b[0m \x1b[2m|\x1b[0m \x1b[1;32m1 passed\x1b[0m \x1b[90m(2)\x1b[0m", ""),
  colors: () => {
    const row = (from, count, start) => Array.from({ length: count }, (_, n) => `\x1b[${start === undefined ? `48;5;${from + n}` : start + n}m   `).join("") + "\x1b[0m"
    const blend = Array.from({ length: 60 }, (_, n) => `\x1b[48;2;${n * 4};${120 - n};${255 - n * 4}m `).join("") + "\x1b[0m"
    return line(row(0, 8, 40), row(0, 8, 100), row(232, 24), row(16, 36), blend, "\x1b[1mbold\x1b[0m \x1b[2mdim\x1b[0m \x1b[3mitalic\x1b[0m \x1b[4munderlined\x1b[0m \x1b[9mstruck\x1b[0m \x1b[7mturned\x1b[0m \x1b[31mred\x1b[0m \x1b[32mgreen\x1b[0m \x1b[33myellow\x1b[0m \x1b[34mblue\x1b[0m \x1b[35mmagenta\x1b[0m \x1b[36mcyan\x1b[0m \x1b[37mwhite\x1b[0m \x1b[90mgray\x1b[0m")
  },
  box: () => line("┌──────────┬─────────┐", "│ \x1b[1mfile\x1b[0m     │  \x1b[1mlines\x1b[0m  │", "├──────────┼─────────┤", "│ queue.ts │     \x1b[32m142\x1b[0m │", "│ 日本語   │      \x1b[33m17\x1b[0m │", "│ 🎉 done  │       \x1b[31m3\x1b[0m │", "╰──────────┴─────────╯", "▁▂▃▄▅▆▇█ ░▒▓ █▉▊▋▌▍▎▏"),
  long: () => Array.from({ length: 400 }, (_, n) => line(`${n + 1}`.padStart(4) + "  a line of the log")).join(""),
}

/** One shell: what it wrote, who looks at it, and the line that is being typed. */
class Shell {
  constructor(payload, moved) {
    Object.assign(this, { threadId: payload.threadId, terminalId: payload.terminalId, cwd: payload.cwd ?? "/home/dev/lantern", cols: payload.cols ?? 80, rows: payload.rows ?? 24, moved })
    this.watchers = new Set()
    this.start()
  }

  start() {
    Object.assign(this, { status: "running", history: "", typed: "", busy: false, page: -1, exitCode: null })
    if (process.env.DEMO_SHELL) {
      this.child = spawn("script", ["-qfc", `stty cols ${this.cols} rows ${this.rows}; exec bash --norc`, "/dev/null"], { env: { ...process.env, TERM: "xterm-256color", PS1: "$ " } })
      this.child.stdout.on("data", (data) => this.say(data.toString()))
      this.child.on("exit", (code) => this.end(code ?? 0))
      return
    }
    this.say(PROMPT)
  }

  row() {
    const { threadId, terminalId, cwd, status, exitCode, busy } = this
    return { threadId, terminalId, cwd, worktreePath: null, status, pid: status === "running" ? 4711 : null, exitCode, exitSignal: null, hasRunningSubprocess: busy, label: busy ? "vite" : `Terminal ${terminalId.replace("term-", "")}`, updatedAt: new Date().toISOString() }
  }

  tell(type, value = {}) { this.watchers.forEach((say) => say({ type, threadId: this.threadId, terminalId: this.terminalId, ...value })) }

  say(data) {
    this.history = (this.history + data).slice(-200_000)
    this.tell("output", { data })
  }

  end(exitCode) {
    Object.assign(this, { status: "exited", exitCode, busy: false })
    this.tell("exited", { exitCode, exitSignal: null })
    this.moved(this)
  }

  snapshot() {
    const { history, cols, rows } = this
    return { ...this.row(), history, cols, rows }
  }

  write(data) {
    if (this.status !== "running") return
    if (this.child) return this.child.stdin.write(data)
    const plain = data.replace(/\x1b\[20[01]~/g, "")
    if (this.page >= 0) return this.turn(plain)
    if (/^\x1b/.test(plain)) return
    for (const letter of plain) this.type(letter)
  }

  /** A page of text over the whole screen, as `less` shows one. */
  turn(key) {
    const steps = { "\x1b[A": -1, "\x1bOA": -1, "\x1b[B": 1, "\x1bOB": 1, "\x1b[5~": -this.rows, "\x1b[6~": this.rows, " ": this.rows }
    if (key === "q") {
      this.page = -1
      return this.say(`\x1b[?1049l${PROMPT}`)
    }
    const by = key.match(/\x1b(\[|O)[AB]/g)?.reduce((sum, each) => sum + steps[each], 0) ?? steps[key] ?? 0
    this.page = Math.max(0, Math.min(PAGE.length - this.rows + 1, this.page + by))
    this.say(`\x1b[H\x1b[J${PAGE.slice(this.page, this.page + this.rows - 1).join("\r\n")}\r\n\x1b[7mREADME.md  ${Math.round((100 * this.page) / (PAGE.length - this.rows + 1))}%  q to leave\x1b[0m`)
  }

  type(letter) {
    if (letter === "\x03") {
      this.say(`^C\r\n${PROMPT}`)
      Object.assign(this, { typed: "", busy: false })
      return this.moved(this)
    }
    if (this.busy) return
    if (letter === "\x04" && this.typed === "") return this.end(0)
    if (letter === "\x7f") {
      if (this.typed !== "") this.say("\b \b")
      this.typed = this.typed.slice(0, -1)
      return
    }
    if (letter === "\r" || letter === "\n") return this.run()
    if (letter < " ") return
    this.typed += letter
    this.say(letter)
  }

  run() {
    const command = this.typed.trim()
    this.typed = ""
    this.say("\r\n")
    if (command.startsWith("exit")) return this.end(Number(command.slice(5)) || 0)
    if (command === "clear") return this.say(`\x1b[H\x1b[2J\x1b[3J${PROMPT}`)
    if (command === "less") {
      this.page = 0
      this.say("\x1b[?1049h")
      return this.turn("")
    }
    if (/\bdev$/.test(command)) {
      this.busy = true
      this.say(VITE)
      return this.moved(this)
    }
    if (command !== "") this.say(commands[command.replace(/^pnpm /, "")]?.() ?? line(`${command.split(" ")[0]}: command not found. Try \x1b[1mhelp\x1b[0m.`))
    this.say(PROMPT)
  }
}

const all = new Map()
const followers = new Set()
const nameOf = ({ threadId, terminalId }) => `${threadId}/${terminalId}`
const moved = (shell) => followers.forEach((say) => say({ type: "upsert", terminal: shell.row() }))

/** What the server can be asked of its terminals. */
export const terminals = {
  follow(say) {
    followers.add(say)
    say({ type: "snapshot", terminals: [...all.values()].map((shell) => shell.row()) })
    return () => followers.delete(say)
  },
  attach(payload, say) {
    const name = nameOf(payload)
    if (!all.has(name)) all.set(name, new Shell(payload, moved))
    const shell = all.get(name)
    if (shell.status !== "running" && payload.restartIfNotRunning && !payload.resume) shell.start()
    say({ type: "snapshot", snapshot: shell.snapshot() })
    shell.watchers.add(say)
    moved(shell)
    return () => shell.watchers.delete(say)
  },
  write(payload) { all.get(nameOf(payload))?.write(payload.data); return null },
  resize(payload) {
    const shell = all.get(nameOf(payload))
    if (shell === undefined) return null
    Object.assign(shell, { cols: payload.cols, rows: payload.rows })
    shell.tell("activity", { hasRunningSubprocess: shell.busy, label: shell.row().label, cols: payload.cols, rows: payload.rows })
    if (shell.page >= 0) shell.turn("")
    return null
  },
  close(payload) {
    const name = nameOf(payload)
    all.get(name)?.child?.kill()
    if (all.delete(name)) followers.forEach((say) => say({ type: "remove", threadId: payload.threadId, terminalId: payload.terminalId }))
    return null
  },
}
