// Reads what the tests of src/replay_tests.blood print, and lists how far each trace gets: see replay.sh.
import { readFileSync } from "node:fs"

const text = readFileSync(0, "utf8")
const lines = text.split("\n")
const traces = new Map()
const known = [...readFileSync(new URL("../src/replay_tests.blood", import.meta.url), "utf8").matchAll(/^test "(\S+) /gm)].map((found) => found[1])
let last = null
for (const [index, line] of lines.entries()) {
  const verdict = /(\w+-\d+): (\d+) of (\d+) steps before the first difference, (\d+) the same\. (.*)$/.exec(line)
  if (verdict) {
    const [, name, until, steps, same, title] = verdict
    last = { until: Number(until), steps: Number(steps), same: Number(same), title, why: "" }
    if (last.same < last.steps) last.why = `${lines[index + 1] ?? ""}: ${(lines[index + 2] ?? "").trim()}`.trim()
    traces.set(name, last)
    continue
  }
  const refused = /^refused replay_tests\.(\w+-\d+) (.*?): (.*)$/.exec(line)
  if (refused) traces.set(refused[1], { until: -1, steps: 0, same: 0, title: refused[2], why: `not built: ${refused[3]}` })
}
// A test that stopped in the middle, as an index out of range does, prints no verdict.
for (const line of lines) {
  const started = /^replay_tests\.(\w+-\d+) (.*?) \(depth/.exec(line)
  if (started && !traces.has(started[1])) traces.set(started[1], { until: -1, steps: 0, same: 0, title: started[2], why: "it stopped in the middle: run it with REPLAY_STEPS=1 to see where" })
}
if (traces.size === 0) {
  process.stdout.write(lines.slice(-40).join("\n"))
  process.exit(1)
}
const share = ({ until, steps }) => (until < 0 ? -1 : until / steps)
for (const [name, trace] of [...traces].sort((a, b) => share(a[1]) - share(b[1]) || a[0].localeCompare(b[0]))) {
  const { until, steps, same, title, why } = trace
  const far = until < 0 ? "-" : `${until}/${steps}`
  const verdict = until === steps ? "same" : `then ${same - until} more   ${why.slice(0, 160)}`
  process.stdout.write(`${name.padEnd(14)} ${far.padStart(8)}  ${title.slice(0, 60).padEnd(60)}  ${verdict}\n`)
}
const whole = [...traces.values()].filter((trace) => trace.until === trace.steps && trace.steps > 0).length
const steps = [...traces.values()].reduce((sum, trace) => sum + trace.steps, 0)
const same = [...traces.values()].reduce((sum, trace) => sum + trace.same, 0)
process.stdout.write(`\n${whole} of ${traces.size} traces are the same, and ${same} of ${steps} steps.\n`)
const silent = known.filter((name) => !traces.has(name))
if (silent.length > 0 && silent.length < known.length && !process.argv.includes("-k")) process.stdout.write(`${silent.length} traces were not run or said nothing.\n`)
