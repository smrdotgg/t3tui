import { spawn } from "node:child_process"
import { pair } from "./api.ts"
import type { Server } from "./config.ts"
import { type Pairing, parsePairing } from "./link.ts"
import { openTunnel, validTarget } from "./tunnel.ts"

/** Whether an address only means something on the machine it came from. */
export function isLoopback(base: string): boolean {
  return /^https?:\/\/(?:127\.\d+\.\d+\.\d+|localhost|\[::1\]|0\.0\.0\.0)(?::\d+)?$/.test(base)
}

/** Pairs with a server only its own machine can reach, through that machine's SSH. */
export async function pairThroughTunnel(pairing: Pairing, target: string): Promise<Server> {
  const tunnel = await openTunnel(target, pairing.base)
  try {
    const server = await pair(tunnel.base, pairing.code, target)
    return { ...server, base: pairing.base }
  } finally {
    tunnel.stop()
  }
}

/**
 * Asks the T3 Code server a machine runs for a pairing link: with the `t3` that serves, when its
 * version is installed, since another version may not know how.
 */
const PAIR_SCRIPT = `
dir="\${T3CODE_HOME:-$HOME/.t3}"
state="$dir/userdata/server-runtime.json"
if [ ! -f "$state" ]; then echo "T3TUI no-server"; exit 0; fi
version=$(sed -n 's/.*"serverVersion"[: ]*"\\([^"]*\\)".*/\\1/p' "$state")
bin="$dir/runtime/versions/$version/t3"
if [ ! -x "$bin" ]; then
  PATH="$PATH:$HOME/.bun/bin:$HOME/.local/bin:$HOME/.npm-global/bin:/usr/local/bin:/opt/homebrew/bin"
  bin=$(command -v t3) || { echo "T3TUI no-command"; exit 0; }
fi
"$bin" pair --base-dir "$dir" --label t3tui 2>&1
`

function run(target: string, script: string): Promise<{ output: string; code: number }> {
  return new Promise((resolve, reject) => {
    const child = spawn(
      "ssh",
      ["-o", "BatchMode=yes", "-o", "ConnectTimeout=15", target, "sh", "-s"],
      { stdio: ["pipe", "pipe", "pipe"] },
    )
    let output = ""
    const timer = setTimeout(() => {
      child.kill()
      reject(new Error(`ssh ${target} did not finish in time.`))
    }, 60_000)
    const add = (chunk: unknown) => {
      output += String(chunk)
    }
    child.stdout?.on("data", add)
    child.stderr?.on("data", add)
    child.on("error", () => {
      clearTimeout(timer)
      reject(new Error("The ssh command was not found."))
    })
    child.on("close", (code) => {
      clearTimeout(timer)
      resolve({ output, code: code ?? 1 })
    })
    child.stdin?.write(script)
    child.stdin?.end()
  })
}

/** Pairs with the T3 Code server that runs on an SSH host, with no link to copy. */
export async function pairOverSsh(target: string): Promise<Server> {
  if (!validTarget(target)) {
    throw new Error(`"${target}" is not a pairing link or an SSH host.`)
  }
  const { output, code } = await run(target, PAIR_SCRIPT)
  if (output.includes("T3TUI no-server")) {
    throw new Error(`T3 Code is not running on ${target}, or keeps its data in another folder. Use a pairing link.`)
  }
  if (output.includes("T3TUI no-command")) {
    throw new Error(`The t3 command was not found on ${target}. Use a pairing link.`)
  }
  // The link that reaches the server on its own machine is the one a tunnel needs.
  let found: Pairing | null = null
  for (const match of output.matchAll(/https?:\/\/[^\s"']+#token=[^\s"']+/g)) {
    const pairing = parsePairing(match[0])
    if (pairing !== null && (found === null || isLoopback(pairing.base))) {
      found = pairing
    }
  }
  if (found === null) {
    const last = output.trim().split("\n").pop() ?? ""
    throw new Error(
      code === 255
        ? `ssh ${target} failed: ${last || "no reason given"}`
        : `${target} gave no pairing link. ${last}`,
    )
  }
  return found.base.startsWith("https://")
    ? await pair(found.base, found.code)
    : await pairThroughTunnel(found, target)
}
