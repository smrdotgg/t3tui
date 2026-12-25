// What the stand-in server of demo.mjs knows: made-up projects, threads, and what was said in them.

// Counted from when the server started, so that the list and the thread agree however long it runs.
const began = Date.now()
export const at = (minutes) => new Date(began - minutes * 60_000).toISOString()

const effort = (standard, ...ids) => ({
  id: "effort", label: "Reasoning", type: "select",
  options: ids.map((id) => ({ id, label: id === "xhigh" ? "Extra High" : id[0].toUpperCase() + id.slice(1), ...(id === standard ? { isDefault: true } : {}) })),
})

export const providers = () => [
  {
    instanceId: "claude", displayName: "Claude", driver: "claudeAgent", enabled: true, installed: true, version: "2.4.1", status: "ready",
    slashCommands: [{ name: "review", description: "Review the changes on this branch" }, { name: "init", description: "Write a guide to this project" }, { name: "security-review", description: "Look for holes in the changes" }],
    skills: [{ name: "tidy", description: "Tidy up what the last turn left behind", enabled: true }, { name: "release-notes", description: "Turn merged pull requests into notes", enabled: true }],
    models: [
      { slug: "claude-opus-5-6", name: "Claude Opus 5.6", isDefault: true, capabilities: { optionDescriptors: [effort("high", "low", "medium", "high", "xhigh", "max")] } },
      { slug: "claude-sonnet-5-6", name: "Claude Sonnet 5.6", capabilities: { optionDescriptors: [effort("high", "low", "medium", "high")] } },
      { slug: "claude-haiku-5-5", name: "Claude Haiku 5.5", capabilities: {} },
    ],
    auth: { status: "authenticated", label: "Claude Max 20x", email: "dev@example.com" },
    usageLimits: { checkedAt: at(2), windows: [
      { id: "five_hour", kind: "session", label: "Session (5 hours)", usedPercent: 64, resetsAt: at(-173), windowDurationMins: 300 },
      { id: "seven_day", kind: "weekly", label: "Weekly, all models", usedPercent: 41, resetsAt: at(-4640), windowDurationMins: 10080 },
    ] },
  },
  {
    instanceId: "codex", displayName: "Codex", driver: "codex", enabled: true, installed: true, version: "0.98.0", status: "ready", slashCommands: [], skills: [],
    models: [
      { slug: "gpt-6.1-codex", name: "GPT-6.1 Codex", isDefault: true, capabilities: { optionDescriptors: [effort("medium", "low", "medium", "high", "xhigh")] } },
      { slug: "gpt-6.1-mini", name: "GPT-6.1 Mini", capabilities: { optionDescriptors: [effort("medium", "low", "medium", "high")] } },
    ],
    auth: { status: "authenticated", label: "ChatGPT Pro", email: "dev@example.com" },
    usageLimits: { checkedAt: at(2), windows: [
      { id: "primary", kind: "session", label: "5 hours", usedPercent: 12, resetsAt: at(-41), windowDurationMins: 300 },
      { id: "secondary", kind: "weekly", label: "Weekly", usedPercent: 93, resetsAt: at(-1260), windowDurationMins: 10080 },
    ] },
  },
  {
    instanceId: "opencode", displayName: "OpenCode", driver: "opencode", enabled: true, installed: true, version: "1.9.3", status: "ready", slashCommands: [], skills: [],
    models: [{ slug: "google/gemini-4-pro", name: "Gemini 4 Pro", subProvider: "Google", capabilities: {} }, { slug: "zai/glm-6", name: "GLM-6", subProvider: "Z.ai", capabilities: {} }],
    auth: { status: "authenticated" },
  },
  {
    instanceId: "cursor", displayName: "Cursor", driver: "cursor", enabled: true, installed: true, version: "2026.12.2", status: "error", slashCommands: [], skills: [], models: [],
    message: "Cursor is not signed in. Run `cursor-agent login` on the server.", auth: { status: "unauthenticated" },
  },
  { instanceId: "grok", displayName: "Grok", driver: "grok", enabled: false, installed: false, version: null, status: "disabled", slashCommands: [], skills: [], models: [], auth: { status: "unknown" } },
]

export const projects = [
  { id: "lantern", title: "lantern", workspaceRoot: "/home/dev/lantern", scripts: [{ id: "dev", name: "Dev server", command: "pnpm dev", icon: "play" }, { id: "test", name: "Tests", command: "pnpm test", icon: "test" }] },
  { id: "harbor", title: "harbor-api", workspaceRoot: "/home/dev/harbor-api", scripts: [] },
  { id: "fieldkit", title: "fieldkit", workspaceRoot: "/home/dev/fieldkit", scripts: [] },
  { id: "atlas", title: "atlas-maps", workspaceRoot: "/home/dev/atlas-maps", scripts: [] },
]

const OPUS = { instanceId: "claude", model: "claude-opus-5-6" }
const SONNET = { instanceId: "claude", model: "claude-sonnet-5-6" }
const CODEX = { instanceId: "codex", model: "gpt-6.1-codex", options: [{ id: "effort", value: "high" }] }
const GEMINI = { instanceId: "opencode", model: "google/gemini-4-pro" }

function row(id, projectId, title, minutes, more = {}) {
  return {
    id, projectId, title, status: "completed", activityRunStatus: null, branch: null, worktreePath: null, modelSelection: OPUS,
    runtimeMode: "full-access", interactionMode: "default", lineage: { relationshipToParent: null }, pendingRuntimeRequest: null,
    createdAt: at(minutes + 30), latestUserMessageAt: at(minutes + 4), latestRunCompletedAt: at(minutes), lastVisitedAt: at(Math.max(0, minutes - 1)),
    archivedAt: null, deletedAt: null, settledOverride: null, settledAt: null, snoozedUntil: null, pinnedAt: null, pullRequests: [], ...more,
  }
}

const running = (minutes, more = {}) => ({ status: "running", activityRunStatus: "running", latestUserMessageAt: at(minutes), latestRunCompletedAt: null, lastVisitedAt: at(0), ...more })
const asking = (kind) => ({ pendingRuntimeRequest: { id: `ask-${kind}`, kind }, ...running(6) })
const pull = (number, title, state = "open") => ({ number, title, state, url: `https://github.com/example/lantern/pull/${number}` })

export const threads = () => [
  row("sync", "lantern", "Offline sync drops the last edit", 1, { branch: "fix/offline-sync", worktreePath: "/home/dev/.t3/worktrees/lantern/fix-offline-sync", ...running(3) }),
  row("tokens", "harbor", "Rotate refresh tokens", 4, { branch: "refresh-rotation", modelSelection: CODEX, ...running(11) }),
  row("migrate", "harbor", "Run the session table migration", 6, { branch: "sessions-v2", modelSelection: CODEX, runtimeMode: "approval-required", ...asking("command") }),
  row("palette", "fieldkit", "Pick a scale for the grays", 9, { branch: "gray-scale", ...asking("user_input") }),
  row("tiles", "atlas", "Cache map tiles on disk", 14, { branch: "tile-cache", interactionMode: "plan", modelSelection: SONNET, latestProposedPlan: { id: "p" }, hasActionableProposedPlan: true, lastVisitedAt: at(20) }),
  row("search", "lantern", "Make search forgive typos", 22, { branch: "fuzzy-search", lastVisitedAt: at(40), pullRequests: [pull(212, "Make search forgive typos")] }),
  row("flaky", "harbor", "Find out why the upload test is flaky", 48, { status: "failed", activityRunStatus: "failed", modelSelection: CODEX, branch: "main", lastVisitedAt: at(60) }),
  row("tour", "lantern", "A tour of everything a thread can hold", 70, { branch: "main", pinnedAt: at(300), pinOrderKey: "a0" }),
  row("dates", "fieldkit", "Date picker: weeks start on Monday", 130, { branch: "date-picker", pullRequests: [pull(88, "Weeks start on Monday", "merged")] }),
  row("export", "lantern", "Export a note as PDF", 260, { branch: "main", modelSelection: GEMINI }),
  row("later", "atlas", "Upgrade the renderer", 900, { snoozedUntil: at(-60 * 20) }),
  row("logs", "harbor", "Structured logs for the worker", 1500, { settledOverride: "settled", settledAt: at(1400) }),
  row("icons", "fieldkit", "Replace the icon font", 2900, { settledOverride: "settled", settledAt: at(2800) }),
  row("fonts", "fieldkit", "Self-host the fonts", 4400, { settledOverride: "settled", settledAt: at(4300) }),
  row("probe", "lantern", "Read how the queue is flushed", 2, { ...running(2), lineage: { parentThreadId: "sync", relationshipToParent: "subagent" }, modelSelection: SONNET }),
]

let ordinal = 0
export function item(type, more = {}) {
  ordinal++
  return { id: `item-${ordinal}`, type, ordinal, runId: "r1", status: "completed", title: null, startedAt: at(5), completedAt: at(5), ...more }
}
const user = (text, more = {}) => item("user_message", { text, createdBy: "user", attachments: [], ...more })
const said = (text, more = {}) => item("assistant_message", { text, streaming: false, ...more })
const command = (input, output, more = {}) => item("command_execution", { input, output, exitCode: 0, ...more })
const search = (pattern, ...results) => item("file_search", { pattern, results: results.map(([fileName, line, preview]) => ({ fileName, line, preview })) })
const edit = (fileName, diffStr) => item("file_change", {
  fileName, diffStr,
  additions: diffStr.split("\n").filter((line) => /^\+(?!\+\+)/.test(line)).length,
  deletions: diffStr.split("\n").filter((line) => /^-(?!--)/.test(line)).length,
})

const QUEUE_DIFF = `--- a/src/sync/queue.ts
+++ b/src/sync/queue.ts
@@ -18,14 +18,21 @@ export class EditQueue {
   private readonly held = new Map<NoteId, Edit[]>()
   private timer: Timer | null = null
 
-  flush(): void {
-    this.timer = null
-    for (const [note, edits] of this.held) {
-      void this.send(note, edits)
-    }
-    this.held.clear()
+  /** Sends what is held. An edit made while this waits stays for the next time. */
+  async flush(): Promise<void> {
+    this.timer = null
+    const taken = [...this.held]
+    this.held.clear()
+    for (const [note, edits] of taken) {
+      const sent = await this.send(note, edits)
+      if (!sent) {
+        // Put back in front, so that later edits still come after.
+        this.held.set(note, [...edits, ...(this.held.get(note) ?? [])])
+      }
+    }
   }
 
   private schedule(): void {
`

const TEST_DIFF = `--- a/src/sync/queue.test.ts
+++ b/src/sync/queue.test.ts
@@ -40,3 +40,16 @@ test("sends edits in order", async () => {
   expect(server.edits).toEqual(["a", "b"])
 })
+
+test("keeps an edit that was made while sending", async () => {
+  const server = new SlowServer()
+  const queue = new EditQueue(server)
+  queue.add("n1", "first")
+  const flushing = queue.flush()
+  queue.add("n1", "second")
+  await flushing
+  await queue.flush()
+  expect(server.edits).toEqual(["first", "second"])
+})
`

const syncItems = () => [
  user("When I type while the app is reconnecting, the last thing I wrote is gone after it syncs. It happens about one time in five. Find out why and fix it."),
  item("reasoning", { text: "**Looking at how edits are queued**\n\nThe queue holds edits by note and flushes on reconnect.", streaming: false }),
  said("I'll start with the queue that holds edits while the app is offline."),
  search("flush", ["/home/dev/lantern/src/sync/queue.ts", 21, "flush(): void {"], ["/home/dev/lantern/src/sync/socket.ts", 88, "this.queue.flush()"], ["/home/dev/lantern/src/app/status.tsx", 31, "onRetry={() => queue.flush()}"]),
  item("dynamic_tool", { toolName: "Read", title: "Read", input: { file_path: "/home/dev/lantern/src/sync/queue.ts" }, output: "export class EditQueue {\n  …\n}" }),
  item("dynamic_tool", { toolName: "Read", title: "Read", input: { file_path: "/home/dev/lantern/src/sync/socket.ts" }, output: "…" }),
  said("Found it. `flush` sends every held edit **without waiting**, and then clears the queue. An edit that arrives between the two is thrown away with the ones that were sent:\n\n```ts\nfor (const [note, edits] of this.held) {\n  void this.send(note, edits)\n}\nthis.held.clear() // also drops what came in meanwhile\n```\n\nI'll take the edits out first, and put them back if sending fails."),
  edit("/home/dev/lantern/src/sync/queue.ts", QUEUE_DIFF),
  edit("/home/dev/lantern/src/sync/queue.test.ts", TEST_DIFF),
  item("subagent", { title: "Read how the queue is flushed", prompt: "Find every caller of flush() and say whether it waits.", status: "running", startedAt: at(2), completedAt: null, childThreadId: "probe", progress: "Reading src/app/status.tsx" }),
  command("pnpm vitest run src/sync --reporter=dot", " ✓ src/sync/queue.test.ts (9 tests) 214ms\n", { status: "running", completedAt: null, exitCode: null, description: "Run the sync tests", startedAt: at(0.3) }),
]

const tourItems = () => [
  user("Show me one of everything, so that I can see how it looks."),
  said(`# A heading of the first size

Text with **bold**, *italic*, ~~struck~~, \`inline code\` and [a link](https://example.com/docs). It goes on for long enough to take more than one line in the window, so that the space between lines can be seen as well.

## The second size

- A first point
- A second one, with \`code\` in it
  - One that is further in
  - And another
- [x] Something done
- [ ] Something that is not

### The third size

1. First this
2. Then that
3. And at last the other

> A quotation, which is said by somebody else and is set apart from the rest.

| Endpoint | Calls | Slowest | Share |
|:--|--:|--:|:-:|
| \`GET /notes\` | 18,204 | 212 ms | 61% |
| \`POST /notes\` | 6,410 | 380 ms | 22% |
| \`GET /search\` | 5,072 | 1.4 s | 17% |

\`\`\`ts
/** Sends what is held. */
export async function flush(queue: Queue, limit = 50): Promise<number> {
  const taken = queue.take(limit)
  for (const edit of taken) {
    await send(\`/notes/\${edit.note}\`, edit) // one after the other
  }
  return taken.length
}
\`\`\`

---

That is all the Markdown there is.`),
  user("And now some work, please.", { runId: "r2", attachments: [{ id: "shot", name: "window.png", type: "image" }, { id: "log", name: "server.log", type: "file" }] }),
  item("reasoning", { runId: "r2", text: "**Planning the work**\n\nI should first look at the files, then change one, and run the tests.", streaming: false }),
  item("todo_list", { runId: "r2", steps: [{ text: "Read the settings", status: "completed" }, { text: "Change the port", status: "completed" }, { text: "Run the tests", status: "running" }, { text: "Write it down", status: "pending" }] }),
  command("rg -n \"PORT\" src | head -20", "src/config.ts:4:export const PORT = 3000\nsrc/server.ts:11:  listen(PORT)", { runId: "r2", description: "Look for the port", startedAt: at(66), completedAt: at(65.9) }),
  item("web_search", { runId: "r2", patterns: ["node read port from environment"], results: [{ title: "Environment variables", url: "https://nodejs.org/api/process.html" }, { title: "The twelve-factor app", url: "https://12factor.net/config" }] }),
  { ...edit("/home/dev/lantern/src/config.ts", "--- a/src/config.ts\n+++ b/src/config.ts\n@@ -1,5 +1,6 @@\n import { env } from \"node:process\"\n \n-export const PORT = 3000\n+/** What is asked for in the environment, or 3000. */\n+export const PORT = Number(env.PORT ?? 3000)\n export const HOST = \"127.0.0.1\"\n \n"), runId: "r2" },
  command("pnpm test", "src/config.test.ts\n  ✗ falls back to 3000\n    expected NaN to be 3000\n\n1 failed, 41 passed", { runId: "r2", exitCode: 1, startedAt: at(65), completedAt: at(64.6), status: "failed" }),
  said("One test failed: an empty `PORT` becomes `NaN`. I'll take care of that too.", { runId: "r2" }),
  { ...edit("/home/dev/lantern/src/config.ts", "--- a/src/config.ts\n+++ b/src/config.ts\n@@ -3,2 +3,2 @@\n-export const PORT = Number(env.PORT ?? 3000)\n+export const PORT = Number(env.PORT || 3000)\n"), runId: "r2" },
  command("pnpm test", "42 passed", { runId: "r2", startedAt: at(64), completedAt: at(63.7) }),
  item("approval_request", { runId: "r2", requestId: "old-1", prompt: "git push origin main", requestKind: "command" }),
  item("user_input_request", { runId: "r2", requestId: "old-2", questions: [{ id: "port", question: "Which port should it use when none is set?" }] }),
  item("compaction", { runId: "r2", beforeTokenCount: 182_000, afterTokenCount: 24_000 }),
  item("system_notice", { runId: "r2", level: "warning", message: "The connection to the model was lost for a moment." }),
  item("notification", { runId: "r2", outcome: "completed", summary: "The background build finished." }),
  item("dynamic_tool", { runId: "r2", toolName: "mcp__issues__create_issue", title: null, input: { title: "Document PORT", labels: ["docs"] }, output: { content: [{ type: "text", text: "Created #219" }] } }),
  item("subagent", { runId: "r2", title: "Check the docs for the old port", prompt: "Look through docs/ for 3000.", childThreadId: "probe", result: "Two pages still name it: setup.md and deploy.md." }),
  item("error", { runId: "r2", status: "failed", failure: { message: "The model took too long to answer." }, retry: { attempt: 1 } }),
  said("The port now comes from the environment, and 3000 is used when there is none.\n\n- `src/config.ts` reads `PORT`\n- An empty value counts as none ✅\n- Checked with names in other scripts: 日本語, 한국어, 中文 🎉", { runId: "r2" }),
  item("checkpoint", { runId: "r2", files: [{ path: "src/config.ts", additions: 2, deletions: 1 }, { path: "src/config.test.ts", additions: 14, deletions: 0 }, { path: "docs/setup.md", additions: 3, deletions: 3 }] }),
]

const PLAN = `## Keep map tiles on disk

Tiles are fetched again each time the map opens. A cache on disk makes the second visit instant, and lets the map work offline.

1. Add \`TileCache\` with \`get\`, \`put\` and \`trim\`
2. Look there first in \`TileLayer.load\`
3. Drop the oldest tiles above **200 MB**

### Not part of this

- Vector tiles, which have their own store`

const longItems = () => {
  const out = []
  for (let turn = 1; turn <= 60; turn++) {
    const runId = `r${turn}`
    out.push(user(`Step ${turn}: make the search a little better at \`case ${turn}\`.`, { runId }))
    out.push(command(`rg -n "case ${turn}" src`, `src/search/fuzzy.ts:${turn * 3}: case ${turn}`, { runId }))
    out.push(edit("/home/dev/lantern/src/search/fuzzy.ts", `@@ -${turn},2 +${turn},3 @@\n const a = ${turn}\n-const b = a\n+const b = a + 1\n+const c = b\n`))
    out[out.length - 1].runId = runId
    out.push(said(`Done with step ${turn}. The search now also finds words with **${turn} letters swapped**:\n\n\`\`\`ts\nexport const distance${turn} = (a: string, b: string) => a.length - b.length\n\`\`\`\n\nThe tests pass.`, { runId }))
  }
  return out
}

const run = (id, status, from, to, more = {}) => ({ id, status, startedAt: at(from), completedAt: to === null ? null : at(to), ...more })
const limitsUsed = (usedTokens) => [{ id: "pt", contextUsage: { usedTokens, maxTokens: 200_000 } }]

/** What a thread holds, by its id. */
export function contents(id) {
  if (id === "sync") {
    return {
      items: syncItems(), runs: [run("r1", "running", 3, null)], providerThreads: limitsUsed(48_200),
      subagents: [{ id: "a1", title: "Read how the queue is flushed", prompt: "Find every caller of flush().", status: "running", childThreadId: "probe", runId: "r1", model: "claude-sonnet-5-6", progress: "Reading src/app/status.tsx", startedAt: at(2), completedAt: null, origin: "provider_native" }],
      plans: [{ id: "pl", kind: "todo_list", runId: "r1", status: "active", steps: [{ text: "Find where edits get lost", status: "completed" }, { text: "Take edits out before sending", status: "completed" }, { text: "Test an edit made while sending", status: "running" }, { text: "Look at the other callers", status: "pending" }] }],
    }
  }
  if (id === "tour") {
    return {
      items: tourItems(), runs: [run("r1", "completed", 80, 78), run("r2", "completed", 68, 62)], providerThreads: limitsUsed(131_000),
      runtimeRequests: [{ id: "old-1", status: "resolved", decision: "accept" }, { id: "old-2", status: "resolved", answers: { port: "3000, as before" } }],
      checkpoints: [{ id: "c1", runId: "r2", appRunOrdinal: 2, scopeId: "s", status: "ready" }],
    }
  }
  if (id === "migrate") {
    return {
      items: [
        user("Run the migration that adds `device_id` to the session table, on the staging database."),
        said("The migration adds a column and fills it for the rows that are there. I looked at the plan first: it locks the table for less than a second."),
        command("psql \"$STAGING\" -c '\\d sessions'", " id | uuid\n user_id | uuid\n expires_at | timestamptz"),
        item("approval_request", { requestId: "ask-command", status: "running", completedAt: null, requestKind: "command", prompt: "psql \"$STAGING\" -f migrations/0042_session_device.sql" }),
      ],
      runs: [run("r1", "running", 6, null)], runtimeRequests: [{ id: "ask-command", status: "pending" }], providerThreads: limitsUsed(21_000),
    }
  }
  if (id === "palette") {
    return {
      items: [
        user("The grays look a bit dead. Can you pick a better scale?"),
        said("I compared the grays in the app with three scales. They differ in how warm they are, and that is a matter of taste, so I'd rather ask."),
        item("user_input_request", { requestId: "ask-user_input", status: "running", completedAt: null, questions: [
          { id: "scale", header: "Scale", question: "Which grays should the app use?", options: [{ label: "Neutral", description: "No tint at all, as it is now" }, { label: "Slate", description: "A little blue, which goes with the accent color" }, { label: "Stone", description: "A little warm, softer on a bright screen" }] },
          { id: "where", header: "Where", question: "Where should it change first?", multiSelect: true, options: [{ label: "Backgrounds" }, { label: "Borders" }, { label: "Text" }] },
        ] }),
      ],
      runs: [run("r1", "running", 6, null)], runtimeRequests: [{ id: "ask-user_input", status: "pending" }], providerThreads: limitsUsed(12_000),
    }
  }
  if (id === "tiles") {
    return { items: [user("The map loads its tiles again every time. Plan a cache on disk."), said("I read how tiles are loaded today. Here is what I would do."), item("proposed_plan", { markdown: PLAN })], runs: [run("r1", "completed", 18, 14)], providerThreads: limitsUsed(33_000) }
  }
  if (id === "flaky") {
    return {
      items: [user("`uploads.test.ts` fails about once a day on CI. Why?"), said("I'll run it a few hundred times to catch it."), command("for i in $(seq 200); do pnpm vitest run uploads || break; done", "…\nError: listen EADDRINUSE 127.0.0.1:4010", { status: "failed", exitCode: 1 }), item("error", { status: "failed", failure: { message: "You have hit your weekly limit. It starts again on Thursday at 09:00." } })],
      runs: [run("r1", "failed", 52, 48)], providerThreads: limitsUsed(64_000),
    }
  }
  if (id === "search") {
    const items = longItems()
    return { items, runs: Array.from({ length: 60 }, (_, index) => run(`r${index + 1}`, "completed", 200 - index * 3, 198 - index * 3)), providerThreads: limitsUsed(154_000) }
  }
  if (id === "tokens") {
    return { items: [user("Refresh tokens live forever. Rotate them on each use, and end the session when an old one comes back."), item("reasoning", { text: "Checking how tokens are stored", streaming: true, status: "running", completedAt: null })], runs: [run("r1", "running", 11, null)], providerThreads: limitsUsed(9_000) }
  }
  if (id === "probe") {
    return { items: [user("Find every caller of flush() and say whether it waits.", { createdBy: "agent" }), search("flush\\(", ["/home/dev/lantern/src/app/status.tsx", 31, "onRetry={() => queue.flush()}"])], runs: [run("r1", "running", 2, null)] }
  }
  const title = threads().find((thread) => thread.id === id)?.title ?? "This"
  return { items: [user(`${title}, please.`), said("That is done, and the tests pass.")], runs: [run("r1", "completed", 40, 38)], providerThreads: limitsUsed(18_000) }
}

/** What the working folder of a project looks like in git. */
export function gitOf(cwd) {
  const branch = cwd.includes("offline-sync") ? "fix/offline-sync" : "main"
  const files = branch === "main" ? [] : [{ path: "src/sync/queue.ts", insertions: 12, deletions: 6 }, { path: "src/sync/queue.test.ts", insertions: 11, deletions: 0 }]
  return {
    _tag: "snapshot",
    local: { isRepo: true, refName: branch, isDefaultRef: branch === "main", hasPrimaryRemote: true, hasWorkingTreeChanges: files.length > 0, workingTree: { files, fileCount: files.length, insertions: 23, deletions: 6 } },
    remote: { hasUpstream: true, aheadCount: branch === "main" ? 0 : 2, behindCount: 0, aheadOfDefaultCount: 2, pr: null },
  }
}

export const DIFF = `diff --git a/src/sync/queue.ts b/src/sync/queue.ts\nindex 1f2e3d4..5a6b7c8 100644\n${QUEUE_DIFF}diff --git a/src/sync/queue.test.ts b/src/sync/queue.test.ts\nindex 9a8b7c6..0d1e2f3 100644\n${TEST_DIFF}`

/** The folders of the made-up machine. */
export const folders = {
  "/": ["etc", "home", "srv", "usr"], "/home": ["dev"], "/home/dev": ["atlas-maps", "fieldkit", "harbor-api", "lantern", "notes", "playground"],
  "/home/dev/playground": ["shaders", "tiny-kv"], "/home/dev/notes": [], "/srv": ["www"],
}

export const servers = [
  { port: 5173, processName: "vite", pid: 4121, url: "http://localhost:5173", terminal: { threadId: "sync" } },
  { port: 4010, processName: "node", pid: 4188, url: "http://localhost:4010", agent: { threadId: "sync" } },
]

export const tasks = () => [
  { id: "s1", threadId: "sync", title: "Check the crash reports", nextRunAt: at(-95), enabled: true, lastRunStatus: "completed" },
]

/** Usage that looks like somebody's, and the same each time for the same days. */
export function usageOf(input, how = "", now = Date.now()) {
  const hourly = input.resolution === "hour"
  const mix = [["claude", "claude-opus-5-6", 1, 9.2e-7], ["claude", "claude-haiku-5-5", 0.32, 1.6e-7], ["codex", "gpt-6.1-codex", 0.55, 5.1e-7], ["codex", "gpt-6.1-mini", 0.12, 1.1e-7], ["opencode", "gemini-4-pro", 0.22, 4.4e-7]]
  const spans = []
  if (hourly) {
    const last = Math.floor(now / 3_600_000) * 3_600_000
    for (let back = 23; back >= 0; back--) {
      const start = new Date(last - back * 3_600_000)
      spans.push({ day: start.toISOString().slice(0, 10), hourStart: start.toISOString(), seed: start.getHours() })
    }
  } else {
    for (let day = Date.parse(input.sinceDay); day <= Date.parse(input.untilDay); day += 86_400_000) {
      spans.push({ day: new Date(day).toISOString().slice(0, 10), seed: Math.round(day / 86_400_000) })
    }
  }
  const buckets = []
  for (const { day, hourStart, seed } of how === "empty" ? [] : spans) {
    const awake = hourly ? (seed >= 9 && seed <= 18 ? 0.12 : seed > 18 && seed < 23 ? 0.04 : 0) : [4, 5].includes((seed + 4) % 7) ? 0.15 : 1
    mix.forEach(([provider, model, part, price], index) => {
      const tokens = Math.round(48e6 * part * awake * (0.55 + 0.45 * Math.sin(seed * (1.3 + index * 0.7) + index)))
      if (tokens < 1000) return
      const costUsd = tokens * price
      buckets.push({
        day, ...(hourStart === undefined ? {} : { hourStart }), provider, model, sourcePath: `/home/dev/.${provider}`,
        totals: { uncachedInputTokens: Math.round(tokens * 0.03), cachedInputTokens: Math.round(tokens * 0.91), cacheCreationTokens: Math.round(tokens * 0.045), outputTokens: Math.round(tokens * 0.015), reasoningTokens: Math.round(tokens * 0.006) },
        costUsd, cacheSavingsUsd: costUsd * 2.4, pricedCachedInputTokens: Math.round(tokens * 0.91),
        categoryCostUsd: { input: costUsd * 0.08, cacheRead: costUsd * 0.46, cacheWrite: costUsd * 0.27, output: costUsd * 0.19 },
        costSource: "modelPriced", records: Math.round(tokens / 60_000), unpricedRecords: 0, sessions: 3,
      })
    })
  }
  const source = (provider, distinctSessions) => ({ fingerprint: { hostId: "h", provider, resolvedHomePath: `/home/dev/.${provider}`, volumeId: "1:2" }, status: "ok", scannedFiles: 10, skippedFiles: 0, malformedRecords: 0, distinctSessions, message: null })
  return {
    contractVersion: 6, ...(how === "asks" ? { accessRequests: [{ instanceId: "claude", driver: "claudeAgent", provider: "claude" }, { instanceId: "codex", driver: "codex", provider: "codex" }] } : {}), readAt: new Date(now).toISOString(), timeZone: input.timeZone ?? "UTC", sinceDay: input.sinceDay, untilDay: input.untilDay, buckets,
    sources: [source("claude", spans.length * 6 + 4), source("codex", spans.length * 3 + 1), source("opencode", spans.length + 2)],
    pricing: { status: "fresh", source: "models.dev", fetchedAt: null, knownModels: 100 }, scanDurationMs: 40,
  }
}
