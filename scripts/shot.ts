// Draws the app with made-up threads to an SVG: node scripts/shot.ts <scene> <out.svg> [light]
import { readFileSync, writeFileSync } from "node:fs"
import { at, item, limited, mouse, snapshot, start, threadRow, tick, usageOf } from "../test/demo.ts"
import { Updates } from "../src/update.ts"

const [scene = "thread", out = "docs/t3tui.svg", tone = "dark"] = process.argv.slice(2)
const light = tone === "light"
const wide = scene === "aside" || scene === "terminal" || scene === "agent"
const sized = process.env["SIZE"]?.split("x").map(Number) ?? []
const [columns, rows] = sized.length === 2 ? [sized[0] ?? 0, sized[1] ?? 0] : scene === "small" ? [80, 24] : wide ? [150, 44] : [124, 36]
const back = light ? "#fbfbfa" : "#16171b"
const fore = light ? "#2a2b30" : "#d9dbe1"
const palette = light
  ? ["#2a2b30", "#c0362c", "#3c7d2f", "#9a6700", "#2f62c4", "#a13d9b", "#1b7c83", "#d0d0ce", "#9a9ba1", "#d8564b", "#58993f", "#f2c14b"]
  : ["#1d1f24", "#f07178", "#a5d06a", "#ecbe6a", "#7aa7f7", "#d58be0", "#6fd0d6", "#d9dbe1", "#5d616c", "#ff8b92", "#b9e07f", "#ffd37f"]

const threads = [
  threadRow("t1", "Read the port from the environment", { pinnedAt: at(50), status: "running", latestUserMessageAt: at(1), branch: "port-env" }),
  threadRow("t2", "Speed up checkout queries", { latestUserMessageAt: at(9), pendingRuntimeRequest: { kind: "command" }, branch: "fast-checkout" }),
  threadRow("t3", "Dark mode for receipts", { latestUserMessageAt: at(22), latestRunCompletedAt: at(14), lastVisitedAt: at(20) }),
  threadRow("t4", "Why does CI flake on Tuesdays?", { latestUserMessageAt: at(95), latestRunCompletedAt: at(90) }),
  threadRow("t5", "Upgrade to Node 24", { latestUserMessageAt: at(1500), latestRunCompletedAt: at(1490) }),
  threadRow("s1", "Is 3000 taken on CI?", { lineage: { sideChat: true, parentThreadId: "t1" }, latestUserMessageAt: at(8), latestRunCompletedAt: at(7) }),
  threadRow("t10", "Move sessions to Redis", { pendingBackgroundTasks: [{ taskId: "a", kind: "subagent" }, { taskId: "b", kind: "subagent" }], latestUserMessageAt: at(12) }),
  threadRow("t8", "Retry failed webhooks", { status: "running", latestUserMessageAt: at(6), branch: "webhooks" }),
  threadRow("t9", "Trim the Docker image", { status: "running", latestUserMessageAt: at(18), branch: "docker" }),
  threadRow("t6", "Old thing", { settledOverride: "settled" }),
  threadRow("t7", "Older thing", { settledOverride: "settled" }),
]
const t = start(columns, rows, { threads, colors: "truecolor" })
t.app.openThread("t1")
const items = [
  item("user_message", { text: "The server always listens on 3000. Read the port from the environment, and keep 3000 as the default.", createdBy: "user" }),
  item("reasoning", { text: "The port is set in src/server.ts. I should check the tests too.", streaming: false }),
  item("dynamic_tool", { toolName: "Read", title: "Read", input: { file_path: "/home/dev/shop/src/server.ts" } }),
  item("file_search", { pattern: "listen\\(", results: [{ fileName: "src/server.ts", line: 12 }, { fileName: "test/server.test.ts", line: 8 }] }),
  item("file_change", { fileName: "/home/dev/shop/src/server.ts", additions: 2, deletions: 1 }),
  item("command_execution", { input: "npm test", output: "ok", exitCode: 0, startedAt: at(1.2), completedAt: at(1) }),
  item("assistant_message", { text: "The port now comes from `PORT`, and **3000 stays the default**:\n\n```ts\nconst port = Number(process.env.PORT ?? 3000)\nserver.listen(port)\n```\n\n- The tests pass a port of their own, so they can run side by side\n- A value that is not a number stops the server with a clear message" }),
  item("user_message", { text: "Add it to the README as well", createdBy: "user", runId: "r2" }),
  item("command_execution", { input: "rg -n 3000 README.md docs", runId: "r2", status: "running", completedAt: null }),
]
const runs = [
  { id: "r1", status: "completed", startedAt: at(3), completedAt: at(1) },
  { id: "r2", status: "running", startedAt: at(0.3) },
]
const more = {
  thread: threads[0],
  runs,
  providerThreads: [{ contextUsage: { usedTokens: 48_000, maxTokens: 200_000 } }],
}
t.stream(snapshot("t1", items, more))
const hex = back.slice(1)
t.screen.input(`\x1b]11;rgb:${hex.slice(0, 2)}/${hex.slice(2, 4)}/${hex.slice(4, 6)}\x1b\\`)
t.session["config"]({ type: "providerStatuses", payload: { providers: limited() } })
t.session["events"].changed()
if (scene === "approve") {
  const ask = item("approval_request", { requestId: "q", requestKind: "command", prompt: "psql $DATABASE_URL -f migrations/0042_index_orders.sql", reason: "It adds the index the query needs.", options: [{ decision: "accept", label: "Allow once" }, { decision: "acceptForSession", label: "Allow for this session" }, { decision: "decline", label: "Decline" }] })
  t.stream(snapshot("t1", [...items, ask], { ...more, runtimeRequests: [{ id: "q", status: "pending" }] }))
} else if (wide || scene === "over") {
  const agent = (id: string, title: string, status: string, started: number, ended: number) => ({ id, title, status, runId: "r2", childThreadId: `c-${id}`, origin: "app_owned", startedAt: at(started), completedAt: ended < 0 ? null : at(ended), updatedAt: at(Math.max(0, ended)) })
  const subagents = [
    agent("a", "Check the deploy scripts for 3000", "running", 1.2, -1),
    agent("b", "Review the port change", "running", 0.6, -1),
    agent("c", "Find every use of the port", "completed", 9, 6),
    agent("d", "Run the tests on Node 22", "failed", 14, 11),
    agent("e", "Compare with the staging config", "completed", 30, 25),
  ]
  const steps = [["Read the port from PORT", "completed"], ["Keep 3000 as the default", "completed"], ["Say so in the README", "running"], ["Check the deploy scripts", "pending"]]
  const plans = [{ id: "pl", kind: "todo_list", status: "active", runId: "r2", steps: steps.map(([text, status], index) => ({ id: String(index), text, status })) }]
  const command = (id: string, input: string, minutes: number) => item("command_execution", { id, input, status: "completed", runId: "r1", startedAt: at(minutes), completedAt: at(minutes) })
  items.splice(1, 0, command("bg1", "npm run test:e2e", 3), command("bg2", "npm run dev", 12))
  const providerThreads = [
    {
      id: "pt",
      pendingBackgroundTasks: [
        { taskId: "b1", kind: "command", description: "Run the end-to-end tests", command: "npm run test:e2e", itemId: "bg1", awaited: true },
        { taskId: "b2", kind: "command", description: "Dev server", command: "npm run dev", itemId: "bg2" },
      ],
    },
  ]
  t.stream(snapshot("t1", items, { ...more, subagents, plans, providerThreads, runs: [{ ...runs[0], ordinal: 1 }, { ...runs[1], ordinal: 2 }] }))
  const project = { id: "p1", title: "shop", workspaceRoot: "/home/dev/shop", scripts: [{ name: "Dev server", command: "npm run dev" }, { name: "Seed the database", command: "npm run db:seed" }] }
  t.shell({ kind: "project.updated", project })
  if (scene === "over") {
    t.screen.press("ctrl+r")
  }
  t.watched("git", { _tag: "snapshot", local: { isRepo: true, refName: "port-env", hasPrimaryRemote: true, hasWorkingTreeChanges: true, workingTree: { fileCount: 3, insertions: 18, deletions: 4 } }, remote: { hasUpstream: true, aheadCount: 2, behindCount: 0, aheadOfDefaultCount: 2, pr: { number: 142, title: "Read the port from the environment", url: "https://github.com/x/y/pull/142", state: "open" } } })
  const terminal = (terminalId: string, label: string, hasRunningSubprocess: boolean) => ({ threadId: "t1", terminalId, label, hasRunningSubprocess, status: "running" })
  t.watched("terminals", { type: "snapshot", terminals: [terminal("term-1", "npm", true), terminal("term-2", "term-2", false)] })
  t.watched("servers", { servers: [{ port: 3000, processName: "node", pid: 1, url: "http://localhost:3000", terminal: { threadId: "t1" } }] })
  if (scene === "aside") {
    t.screen.press("ctrl+r")
    t.screen.press("down")
    t.screen.press("down")
  } else if (scene === "agent") {
    t.app.openThread("s1")
    t.stream(snapshot("s1", [item("user_message", { text: "Is 3000 taken on CI?", createdBy: "user" }), item("assistant_message", { text: "No. The CI job starts nothing else, so **3000 is free** there." })], { thread: threads.find((row) => row["id"] === "s1") }))
  } else if (scene === "terminal") {
    t.app.openTerminal("term-1")
    t.watched("terminal", { type: "snapshot", snapshot: { status: "running", history: "" } })
    t.watched("terminal", { type: "output", data: "\x1b[1;32mdev@devbox\x1b[0m:\x1b[1;34m~/shop\x1b[0m$ npm run dev\r\n\r\n> shop@2.4.0 dev\r\n> tsx watch src/server.ts\r\n\r\n\x1b[36m[server]\x1b[0m listening on \x1b[4mhttp://localhost:3000\x1b[0m\r\n\x1b[90m12:04:11\x1b[0m GET  /            \x1b[32m200\x1b[0m 14ms\r\n\x1b[90m12:04:11\x1b[0m GET  /app.css     \x1b[32m200\x1b[0m 2ms\r\n\x1b[90m12:04:19\x1b[0m POST /checkout    \x1b[33m409\x1b[0m 31ms\r\n\x1b[90m12:04:26\x1b[0m POST /checkout    \x1b[32m201\x1b[0m 58ms\r\n" })
  }
} else if (scene === "palette") {
  t.screen.press("ctrl+k")
} else if (scene === "draft") {
  t.screen.press("ctrl+n")
  t.screen.type("/")
} else if (scene === "write") {
  // The images to paste, by their paths.
  for (const path of (process.env["IMAGES"] ?? "").split(",").filter((path) => path !== "")) {
    t.log.clip = { files: [{ name: "image.png", mime: "image/png", image: true, bytes: readFileSync(path) }], text: "", problem: "" }
    t.screen.press("ctrl+v")
    await tick(300)
  }
  t.app.pressSidebar("section:working")
  t.screen.type("The second one is after the change. Match its spacing.")
  t.app.editor.select(4, 14)
} else if (scene.startsWith("browse")) {
  const names = ["blog", "cookbook", "dotfiles", "invoices", "photos", "playground", "scripts", "shop", "shop-admin", "shop-mobile", "spike-search", "talks", "weather", "website"]
  t.session.disk = { "/home/dev": [".config", "Downloads", "code"], "/home/dev/code": names, "/home/dev/code/shop-admin": ["src", "test"] }
  t.session.repositoriesAt = ["blog", "dotfiles", "shop-admin", "shop-mobile", "website"].map((name) => `/home/dev/code/${name}`)
  t.session.shell.apply({ kind: "snapshot", snapshot: { projects: [{ id: "p1", title: "shop", workspaceRoot: "/home/dev/code/shop" }], threads } })
  t.app.addProject()
  t.screen.settle()
  await tick()
  if (scene === "browse-type") {
    t.screen.type("sho")
  } else if (scene === "browse-in") {
    t.screen.type("admin")
    t.screen.press("enter")
  } else if (scene === "browse-new") {
    t.screen.press("alt+n")
    t.screen.type("shop-api")
  } else if (scene === "browse-places") {
    t.screen.press("ctrl+u")
  }
  await tick()
} else if (scene.startsWith("usage")) {
  t.session.answer = (tag, payload) => (tag === "server.getUsageSummary" ? usageOf(payload) : {})
  if (scene !== "usage-button") {
    t.screen.press("alt+s")
    await tick()
    const keys: { [name: string]: string[] } = { "usage-tokens": ["t"], "usage-limits": ["l"], "usage-day": ["1", "b"], "usage-week": ["2", "b", "left", "left"], "usage-quarter": ["4"], "usage-pick": ["left", "left", "left", "left"] }
    for (const key of keys[scene] ?? []) {
      t.screen.press(key)
      await tick()
    }
  }
} else if (scene === "select" || scene === "menu") {
  t.stream(snapshot("t1", items.slice(0, -1), { ...more, runs: [runs[0], { id: "r2", status: "completed", startedAt: at(0.3), completedAt: at(0.1) }] }))
  t.app.pressSidebar("section:working")
  t.screen.settle()
  const lines = t.screen.screen()
  const cell = (value: string): [number, number] => {
    const y = lines.findIndex((line) => line.includes(value))
    return [(lines[y] ?? "").indexOf(value), y]
  }
  const [x, y] = cell("Read the port from the environment, and")
  mouse(t, 0, x, y)
  mouse(t, 32, x + 33, y)
  mouse(t, 0, x + 33, y, true)
  if (scene === "menu") {
    mouse(t, 2, x + 14, y)
    t.screen.press("down")
  }
} else if (scene === "no-mouse") {
  t.app.noMouse = "terminal"
} else if (scene === "settings") {
  t.app.pickSettings()
} else if (scene === "thread-menu") {
  const lines = t.screen.screen()
  const y = lines.findIndex((line) => line.includes("Why does CI"))
  mouse(t, 2, 12, y)
  t.screen.press("down")
} else if (scene === "rename" || scene === "carry" || scene === "restart" || scene === "shell") {
  t.app.pressSidebar("section:working")
  t.screen.settle()
  const row = (value: string) => t.screen.screen().findIndex((line) => line.slice(0, 34).includes(value))
  if (scene === "rename") {
    t.app.rename("t3")
  } else if (scene === "carry") {
    const y = row("Why does CI")
    mouse(t, 0, 10, y)
    for (let to = y - 1; to >= y - 4; to--) {
      mouse(t, 32, 10, to)
      t.screen.settle()
    }
  } else if (scene === "restart") {
    const updates = new Updates("", () => false, () => {})
    updates.released = "99.0.0"
    updates.installed = process.env["AVAILABLE"] === undefined ? "99.0.0" : updates.installed
    t.app.updates = updates
    t.screen.frame.redraw()
  } else {
    t.screen.type("!npm test -- --watch")
  }
} else if (scene === "sent-image") {
  const path = process.env["IMAGES"] ?? ""
  t.session.images = readFileSync(path)
  t.session.answers.set("assets.createUrl", { relativeUrl: "/x" })
  t.stream(snapshot("t1", [item("user_message", { text: "Make the header look like this.", createdBy: "user", attachments: [{ type: "image", id: "a", name: "sunset.png" }] }), ...items.slice(1, -2)], more))
  await tick(200)
} else if (scene === "connect") {
  t.app.askServer("")
}
t.screen.settle()
// What the mouse is over, by some of its text.
const over = process.env["HOVER"] ?? ""
if (over !== "") {
  const lines = t.screen.screen()
  const y = lines.findIndex((line) => line.includes(over))
  mouse(t, 35, (lines[y] ?? "").indexOf(over), y)
  // Long enough for it to say what it does.
  await tick(700)
  t.screen.settle()
}

const W = 8.4
const H = 18
const PAD = 14
const color = (value: unknown, other: string): string =>
  typeof value === "string" && value.startsWith("#") ? value : typeof value === "number" ? (palette[value] ?? other) : other
const escape = (value: string) => value.replaceAll("&", "&amp;").replaceAll("<", "&lt;")
/** The part of a cell a block element fills: its left, top, width and height. */
function blockOf(value: string): [number, number, number, number] | null {
  const up = "▁▂▃▄▅▆▇█".indexOf(value)
  const right = "▏▎▍▌▋▊▉".indexOf(value)
  if (value.length !== 1) {
    return null
  }
  if (up >= 0) {
    return [0, 1 - (up + 1) / 8, 1, (up + 1) / 8]
  }
  return right >= 0 ? [0, 0, (right + 1) / 8, 1] : value === "▀" ? [0, 0, 1, 0.5] : value === "▔" ? [0, 0, 1, 0.06] : null
}
const parts: string[] = []
for (let y = 0; y < rows; y++) {
  for (let x = 0; x < columns; x++) {
    const cell = t.screen.cell(x, y)
    let fg = color(cell.fg, fore)
    let bg = color(cell.bg, back)
    if (cell.inverse) {
      ;[fg, bg] = [bg, fg]
    }
    const left = (PAD + x * W).toFixed(1)
    if (bg !== back) {
      parts.push(`<rect x="${left}" y="${PAD + y * H}" width="${W + 0.4}" height="${H + 0.4}" fill="${bg}"/>`)
    }
    // Blocks fill their cell to its edges, as terminals draw them.
    const block = blockOf(cell.text)
    if (block !== null) {
      const [bx, by, bw, bh] = block
      parts.push(`<rect x="${(PAD + (x + bx) * W).toFixed(1)}" y="${(PAD + (y + by) * H).toFixed(1)}" width="${(bw * W + (bw === 1 ? 0.4 : 0)).toFixed(1)}" height="${(bh * H + (by + bh === 1 ? 0.4 : 0)).toFixed(1)}" fill="${fg}"${cell.dim ? ' opacity=".58"' : ""}/>`)
    } else if (cell.text.trim() !== "") {
      const extra = `${cell.bold ? ' font-weight="700"' : ""}${cell.dim ? ' opacity=".58"' : ""}${cell.italic ? ' font-style="italic"' : ""}`
      parts.push(`<text x="${left}" y="${PAD + y * H + 13.4}" fill="${fg}"${extra}>${escape(cell.text)}</text>`)
    }
  }
}
const cursor = t.screen.frame.cursor
if (cursor !== null) {
  parts.push(`<rect x="${(PAD + cursor.x * W).toFixed(1)}" y="${PAD + cursor.y * H + 1}" width="${W}" height="${H - 2}" fill="${fore}" opacity=".55"/>`)
}
const width = Math.ceil(columns * W + PAD * 2)
const height = rows * H + PAD * 2
writeFileSync(
  out,
  `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" font-family="ui-monospace,SFMono-Regular,Menlo,Consolas,'DejaVu Sans Mono',monospace" font-size="14"><rect width="100%" height="100%" rx="10" fill="${back}"/>${parts.join("")}</svg>\n`,
)
process.exit(0)
