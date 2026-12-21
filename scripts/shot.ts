// Draws the app with made-up threads to an SVG: node scripts/shot.ts <scene> <out.svg> [light]
import { writeFileSync } from "node:fs"
import { at, item, snapshot, start, threadRow, tick } from "../test/demo.ts"

const [scene = "thread", out = "docs/t3tui.svg", tone = "dark"] = process.argv.slice(2)
const light = tone === "light"
const [columns, rows] = scene === "small" ? [80, 24] : [124, 36]
const back = light ? "#fbfbfa" : "#16171b"
const fore = light ? "#2a2b30" : "#d9dbe1"
const palette = light
  ? ["#2a2b30", "#c0362c", "#3c7d2f", "#9a6700", "#2f62c4", "#a13d9b", "#1b7c83", "#d0d0ce", "#9a9ba1"]
  : ["#1d1f24", "#f07178", "#a5d06a", "#ecbe6a", "#7aa7f7", "#d58be0", "#6fd0d6", "#d9dbe1", "#5d616c"]

const threads = [
  threadRow("t1", "Read the port from the environment", { pinnedAt: at(50), status: "running", latestUserMessageAt: at(1), branch: "port-env" }),
  threadRow("t2", "Speed up checkout queries", { latestUserMessageAt: at(9), pendingRuntimeRequest: { kind: "command" }, branch: "fast-checkout" }),
  threadRow("t3", "Dark mode for receipts", { latestUserMessageAt: at(22), latestRunCompletedAt: at(14), lastVisitedAt: at(20) }),
  threadRow("t4", "Why does CI flake on Tuesdays?", { latestUserMessageAt: at(95), latestRunCompletedAt: at(90) }),
  threadRow("t5", "Upgrade to Node 24", { latestUserMessageAt: at(1500), latestRunCompletedAt: at(1490) }),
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
if (scene === "approve") {
  const ask = item("approval_request", { requestId: "q", requestKind: "command", prompt: "psql $DATABASE_URL -f migrations/0042_index_orders.sql", reason: "It adds the index the query needs.", options: [{ decision: "accept", label: "Allow once" }, { decision: "acceptForSession", label: "Allow for this session" }, { decision: "decline", label: "Decline" }] })
  t.stream(snapshot("t1", [...items, ask], { ...more, runtimeRequests: [{ id: "q", status: "pending" }] }))
} else if (scene === "palette") {
  t.screen.press("ctrl+k")
} else if (scene === "draft") {
  t.screen.press("ctrl+n")
  t.screen.type("/")
} else if (scene === "write") {
  const bytes = Buffer.concat([Buffer.from("\x89PNG\r\n", "latin1"), Buffer.alloc(180_000)])
  t.log.clip = { files: [{ name: "image.png", mime: "image/png", image: true, bytes }], text: "", problem: "" }
  t.screen.press("ctrl+v")
  await tick()
  t.screen.press("ctrl+v")
  await tick()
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
    t.screen.type("shop-api")
  } else if (scene === "browse-places") {
    t.screen.press("ctrl+u")
  }
  await tick()
} else if (scene === "connect") {
  t.app.askServer("")
}
t.screen.settle()

const W = 8.4
const H = 18
const PAD = 14
const color = (value: unknown, other: string): string =>
  typeof value === "string" && value.startsWith("#") ? value : typeof value === "number" ? (palette[value] ?? other) : other
const escape = (value: string) => value.replaceAll("&", "&amp;").replaceAll("<", "&lt;")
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
    if (cell.text.trim() !== "") {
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
