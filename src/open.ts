import { spawn } from "node:child_process"
import { existsSync } from "node:fs"
import { delimiter, join } from "node:path"
import type { Route } from "./session.ts"

interface EditorKind {
  id: string
  name: string
  /** Its command, to tell whether this machine has it. */
  command: string
  /** Its folder in /Applications. */
  app: string
  /** What its links to a folder on another machine start with, or "" when it has none. */
  scheme: string
}

const VS_CODE: EditorKind = { id: "vscode", name: "VS Code", command: "code", app: "Visual Studio Code", scheme: "vscode" }

const EDITORS: EditorKind[] = [
  VS_CODE,
  { id: "cursor", name: "Cursor", command: "cursor", app: "Cursor", scheme: "cursor" },
  { id: "vscode-insiders", name: "VS Code Insiders", command: "code-insiders", app: "Visual Studio Code - Insiders", scheme: "vscode-insiders" },
  { id: "vscodium", name: "VSCodium", command: "codium", app: "VSCodium", scheme: "vscodium" },
  { id: "zed", name: "Zed", command: "zed", app: "Zed", scheme: "zed" },
]

/** JetBrains' editors, by the code its Toolbox knows them by. */
const JETBRAINS: { [id: string]: string } = {
  idea: "IU", pycharm: "PY", webstorm: "WS", goland: "GO", rustrover: "RR", clion: "CL", phpstorm: "PS", rubymine: "RM", rider: "RD",
  datagrip: "DB", dataspell: "DS", aqua: "QA",
}

/** The names of the other editors. Those not from JetBrains only the server's own machine can start. */
const OTHERS: { [id: string]: string } = {
  trae: "Trae", kiro: "Kiro", antigravity: "Antigravity", idea: "IntelliJ IDEA", aqua: "Aqua", clion: "CLion", datagrip: "DataGrip",
  dataspell: "DataSpell", goland: "GoLand", phpstorm: "PhpStorm", pycharm: "PyCharm", rider: "Rider", rubymine: "RubyMine",
  rustrover: "RustRover", webstorm: "WebStorm", "file-manager": "File Manager", devin: "Devin",
}

export function editorName(id: string): string {
  return EDITORS.find((editor) => editor.id === id)?.name ?? OTHERS[id] ?? id
}

function installed(editor: EditorKind): boolean {
  if (process.platform === "darwin" && existsSync(`/Applications/${editor.app}.app`)) {
    return true
  }
  const ends = process.platform === "win32" ? [".cmd", ".exe"] : [""]
  return (process.env.PATH ?? "").split(delimiter).some((folder) => folder !== "" && ends.some((end) => existsSync(join(folder, editor.command + end))))
}

/** The editors to offer for a folder on another machine: those found here, and then the rest. */
export function remoteEditors(): { id: string; found: boolean }[] {
  const all = EDITORS.map((editor) => ({ id: editor.id, found: installed(editor) }))
  const others = Object.keys(JETBRAINS).map((id) => ({ id, found: false }))
  return [...all.filter((editor) => editor.found), ...all.filter((editor) => !editor.found), ...others]
}

export function isJetBrains(id: string): boolean {
  return JETBRAINS[id] !== undefined
}

/** `you@server` as its two parts. */
export function routeOf(target: string): Route {
  const at = target.lastIndexOf("@")
  return at < 0 ? { host: target, user: "" } : { host: target.slice(at + 1), user: target.slice(0, at) }
}

/** A link that opens a folder on another machine in an editor on this one, over SSH. With a `place`, as ":3:1", it opens a file. */
export function remoteUrl(id: string, route: Route, path: string, place = ""): string {
  const product = JETBRAINS[id]
  if (product !== undefined) {
    const parts: string[][] = [["h", route.host], ["launchIde", "true"], ["ideHint", product], ["projectHint", path.replaceAll("\\", "/")]]
    if (route.user !== "") {
      parts.push(["u", route.user])
    }
    return `jetbrains://gateway/ssh/environment?${parts.map((part) => part.map(encodeURIComponent).join("=")).join("&")}`
  }
  const editor = EDITORS.find((item) => item.id === id) ?? VS_CODE
  const posix = path.replaceAll("\\", "/")
  const rooted = posix.startsWith("/") ? posix : `/${posix}`
  const encoded = (value: string) => value.split("/").map(encodeURIComponent).join("/")
  if (editor.id === "zed") {
    const user = route.user === "" ? "" : `${encodeURIComponent(route.user)}@`
    return `zed://ssh/${user}${encodeURIComponent(route.host)}${encoded(rooted.replace(/^\/[Cc]:(?=\/)/, ""))}`
  }
  const plain = route.user === "" ? route.host : `${route.user}@${route.host}`
  // Remote-SSH splits on "+", and takes a name with one in it only like this.
  const target = plain.includes("+")
    ? Buffer.from(JSON.stringify({ hostName: route.host, ...(route.user === "" ? {} : { user: route.user }) })).toString("hex")
    : plain
  return `${editor.scheme}://vscode-remote/ssh-remote+${encodeURIComponent(target)}${encoded(rooted)}${place === "" ? "?windowId=_blank" : place}`
}

/** Whether links opened here would open on the person's own screen. */
export function hasScreen(): boolean {
  if ((process.env.SSH_CONNECTION ?? "") !== "" || (process.env.SSH_TTY ?? "") !== "") {
    return false
  }
  if (process.platform === "linux" && !inWsl()) {
    return (process.env.DISPLAY ?? "") !== "" || (process.env.WAYLAND_DISPLAY ?? "") !== ""
  }
  return true
}

function inWsl(): boolean {
  return (process.env.WSL_DISTRO_NAME ?? "") !== ""
}

/** The command that opens a link the way a click on it would. */
export function opener(url: string): { command: string; args: string[] } {
  if (process.platform === "win32") {
    // Not `start`, for which cmd would read the link's & and % as its own.
    return { command: "rundll32.exe", args: ["url.dll,FileProtocolHandler", url] }
  }
  if (process.platform === "darwin") {
    return { command: "open", args: [url] }
  }
  return inWsl()
    ? { command: "/mnt/c/Windows/System32/rundll32.exe", args: ["url.dll,FileProtocolHandler", url] }
    : { command: "xdg-open", args: [url] }
}

/** A file on this machine, as what opens it knows it: Windows opens those of WSL, by a path of its own. */
export function openable(path: string): string {
  return inWsl() ? `\\\\wsl.localhost\\${process.env.WSL_DISTRO_NAME ?? ""}${path.replaceAll("/", "\\")}` : path
}

/** Opens a link or a file on this machine. False when nothing here can. */
export function openUrl(url: string): Promise<boolean> {
  if (!hasScreen()) {
    return Promise.resolve(false)
  }
  const { command, args } = opener(url)
  return new Promise((resolve) => {
    const child = spawn(command, args, { stdio: "ignore", detached: process.platform !== "win32" })
    child.on("error", () => resolve(false))
    child.on("exit", (code) => resolve(code === 0 || process.platform === "win32" || inWsl()))
    // Some openers stay for as long as what they opened.
    setTimeout(() => resolve(true), 3_000).unref()
    child.unref()
  })
}
