import assert from "node:assert/strict"
import { mkdtempSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { test } from "node:test"
import type { Obj } from "../src/json.ts"
import { CallError } from "../src/rpc.ts"
import { readProviders } from "../src/store.ts"
import { TURN_MS, amount, daysUntil, groupSlots, limitAccounts, paceOf, percent, readSummary, scale, usd, versionProblem, windowOf } from "../src/usage.ts"
import { bigText, until } from "../src/usage-view.ts"
import { fixedZone, zoneOf } from "../src/zone.ts"
import { at, limited, start, threadRow, tick, usageOf } from "./demo.ts"

process.env.T3TUI_HOME = mkdtempSync(join(tmpdir(), "t3tui-usage-"))
process.env.T3TUI_ZONE = "UTC"
process.env.TZ = "UTC"

const NOW = Date.UTC(2026, 11, 22, 10, 30)
const HOUR = 3_600_000

const bucket = (more: Obj = {}, totals: Obj = {}): Obj => ({
  day: "2026-12-22",
  provider: "claude",
  model: "opus",
  sourcePath: "/a",
  totals: { uncachedInputTokens: 10, cachedInputTokens: 100, cacheCreationTokens: 20, outputTokens: 30, reasoningTokens: 12, ...totals },
  costUsd: 2,
  cacheSavingsUsd: 3,
  pricedCachedInputTokens: 100,
  categoryCostUsd: { input: 0.2, cacheRead: 0.8, cacheWrite: 0.5, output: 0.5 },
  records: 4,
  unpricedRecords: 0,
  ...more,
})
const source = (more: Obj = {}, print: Obj = {}): Obj => ({ fingerprint: { hostId: "h", provider: "claude", resolvedHomePath: "/a", volumeId: "1", ...print }, status: "ok", distinctSessions: 5, message: null, ...more })
const summary = (buckets: Obj[], sources: Obj[] = [source()], more: Obj = {}): Obj => ({ contractVersion: 6, readAt: new Date(NOW).toISOString(), sinceDay: "2026-12-16", untilDay: "2026-12-22", buckets, sources, ...more })

test("adds up a summary, with thinking inside the output", () => {
  const read = readSummary(summary([bucket(), bucket({ day: "2026-12-20", model: "haiku", costUsd: 1, categoryCostUsd: undefined })]), 7, NOW)
  assert.equal(read.tokens, 320)
  assert.equal(read.thinking, 24)
  assert.equal(read.cost, 3)
  assert.equal(read.costs.rest, 1)
  assert.equal(read.sessions, 5)
  assert.deepEqual(read.slots.map((slot) => slot.label), ["Dec 16", "Dec 17", "Dec 18", "Dec 19", "Dec 20", "Dec 21", "Dec 22"])
  assert.deepEqual(read.slots.map((slot) => slot.cost[1]), [0, 0, 0, 0, 1, 0, 2])
  assert.equal(read.savingsKnown, "all")
})

test("a folder read twice counts once, by its best reading", () => {
  const twice = [source({ status: "partial", distinctSessions: 2 }), source({ distinctSessions: 9 })]
  assert.equal(readSummary(summary([bucket()], twice), 7, NOW).sessions, 9)
  // The same folder by another path.
  const mounted = [source({}, { physicalSourceId: "p" }), source({}, { physicalSourceId: "p", resolvedHomePath: "/mnt/a" })]
  const read = readSummary(summary([bucket(), bucket({ sourcePath: "/mnt/a" })], mounted), 7, NOW)
  assert.equal(read.cost, 2)
  assert.equal(read.sessions, 5)
  // One that is not there has nothing to count.
  assert.equal(readSummary(summary([bucket()], [source({ status: "missing" })]), 7, NOW).cost, 0)
})

test("an agent this does not know is counted, as another one", () => {
  const read = readSummary(summary([bucket({ provider: "new" })], [source({}, { provider: "new" })]), 7, NOW)
  assert.equal(read.agents[0]?.index, 8)
  assert.equal(read.cost, 2)
})

test("the last 24 hours fall into their own hours", () => {
  const asked = windowOf(1, NOW)
  assert.equal(asked["resolution"], "hour")
  assert.equal(asked["sinceDay"], "2026-12-21")
  const hours = [NOW - 24 * HOUR, NOW].map((at) => bucket({ hourStart: new Date(Math.floor(at / HOUR) * HOUR).toISOString() }))
  const read = readSummary(summary(hours), 1, NOW)
  assert.equal(read.slots.length, 25)
  assert.equal(read.slots[0]?.label, "10:00")
  assert.equal(read.slots[0]?.cost[1], 2)
  assert.equal(read.slots[24]?.cost[1], 2)
})

test("counts days by the calendar, and knows time zones by name", () => {
  assert.deepEqual(daysUntil(Date.UTC(2026, 2, 1, 5), 3), ["2026-02-27", "2026-02-28", "2026-03-01"])
  assert.equal(zoneOf("/var/db/timezone/zoneinfo/Europe/Berlin"), "Europe/Berlin")
  assert.equal(zoneOf("../usr/share/zoneinfo/America/Argentina/Buenos_Aires"), "America/Argentina/Buenos_Aires")
  assert.equal(zoneOf("<+03>-3"), "")
  assert.equal(fixedZone(-120), "Etc/GMT-2")
  assert.equal(fixedZone(300), "Etc/GMT+5")
  assert.equal(fixedZone(0), "UTC")
})

test("writes figures short, and never rounds one to nothing or to all", () => {
  assert.deepEqual([0, 0.001, 9.5, 1234567.891].map(usd), ["$0.00", "<$0.01", "$9.50", "$1,234,567.89"])
  assert.deepEqual([0, 999, 1000, 4614, 38_200_000, 999_999, 1.234e9, 99_960].map(amount), ["0", "999", "1K", "4.61K", "38.2M", "1M", "1.23B", "100K"])
  assert.deepEqual([0, 0.0001, 0.5, 0.9999, 1].map(percent), ["0.0%", "<0.1%", "50.0%", ">99.9%", "100.0%"])
  assert.deepEqual(scale(52.7, 4, 0.01), { max: 60, ticks: [20, 40, 60] })
  assert.deepEqual(scale(0, 4, 1), { max: 0, ticks: [] })
  assert.equal(scale(3, 4, 1).max, 3)
  assert.equal(until(NOW + 173 * 60_000, NOW), "2h 53m")
  assert.equal(until(NOW + 77 * HOUR, NOW), "3d 5h")
  assert.equal(bigText("$1,204.5K").length, 3)
  assert.deepEqual(bigText("?"), [])
})

test("weeks end with today, and lose nothing", () => {
  const slots = Array.from({ length: 10 }, (_, index) => ({ label: `d${index}`, cost: [1, index], tokens: [0, 0] }))
  const grouped = groupSlots(slots, 7)
  assert.deepEqual(grouped.map((slot) => slot.label), ["d0 – d2", "d3 – d9"])
  assert.deepEqual(grouped.map((slot) => slot.cost[0]), [3, 7])
})

test("a limit's pace says when it would be full, once there is a rate to go by", () => {
  const ahead = paceOf(80, NOW + 5 * HOUR, 600, NOW)
  assert.equal(ahead.pace, "ahead")
  assert.equal(Math.round((ahead.fullAt - NOW) / 60_000), 75)
  assert.equal(paceOf(20, NOW + 5 * HOUR, 600, NOW).fullAt, 0)
  assert.equal(paceOf(4, NOW + 9.9 * HOUR, 600, NOW).fullAt, 0)
  assert.equal(paceOf(50, 0, 600, NOW).pace, "")
})

test("agents signed in to one account share its limits", () => {
  const [claude, codex] = limited()
  const accounts = limitAccounts(readProviders([claude, { ...claude, instanceId: "claude-2", displayName: "Claude 2" }, codex]))
  assert.deepEqual(accounts.map((item) => item.names), ["Claude, Claude 2", "Codex"])
})

test("says when the server counts in a way this cannot", () => {
  assert.match(versionProblem({ contractVersion: 3 }), /too old/)
  assert.match(versionProblem({ contractVersion: 7 }), /t3tui update/)
  assert.equal(versionProblem({ contractVersion: 5 }), "")
})

const open = async (columns = 124, rows = 36) => {
  const t = start(columns, rows)
  t.session["config"]({ type: "providerStatuses", payload: { providers: limited() } })
  t.session.answer = (tag, payload) => (tag === "server.getUsageSummary" ? usageOf(payload) : undefined)
  t.screen.press("alt+s")
  await tick()
  t.screen.settle()
  return t
}
const asks = (t: ReturnType<typeof start>) => t.session.calls.filter((call) => call.tag === "server.getUsageSummary")

test("opens with a key, moves through views and periods, and closes", async () => {
  const t = await open()
  assert.match(t.text(), /Cost by day/)
  assert.match(t.text(), /claude-opus-5-6/)
  t.screen.press("t")
  assert.match(t.text(), /Tokens by kind/)
  t.screen.press("l")
  assert.match(t.text(), /Weekly, Opus/)
  assert.match(t.text(), /Full in about/)
  t.screen.press("tab")
  t.screen.press("4")
  await tick()
  t.screen.settle()
  assert.equal(t.app.usage.days, 90)
  assert.match(t.app.config.usage, /^cost:90/)
  t.screen.press("b")
  assert.match(t.text(), /By model {2}By day/)
  t.screen.press("left")
  assert.match(t.text(), /Dec|Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov/)
  t.screen.press("escape")
  assert.equal(t.app.usage.open, false)
  t.screen.press("alt+s")
  t.screen.press("ctrl+k")
  assert.equal(t.app.usage.open, false)
  assert.ok(t.app.picker)
})

test("keeps what it read for a while, and reads again when asked", async () => {
  const t = await open()
  const before = asks(t).length
  t.screen.press("t")
  t.screen.press("c")
  await tick()
  assert.equal(asks(t).length, before)
  t.screen.press("r")
  await tick()
  assert.equal(asks(t).length, before + 1)
  assert.equal(asks(t)[before]?.payload["awaitRefresh"], true)
})

test("shows the last reading first while the server reads on", async () => {
  const t = start(124, 36)
  t.session.answer = (tag, payload) => {
    if (tag !== "server.getUsageSummary") {
      return undefined
    }
    const whole = usageOf(payload)
    const sources = whole["sources"] as Obj[]
    return payload["awaitRefresh"] === true ? whole : { ...whole, sources: sources.map((item) => ({ ...item, refreshing: true })) }
  }
  t.screen.press("alt+s")
  await tick()
  assert.deepEqual(asks(t).map((call) => [call.payload["provisional"], call.payload["maxStaleMs"] !== undefined, call.payload["awaitRefresh"]]), [
    [true, false, undefined],
    [undefined, true, undefined],
    [undefined, false, true],
  ])
  assert.equal(t.app.usage.loading(), false)
})

test("asks whose files may be read, and saves the rest of the entry as it was", async () => {
  const t = start(124, 36)
  const instances = { claude: { driver: "claudeAgent", displayName: "Mine", config: { binaryPath: "/x" } } }
  t.session["config"]({ type: "settingsUpdated", payload: { settings: { providerInstances: instances } } })
  t.session["config"]({ type: "providerStatuses", payload: { providers: limited() } })
  t.session.answer = (tag, payload) =>
    tag === "server.getUsageSummary"
      ? { ...usageOf(payload), buckets: [], sources: [], accessRequests: [{ instanceId: "claude", driver: "claudeAgent", provider: "claude" }, { instanceId: "codex", driver: "codex", provider: "codex" }, { instanceId: "gone", driver: "grok", provider: "grok" }] }
      : undefined
  t.screen.press("alt+s")
  await tick()
  t.screen.settle()
  assert.match(t.text(), /Show agent usage\?/)
  assert.doesNotMatch(t.text(), /Grok/)
  assert.equal(t.session.calls.filter((call) => call.tag === "server.updateSettings").length, 0)
  t.screen.press("down")
  t.screen.press("space")
  t.screen.press("enter")
  await tick()
  const saved = t.session.calls.filter((call) => call.tag === "server.updateSettings").map((call) => call.payload["providerInstanceMutation"])
  assert.deepEqual(saved, [
    { operation: "upsert", instanceId: "claude", instance: { ...instances.claude, usageAccess: "allowed" } },
    { operation: "upsert", instanceId: "codex", instance: { driver: "codex", usageAccess: "denied" } },
  ])
})

test("says why there is nothing to see", async () => {
  const t = start(124, 36)
  t.session.answer = (tag) => (tag === "server.getUsageSummary" ? Promise.reject(new CallError("No.", { _tag: "EnvironmentAuthorizationError" })) : undefined)
  t.screen.press("alt+s")
  await tick()
  t.screen.settle()
  assert.match(t.text(), /paired without permission/)
  t.session.answer = (tag, payload) => (tag === "server.getUsageSummary" ? { ...usageOf(payload), buckets: [] } : undefined)
  t.screen.press("r")
  await tick()
  t.screen.settle()
  assert.match(t.text(), /Nothing was used in the last 30 days/)
})

test("a thread that ends under the view rings, and is seen once the view closes", async () => {
  const t = await open()
  assert.equal(t.app["onScreen"](t.session.shell.threads.get("t1") as never), false)
  t.screen.press("escape")
  assert.equal(t.app["onScreen"](t.session.shell.threads.get("t1") as never), true)
})

test("fits every size, in each view", async () => {
  for (const [columns, rows] of [[200, 60], [80, 24], [60, 16], [30, 8], [12, 4], [3, 2]] as const) {
    const t = await open(columns, rows)
    for (const key of ["left", "b", "t", "4", "1", "l", "end", "c", "end", "home"]) {
      t.screen.press(key)
      await tick()
    }
    assert.equal(t.screen.screen().length, rows)
  }
})

test("the sidebar shows the limits of the thread's provider, in turns", (context) => {
  const now = 1_800_000_000_000 - (1_800_000_000_000 % (TURN_MS * 2))
  context.mock.timers.enable({ apis: ["Date"], now })
  const uses = (id: string, instanceId: string, more: Obj = {}) => threadRow(id, `On ${instanceId}`, { modelSelection: { instanceId, model: "x" }, ...more })
  const t = start(110, 32, { threads: [uses("t1", "claude", { latestUserMessageAt: at(1) }), uses("t2", "codex"), uses("t3", "other")] })
  const [claude, codex] = limited()
  const weekly = { ...claude, instanceId: "other", displayName: "Weekly only", auth: {}, usageLimits: { checkedAt: at(1), windows: [{ id: "w", kind: "weekly", label: "Weekly", usedPercent: 7, resetsAt: at(-600), windowDurationMins: 10_080 }] } }
  t.session["config"]({ type: "providerStatuses", payload: { providers: [claude, codex, weekly] } })
  const bottom = () => {
    t.screen.frame.redraw()
    t.screen.settle()
    return (t.screen.screen().at(-1) ?? "").slice(0, 33).trim()
  }
  assert.match(bottom(), /^Claude 5h +━+ +64% +alt\+s$/)
  assert.equal(t.app.usage.due(now + TURN_MS - 1), false)
  assert.equal(t.app.usage.due(now + TURN_MS), true)
  context.mock.timers.setTime(now + TURN_MS)
  const week = bottom()
  // The week for every model, and not the one for Opus alone.
  assert.match(week, /^Claude week +━+ +41% +alt\+s$/)
  context.mock.timers.setTime(now + 2 * TURN_MS)
  assert.equal(bottom().indexOf("━"), week.indexOf("━"))
  // Another thread has another provider, and one without a short limit does not take turns.
  t.app.openThread("t2")
  assert.match(bottom(), /^Codex 5h .*12%/)
  t.app.openThread("t3")
  assert.match(bottom(), /week .* 7%/)
  context.mock.timers.setTime(now + 3 * TURN_MS)
  assert.match(bottom(), /week .* 7%/)
  assert.equal(t.app.usage.due(now + 9 * TURN_MS), false)
  // Past its end the short one has started over, and the server is asked, once.
  t.app.openThread("t1")
  const later = now + 4 * 3_600_000
  context.mock.timers.setTime(later - (later % (TURN_MS * 2)))
  assert.match(bottom(), /^Claude 5h .* 0%/)
  const refreshes = () => t.session.calls.filter((call) => call.tag === "server.refreshProviders").length
  t.app.usage.keepFresh(Date.now())
  t.app.usage.keepFresh(Date.now())
  assert.equal(refreshes(), 1)
})

test("limits the server never read are asked for once", async () => {
  const t = start()
  await tick()
  const refreshes = () => t.session.calls.filter((call) => call.tag === "server.refreshProviders").length
  t.app.usage.keepFresh(Date.now())
  await tick()
  t.app.usage.keepFresh(Date.now() + 3_600_000)
  assert.equal(refreshes(), 1)
})
