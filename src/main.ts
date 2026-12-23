import { spawn, spawnSync } from "node:child_process"
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { dirname, join } from "node:path"
import { colorDepthOf, type Frame, runApp } from "tui"
import { ApiError, messageOf, pair } from "./api.ts"
import { App } from "./app.ts"
import { clearShelf } from "./clipboard.ts"
import { type Config, configDir, findServer, loadConfig, rememberServer, saveConfig, type Server } from "./config.ts"
import { own } from "./console.ts"
import { oneLine } from "./format.ts"
import { isObj, type Obj, parse, str } from "./json.ts"
import { parsePairing } from "./link.ts"
import { SPIN_MS, theme } from "./look.ts"
import { watchMouse } from "./mouse.ts"
import { isLoopback, pairOverSsh, pairThroughTunnel } from "./remote.ts"
import { Session } from "./session.ts"
import { addApp, isInstalled, openWindow, refreshApp, removeApp } from "./shortcut.ts"
import { uninstall } from "./uninstall.ts"
import { during, FILES, hasUpdate, INSTALLER, installer, TRIED, Updates } from "./update.ts"
import { VERSION } from "./version.ts"
import { draw } from "./view.ts"

const HELP = `t3tui ${VERSION}, a terminal client for T3 Code

Usage
  t3tui                     Open the server used last
  t3tui <server>            Open a saved server by name or address
  t3tui ssh <host>          Pair with the T3 Code server on an SSH host, and open it
  t3tui <link>              Pair with a link from \`t3 pair\`, and open it
  t3tui <link> --ssh <host> Reach the link's server through SSH
  t3tui threads             Print the threads on the server used last
  t3tui servers             List saved servers
  t3tui forget <server>     Remove a saved server
  t3tui update              Install the newest version
  t3tui uninstall           Remove t3tui, and keep its servers and settings
  t3tui uninstall --all     Remove those too
  t3tui app                 Add an app that opens t3tui in a window of its own
  t3tui app desktop         The same, with an icon on the desktop
  t3tui app remove          Remove that app

Options
  --no-mouse                Leave the mouse to the terminal
  --version, --help

Servers and their access tokens are saved in ${configDir()}
`

function fail(message: string): never {
  process.stderr.write(`t3tui: ${message}\n`)
  if (process.env.T3TUI_WINDOW === "1" && process.stdin.isTTY === true) {
    // The app's window closes with t3tui.
    process.stderr.write("\nPress enter to close.")
    try {
      readSync(0, new Uint8Array(1))
    } catch {}
  }
  process.exit(1)
}

async function update(): Promise<never> {
  const windows = process.platform === "win32"
  // Asked for at once with whether there is a newer version: there mostly is when somebody asks.
  const script = installer(INSTALLER, FILES).catch((error: unknown) => messageOf(error))
  const both = Promise.all([TRIED === "" ? hasUpdate() : Promise.resolve(true), script])
  const [has, text] = process.stdout.isTTY === true ? await during("Looking for a newer version", both, (part) => process.stdout.write(part)) : await both
  if (!has) {
    process.stdout.write(`t3tui ${VERSION} is the newest version.\n`)
    process.exit(0)
  }
  if (!text.startsWith("#")) {
    fail(`Could not get the installer: ${text}`)
  }
  // Over this copy, wherever it was installed. Set here and inherited, since the native build
  // spreads process.env to nothing.
  process.env.T3TUI_INSTALL = dirname(process.execPath)
  if (!windows) {
    process.exit(spawnSync("sh", ["-c", text], { stdio: "inherit" }).status ?? 1)
  }
  // From a file, since it is long for a command, and read from there, since Windows may be set to run no script files.
  const folder = mkdtempSync(join(tmpdir(), "t3tui-"))
  const path = join(folder, "install.ps1")
  writeFileSync(path, text)
  const done = spawnSync("powershell", ["-NoProfile", "-ExecutionPolicy", "Bypass", "-Command", `iex ([IO.File]::ReadAllText('${path.replaceAll("'", "''")}'))`], { stdio: "inherit" })
  rmSync(folder, { recursive: true, force: true })
  process.exit(done.status ?? 1)
}

function desktopApp(what: string): void {
  const program = process.execPath
  if (!isInstalled(program)) {
    fail("Only an installed t3tui can be added as an app.")
  }
  if (what === "remove") {
    process.stdout.write(`${removeApp(program)}\n`)
  } else if (what === "refresh") {
    // For the installers, which run it after every update.
    const said = refreshApp(program)
    if (said !== "") {
      process.stdout.write(`${said}\n`)
    }
  } else if (what === "" || what === "desktop") {
    process.stdout.write(`${addApp(program, what === "desktop")}\n`)
  } else {
    fail(`"${what}" is not something t3tui app does. See t3tui --help.`)
  }
}

const STATES: { [key: string]: string } = {
  approval: "needs approval",
  input: "has a question",
  working: "working",
  waiting: "waiting",
  failed: "failed",
  done: "done",
  idle: "",
}

/** Prints the threads in the sidebar's order, a line each, with tabs between the fields. */
function printThreads(server: Server): Promise<number> {
  return new Promise((resolve) => {
    let ended = false
    const end = (code: number) => {
      if (!ended) {
        ended = true
        session.stop()
        resolve(code)
      }
    }
    const session: Session = new Session(server, {
      row: () => {},
      changed: () => {
        if (ended) {
          return
        }
        if (session.phase === "blocked" || session.phase === "offline") {
          process.stderr.write(`t3tui: ${session.problem}\n`)
          end(1)
        } else if (session.shell.ready) {
          const now = Date.now()
          for (const section of ["pinned", "active"] as const) {
            for (const row of session.shell.section(section, now)) {
              const project = session.shell.projects.get(row.projectId)?.title ?? ""
              process.stdout.write(`${oneLine(row.title)}\t${oneLine(project)}\t${STATES[row.attention()] ?? ""}\n`)
            }
          }
          end(0)
        }
      },
    })
    session.start()
  })
}

/** What a t3tui ends with to be started again, by the one that started it. */
const AGAIN = 75
/** Given to a t3tui that takes over from another one, with the file that says where that left off. */
const RESUME = "--resume"

/** Starts the t3tui that is installed now, in this one's place and terminal, for as long as it is asked to. */
function startAgain(program: string, file: string, mouse: boolean): never {
  // No program can turn into another one here, so this one waits for it.
  let status: number | null = AGAIN
  while (status === AGAIN) {
    status = spawnSync(program, [RESUME, file, ...(mouse ? [] : ["--no-mouse"])], { stdio: "inherit" }).status
  }
  if (status !== 0 && existsSync(file)) {
    fail(`The new version did not start. What you had written is in ${file}`)
  }
  process.exit(status ?? 1)
}

/** What the t3tui before this one had open, or null. */
function leftOff(file: string): Obj | null {
  if (!existsSync(file)) {
    return null
  }
  const left = parse(readFileSync(file, "utf8"))
  rmSync(file, { force: true })
  return isObj(left) ? left : null
}

/** `resumed` is the file of the t3tui that started this one and waits for it, or "". */
function open(config: Config, server: Server | null, mouse: boolean, resumed: string, left: Obj | null): void {
  const program = process.execPath
  let frameNow: Frame | null = null
  let stopping = false
  const close = () => {
    stopping = true
    app.session?.stop()
    app.aside.stop()
    app.point("default")
    clearShelf()
  }
  const app = new App(
    config,
    {
      redraw: () => running.redraw(),
      quit: () => {
        if (!stopping) {
          close()
          process.stdout.write("\x1b]0;\x07")
          running.exit(0)
        }
      },
      ...(isInstalled(program)
        ? {
            restart: (left: Obj) => {
              if (stopping) {
                return
              }
              // It has messages in it, so only its owner can read it.
              mkdirSync(configDir(), { recursive: true, mode: 0o700 })
              const file = resumed || join(configDir(), `resume-${process.pid}-${Date.now()}.json`)
              writeFileSync(file, JSON.stringify(left), { mode: 0o600 })
              close()
              if (resumed !== "") {
                running.exit(AGAIN)
              } else {
                running.stop()
                startAgain(program, file, mouse)
              }
            },
          }
        : {}),
      terminal: (sequence) => {
        process.stdout.write(sequence)
      },
      copy: (value) => {
        frameNow?.copy(value)
        if (process.platform === "darwin") {
          // Terminal.app does not let an app set the clipboard.
          const child = spawn("pbcopy", [], { stdio: ["pipe", "ignore", "ignore"] })
          child.on("error", () => {})
          child.stdin?.end(value)
        }
      },
      openSession: (target, events) => new Session(target, events),
      ...(process.platform === "win32" && isInstalled(process.execPath) ? { window: () => openWindow(process.execPath) } : {}),
    },
    mouse,
  )
  const running = runApp({
    view: (frame) => {
      frameNow = frame
      draw(app, frame)
    },
    theme,
    // Windows' terminals show every color, and do not say so.
    colors: (process.env.NO_COLOR ?? "") === "" && (process.platform === "win32" || (process.env.WT_SESSION ?? "") !== "") ? "truecolor" : colorDepthOf(process.env),
    mouse: true,
    ...(own.input && own.output ? { input: own.input, output: own.output } : {}),
    onFocusChange: (focused) => app.setFocused(focused),
  })
  setInterval(() => {
    if (app.animated()) {
      running.redraw()
    }
  }, SPIN_MS)
  // The ages in the sidebar.
  setInterval(() => {
    app.usage.keepFresh(Date.now())
    running.redraw()
  }, 30_000)
  setInterval(() => {
    if (app.usage.due(Date.now())) {
      running.redraw()
    }
  }, 1000)
  if (isInstalled(program)) {
    const updates = new Updates(program, () => config.autoUpdate, () => running.redraw())
    app.updates = updates
    void updates.ask()
    setInterval(() => void updates.ask(), 60 * 60_000)
    setInterval(() => void updates.look(), 10_000)
  }
  if (mouse) {
    watchMouse(
      () => app.heard,
      (why) => {
        app.noMouse = why
        running.redraw()
      },
    )
  }
  app.start(server)
  if (left !== null) {
    app.resume(left)
  }
}

function lastServer(config: Config): Server | null {
  return config.servers.find((item) => item.id === config.last) ?? config.servers[0] ?? null
}

async function main(): Promise<void> {
  const words: string[] = []
  let ssh = ""
  let mouse = true
  let all = false
  let resumed = ""
  const args = process.argv.slice(2)
  for (let index = 0; index < args.length; index++) {
    const arg = args[index] ?? ""
    if (arg === "--help" || arg === "-h" || arg === "help") {
      process.stdout.write(HELP)
      return
    }
    if (arg === "--version" || arg === "-v") {
      process.stdout.write(`${VERSION}\n`)
      return
    }
    if (arg === "--no-mouse") {
      mouse = false
    } else if (arg === RESUME) {
      resumed = args[++index] ?? ""
    } else if (arg === "--all" && words[0] === "uninstall") {
      all = true
    } else if (arg === "--ssh") {
      ssh = args[++index] ?? ""
      if (ssh === "") {
        fail("--ssh needs a host.")
      }
    } else if (arg.startsWith("-")) {
      fail(`Unknown option ${arg}. See t3tui --help.`)
    } else {
      words.push(arg)
    }
  }
  const config = loadConfig()
  const command = words[0] ?? ""
  if (command === "update") {
    await update()
  }
  if (command === "uninstall") {
    if (!isInstalled(process.execPath)) {
      fail("Only an installed t3tui can be uninstalled.")
    }
    if (words.length > 1) {
      fail(`"${words[1] ?? ""}" is not something t3tui uninstall takes. See t3tui --help.`)
    }
    process.stdout.write(`${uninstall(process.execPath, all)}\n`)
    return
  }
  if (command === "app") {
    desktopApp(words[1] ?? "")
    return
  }
  if (command === "servers") {
    for (const server of config.servers) {
      const through = server.ssh === "" ? "" : `  through ${server.ssh}`
      process.stdout.write(`${server.id === config.last ? "* " : "  "}${server.name}  ${server.base}${through}\n`)
    }
    if (config.servers.length === 0) {
      process.stdout.write("No servers yet. Run t3tui to add one.\n")
    }
    return
  }
  if (command === "threads") {
    const last = lastServer(config)
    if (last === null) {
      fail("No servers yet. Run t3tui to add one.")
    }
    process.exit(await printThreads(last))
  }
  if (command === "forget") {
    const server = findServer(config, words.slice(1).join(" "))
    if (server === null) {
      fail("There is no saved server by that name. See t3tui servers.")
    }
    config.servers = config.servers.filter((item) => item.id !== server.id)
    saveConfig(config)
    process.stdout.write(`Forgot ${server.name}. Its access can also be revoked in T3 Code's connection settings.\n`)
    return
  }

  let server: Server | null = null
  const wanted = command === "pair" ? words.slice(1).join(" ") : words.join(" ")
  if (command === "ssh") {
    const target = words[1] ?? ""
    if (target === "") {
      fail("Which host? Run t3tui ssh you@server.")
    }
    server = config.servers.find((item) => item.ssh === target && item.expiresAt > Date.now()) ?? null
    if (server === null) {
      process.stderr.write(`Pairing with T3 Code on ${target}\n`)
      server = await pairOverSsh(target)
      rememberServer(config, server)
    }
  } else if (wanted !== "") {
    server = findServer(config, wanted)
    if (server === null) {
      const pairing = parsePairing(wanted)
      if (pairing === null || pairing.code === "") {
        fail(`"${wanted}" is not a saved server or a pairing link. See t3tui --help.`)
      }
      if (ssh === "" && isLoopback(pairing.base)) {
        try {
          server = await pair(pairing.base, pairing.code)
        } catch (error) {
          fail(`${messageOf(error)}\nThat link only works on the server itself. From another machine, add --ssh you@server.`)
        }
      } else {
        server = ssh === "" ? await pair(pairing.base, pairing.code) : await pairThroughTunnel(pairing, ssh)
      }
      rememberServer(config, server)
    }
  } else {
    server = lastServer(config)
  }
  if (process.stdin.isTTY !== true || process.stdout.isTTY !== true) {
    fail("t3tui needs a terminal.")
  }
  const left = resumed === "" ? null : leftOff(resumed)
  open(config, findServer(config, str(left, "server")) ?? server, mouse, resumed, left)
}

main().catch((error: unknown) => {
  fail(error instanceof ApiError ? error.message : messageOf(error))
})
