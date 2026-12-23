import { chmodSync, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs"
import { homedir } from "node:os"
import { join } from "node:path"
import { get, isObj, list, num, type Obj, parse, str } from "./json.ts"

/** A paired server. `ssh` is the host its port is forwarded through, when it isn't reachable. */
export interface Server {
  id: string
  name: string
  base: string
  token: string
  expiresAt: number
  ssh: string
  /** The SSH host an editor uses to open the server's folders, when a person had to say. */
  route: string
}

/** The columns of the sidebar until a person drags its divider. */
export const SIDEBAR = 34
/** The same for the panel at the right. */
export const ASIDE = 38

export interface Config {
  servers: Server[]
  /** The id of the server used last. */
  last: string
  /** The model picked last, for new threads: a T3 `ModelSelection`. */
  model: Obj | null
  sidebar: boolean
  /** How wide it is, with its divider. */
  sidebarColumns: number
  /** Whether the panel at the right shows, where there is room for it. */
  aside: boolean
  /** How wide it is, with its divider. */
  asideColumns: number
  /** Whether the agent's steps between two messages are one row. */
  fold: boolean
  /** Whether chosen text has its buttons above it. */
  popup: boolean
  /** Whether a button says what it does, and its shortcut, where the mouse rests on it. */
  tips: boolean
  /** Whether t3tui says so when the mouse does not reach it. */
  mouseNotice: boolean
  /** Whether t3tui installs newer versions by itself. */
  autoUpdate: boolean
  /** The editor that opened a folder last. */
  editor: string
  /** The sidebar's folded sections that were left open. */
  open: string[]
  /** What the usage view showed last, as `cost:30:model`. */
  usage: string
}

export function configDir(): string {
  const own = process.env.T3TUI_HOME
  if (own !== undefined && own !== "") {
    return own
  }
  if (process.platform === "win32") {
    return join(process.env.APPDATA ?? join(homedir(), "AppData", "Roaming"), "t3tui")
  }
  const xdg = process.env.XDG_CONFIG_HOME
  return join(xdg !== undefined && xdg !== "" ? xdg : join(homedir(), ".config"), "t3tui")
}

export function loadConfig(): Config {
  const file = join(configDir(), "config.json")
  const raw = existsSync(file) ? parse(readFileSync(file, "utf8")) : null
  const servers: Server[] = []
  for (const item of list(raw, "servers")) {
    const base = str(item, "base")
    const token = str(item, "token")
    if (base !== "" && token !== "") {
      servers.push({
        id: str(item, "id"),
        name: str(item, "name") || base,
        base,
        token,
        expiresAt: num(item, "expiresAt"),
        ssh: str(item, "ssh"),
        route: str(item, "route"),
      })
    }
  }
  const model = get(raw, "model")
  const open: string[] = []
  for (const name of list(raw, "open")) {
    if (typeof name === "string") {
      open.push(name)
    }
  }
  return {
    servers,
    last: str(raw, "last"),
    model: isObj(model) ? model : null,
    sidebar: get(raw, "sidebar") !== false,
    sidebarColumns: num(raw, "sidebarColumns") || SIDEBAR,
    aside: get(raw, "aside") !== false,
    asideColumns: num(raw, "asideColumns") || ASIDE,
    fold: get(raw, "fold") !== false,
    popup: get(raw, "popup") !== false,
    tips: get(raw, "tips") !== false,
    mouseNotice: get(raw, "mouseNotice") !== false,
    autoUpdate: get(raw, "autoUpdate") !== false,
    editor: str(raw, "editor"),
    open,
    usage: str(raw, "usage"),
  }
}

/** Writes the config so only its owner can read it: it holds access tokens. */
export function saveConfig(config: Config): void {
  const dir = configDir()
  mkdirSync(dir, { recursive: true, mode: 0o700 })
  const file = join(dir, "config.json")
  const next = `${file}.${process.pid}.tmp`
  writeFileSync(next, `${JSON.stringify(config, null, 2)}\n`, { mode: 0o600 })
  if (process.platform !== "win32") {
    chmodSync(next, 0o600)
  }
  renameSync(next, file)
}

/** Adds a server, or replaces the one saved for the same environment. */
export function rememberServer(config: Config, server: Server): void {
  const known = config.servers.find((item) => item.id === server.id)
  server.route ||= known?.route ?? ""
  config.servers = config.servers.filter((item) => item.id !== server.id)
  config.servers.push(server)
  config.last = server.id
  saveConfig(config)
}

export function findServer(config: Config, name: string): Server | null {
  const wanted = name.toLowerCase()
  for (const server of config.servers) {
    if (
      server.id === name ||
      server.name.toLowerCase() === wanted ||
      server.base === wanted ||
      server.base.replace(/^https?:\/\//, "") === wanted
    ) {
      return server
    }
  }
  return null
}
