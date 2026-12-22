import { type ChildProcess, spawn } from "node:child_process"
import { connect, createServer } from "node:net"

export interface Tunnel {
  /** The local address the server answers at. */
  base: string
  stop: () => void
  /** Whether ssh still runs. */
  alive: () => boolean
}

function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const probe = createServer()
    probe.on("error", reject)
    probe.listen(0, "127.0.0.1", () => {
      const address = probe.address()
      const port = typeof address === "object" && address !== null ? address.port : 0
      probe.close(() => resolve(port))
    })
  })
}

function answers(port: number): Promise<boolean> {
  return new Promise((resolve) => {
    const socket = connect(port, "127.0.0.1")
    socket.on("connect", () => {
      socket.destroy()
      resolve(true)
    })
    socket.on("error", () => {
      socket.destroy()
      resolve(false)
    })
  })
}

/** An SSH target that ssh cannot read as an option. */
export function validTarget(target: string): boolean {
  return /^[A-Za-z0-9_][A-Za-z0-9_.@:%+-]*$/.test(target)
}

/** Forwards a local port to `base` as `target` sees it, with the user's own ssh and its config. */
export async function openTunnel(target: string, base: string): Promise<Tunnel> {
  if (!validTarget(target)) {
    throw new Error(`"${target}" is not an SSH host.`)
  }
  const match = /^http:\/\/(.+?)(?::(\d+))?$/.exec(base)
  if (match === null) {
    throw new Error("Only http:// servers can be reached through SSH.")
  }
  const port = await freePort()
  const forward = `127.0.0.1:${port}:${match[1] ?? "127.0.0.1"}:${match[2] ?? "80"}`
  const child: ChildProcess = spawn(
    "ssh",
    [
      "-N",
      "-L",
      forward,
      "-o",
      "ExitOnForwardFailure=yes",
      "-o",
      "ServerAliveInterval=15",
      "-o",
      "BatchMode=yes",
      target,
    ],
    { stdio: ["ignore", "ignore", "pipe"] },
  )
  let problem = ""
  let ended = false
  child.stderr?.on("data", (chunk) => {
    problem = `${problem}${String(chunk)}`.slice(-400)
  })
  child.on("error", () => {
    ended = true
    problem = "The ssh command was not found."
  })
  child.on("exit", () => {
    ended = true
  })
  const until = Date.now() + 20_000
  while (Date.now() < until) {
    if (ended) {
      throw new Error(`ssh ${target} stopped: ${problem.trim() || "no reason given"}`)
    }
    if (await answers(port)) {
      return {
        base: `http://127.0.0.1:${port}`,
        stop: () => {
          if (!ended) {
            child.kill()
          }
        },
        alive: () => !ended,
      }
    }
    await new Promise<void>((resolve) => setTimeout(resolve, 150))
  }
  child.kill()
  throw new Error(`ssh ${target} did not connect in time.`)
}
