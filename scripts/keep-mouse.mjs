// Runs a program in the terminal it is started from, and keeps its requests for the mouse to itself, as
// older versions of Windows do: node scripts/keep-mouse.mjs <program>. For scripts/try-mouse.ps1.
import pty from "node-pty"

const size = () => ({ cols: process.stdout.columns, rows: process.stdout.rows })
const inner = pty.spawn(process.argv[2], [], { name: "xterm-256color", ...size(), env: process.env, cwd: process.cwd() })
inner.onData((data) => process.stdout.write(data.replace(/\x1b\[\?(1000|1002|1003|1006)[hl]/g, "")))
inner.onExit(() => process.exit(0))
process.stdin.setRawMode(true)
process.stdin.on("data", (data) => inner.write(data.toString()))
process.stdout.on("resize", () => inner.resize(size().cols, size().rows))
