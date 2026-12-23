#!/usr/bin/env node
// Packs the traces of the TypeScript app, one JSON file for each of its tests, into the text files
// that src/replay.blood reads: one for each test file, in test/traces.
//
//   node scripts/pack-traces.mjs <folder of the traces> [folder to write]
//
// A packed file has sections, each a line with its name and how many lines follow:
//
//   styles   what a cell is drawn with: foreground,background,attributes,link
//   rows     a row of the screen: its text, a tab, and from-to:style for each run that is not plain
//   shapes   the names of an object's fields, as a JSON list
//   values   JSON that is there more than once
//   trace    the name and the title of a test, then a line for each app: its setup, and its steps
//
// In the JSON an object is [shape + 1, value, ...], a list is [0, item, ...], [-1, n] is the nth of the
// values, and [-2, text, times] is a text that repeats. What was random is not: an id that the
// app made is <<u1>>, <<u2>>, …, in the order they were first seen, and folders have one name.
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import { fileURLToPath } from "node:url"

const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}/g
const PLAIN = "-1,-1,0,"
/** What the fake server does by itself: the answers are in the trace. */
const SERVER = ["session.disk", "session.answer", "session.refuse", "session.repositoriesAt", "session.images", "session.loadHistory"]

const same = (a, b) => JSON.stringify(a) === JSON.stringify(b)

/** Files as the app has them, with their bytes as base64. */
function bytes(value) {
  if (Array.isArray(value)) return value.map(bytes)
  if (typeof value !== "object" || value === null) return value
  if (value.type === "Buffer" && Array.isArray(value.data)) return Buffer.from(value.data).toString("base64")
  return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, bytes(item)]))
}

/** The text of a trace without what differs from one recording to the next. */
function settled(text) {
  const ids = new Map()
  let out = text.replace(UUID, (id) => {
    if (!ids.has(id)) ids.set(id, `<<u${ids.size + 1}>>`)
    return ids.get(id)
  })
  const folder = /t3tui-paste-(\w{6})/.exec(out)?.[1]
  if (folder !== undefined) out = out.replaceAll(folder, "folder")
  return out.replace(/t3tui-\w{6}\/([0-9a-f]{8}-)/g, "t3tui-shelf0/$1")
}

/** A key as [name, text, modifiers, alone], with 1 for shift, 2 for alt and 4 for ctrl. */
function keyOf(key) {
  const held = (key.shift ? 1 : 0) + (key.alt ? 2 : 0) + (key.ctrl ? 4 : 0)
  if (key.mouse) return ["mouse", key.mouse.action, key.mouse.button, key.mouse.x, key.mouse.y, held]
  if (key.name === "reply") {
    const color = /^11;rgb:([0-9a-f]+)\/([0-9a-f]+)\/([0-9a-f]+)$/i.exec(key.text)
    return color === null ? ["reply", key.text] : ["background", ...color.slice(1).map((part) => Math.round((parseInt(part, 16) * 255) / (16 ** part.length - 1)))]
  }
  return [key.name, key.text, held, key.alone ? 1 : 0]
}

/** The key of a shortcut such as `ctrl+k`. */
function pressed(shortcut) {
  const parts = shortcut.split("+")
  const name = parts.at(-1)
  const single = name === "space" || name.length === 1
  const held = { shift: parts.includes("shift"), alt: parts.includes("alt"), ctrl: parts.includes("ctrl") }
  return keyOf({ name: single ? "char" : name, text: single ? (name === "space" ? " " : name) : "", ...held, alone: true })
}

/** What was handed to the app in a step. */
function given(step) {
  switch (step.op) {
    case "press": return ["keys", [pressed(step.args[0])]]
    case "type": return ["keys", [...step.args[0]].map((char) => ["char", char, 0, 1])]
    case "input": case "click": case "wheel": return ["keys", step.keys.map(keyOf)]
    case "advance": return step.args === undefined ? ["time", step.ms] : ["frame", { ms: step.args[0], keys: (step.keys ?? []).map(keyOf) }]
    case "time": return ["clock", step.now]
    case "tick": return ["tick", step.ms]
    case "app": return step.method === "session.sent" ? ["nothing", null] : ["app", [step.method, ...bytes(step.args)]]
    case "run": return ["run", [step.method, step.at, step.part]]
    case "set": return SERVER.includes(step.key) ? ["nothing", null] : ["set", [step.key, step.value ?? null]]
    case "start": case "flush": case "served": case "end": return [step.op, null]
    default: return [step.op, step.args]
  }
}

/** How a step reads in a report. */
function said(step) {
  const short = (value) => {
    const text = JSON.stringify(value) ?? ""
    return text.length > 60 ? `${text.slice(0, 57)}...` : text
  }
  switch (step.op) {
    case "press": case "type": case "input": case "click": case "wheel": case "resize": return `${step.op} ${step.args.map((arg) => (step.op === "press" ? arg : short(arg))).join(" ")}`
    case "advance": return `advance ${step.ms ?? step.args[0]}`
    case "tick": return `tick ${step.ms}`
    case "time": return `clock at ${step.now}`
    case "app": return `${step.method}(${short(step.args).slice(1, -1)})`
    case "run": return `${step.method}[${step.at}].${step.part}()`
    case "set": return `${step.key} = ${short(step.value)}`
    case "watched": case "event": return `${step.op} ${step.args[0]}`
    default: return step.op
  }
}

const LISTS = ["terminal", "copied", "opened", "restarted"]

/** A trace as the replay wants it: each step with what was given, what came of it, and nothing twice. */
export function plainTrace(raw) {
  const trace = JSON.parse(settled(JSON.stringify(raw)))
  return {
    name: trace.id,
    title: trace.name,
    apps: trace.apps.map((app) => {
      const { columns, rows, config, colors, now, told, files } = app.setup
      const none = app.styles[0]
      let log = { quit: 0, terminal: [], copied: [], opened: [], restarted: [], opens: true }
      let cursor = null
      const steps = app.steps.map((step) => {
        const [op, input] = given(step)
        const next = { op, said: said(step), input }
        if (step.drew) next.drew = true
        if (step.unseen) next.unseen = true
        if (step.rows) next.rows = step.rows.map(([y, text, runs]) => [y, text, fullRuns(runs, app.styles, none, columns)])
        if (step.calls) next.calls = step.calls.map((call) => [call.tag, bytes(call.payload)])
        if (step.log) {
          const out = []
          for (let more = log.quit; more < step.log.quit; more++) out.push(["quit", null])
          for (const kind of LISTS) {
            if (!same(step.log[kind].slice(0, log[kind].length), log[kind])) throw new Error(`${trace.id}: ${kind} lost something`)
            for (const each of step.log[kind].slice(log[kind].length)) out.push([kind, each])
          }
          if (out.length > 0) next.out = out
          if (step.log.opens !== log.opens) next.opens = step.log.opens
          log = step.log
        }
        const replies = (step.fetches ?? []).filter((note) => note.error !== "Not connected.").map((note) => {
          if (note.kind === "reply") return note.error === undefined ? { at: note.at, value: note.value } : { at: note.at, error: note.error, ...(note.sent ? { sent: note.sent } : {}) }
          const { kind, ...rest } = note
          return { kind, ...bytes(rest) }
        })
        if (replies.length > 0) next.replies = replies
        if (step.gets) next.gets = step.gets.map(([key, value]) => [key, bytes(value)])
        if (op === "app" && step.result !== undefined && step.result !== null) next.result = bytes(step.result)
        if (step.saved) next.saved = step.saved
        if (step.config) next.config = step.config
        const point = step.cursor ? [step.cursor.x, step.cursor.y] : null
        if (!same(point, cursor)) next.cursor = point ?? []
        cursor = point
        return next
      })
      return { setup: { columns, rows, config, truecolor: colors === "truecolor", now, told, ...(files ? { files } : {}) }, steps }
    }),
  }
}

/** The runs of a row with their styles written out, and those of the plain style left out. */
function fullRuns(runs, styles, none, columns) {
  const out = []
  let at = 0
  const add = (from, to, style) => { if (from < to && style !== PLAIN) out.push([from, to, style]) }
  for (const run of runs.split(" ").filter((part) => part !== "")) {
    const [, from, to, style] = /^(\d+)-(\d+):(\d+)$/.exec(run)
    add(at, Number(from), none)
    add(Number(from), Number(to), styles[style])
    at = Number(to)
  }
  add(at, columns, none)
  return out
}

/** Numbers things in the order they come. */
function table() {
  const ids = new Map()
  return { all: ids, id: (key) => { if (!ids.has(key)) ids.set(key, ids.size); return ids.get(key) } }
}

/** The text of the packed file for some traces. */
export function pack(traces) {
  const styles = table()
  const rows = table()
  const shapes = table()
  const values = table()
  styles.id(PLAIN)
  const packed = traces.map((trace) => ({
    ...trace,
    apps: trace.apps.map(({ setup, steps }) => ({ setup, steps: steps.map((step) => ({ ...step, ...(step.rows ? { rows: spans(step.rows) } : {}) })) })),
  }))
  function spans(changed) {
    // Rows that follow each other, and are new, take three numbers: where, how many, and the first.
    const out = []
    for (const [y, text, runs] of changed) {
      const id = rows.id(`${text}\t${runs.map(([from, to, style]) => `${from}-${to}:${styles.id(style)}`).join(" ")}`)
      const last = out.length - 3
      if (last >= 0 && out[last] + out[last + 1] === y && out[last + 2] + out[last + 1] === id) out[last + 1]++
      else out.push(y, 1, id)
    }
    return out
  }
  const seen = new Map()
  const count = (value) => {
    const text = JSON.stringify(value)
    if (text.length > 24) {
      seen.set(text, (seen.get(text) ?? 0) + 1)
      if (seen.get(text) > 1) return
    }
    if (typeof value === "object" && value !== null) for (const each of Object.values(value)) count(each)
  }
  for (const trace of packed) for (const app of trace.apps) { count(app.setup); for (const step of app.steps) count(step) }
  const lines = []
  const short = (value, whole = false) => {
    const text = JSON.stringify(value)
    if (!whole && text.length > 24 && seen.get(text) > 1) {
      const known = values.all.has(text)
      if (known) return [-1, values.all.get(text)]
      const inside = short(value, true)
      const id = values.id(text)
      lines[id] = JSON.stringify(inside)
      return [-1, id]
    }
    if (typeof value === "string") {
      const unit = /^(.{1,8}?)\1{20,}$/su.exec(value)
      return unit ? [-2, unit[1], value.length / unit[1].length] : value
    }
    if (Array.isArray(value)) return [0, ...value.map((each) => short(each))]
    if (typeof value !== "object" || value === null) return value
    return [shapes.id(JSON.stringify(Object.keys(value))) + 1, ...Object.values(value).map((each) => short(each))]
  }
  const body = []
  for (const trace of packed) {
    body.push(`trace ${trace.apps.reduce((sum, app) => sum + app.steps.length + 1, 0)} ${trace.name} ${trace.title}`)
    for (const app of trace.apps) {
      body.push(`${app.steps.length} ${JSON.stringify(short(app.setup))}`)
      for (const step of app.steps) body.push(JSON.stringify(short(step, true)))
    }
  }
  const section = (name, list) => [`${name} ${list.length}`, ...list]
  return [
    ...section("styles", [...styles.all.keys()]),
    ...section("rows", [...rows.all.keys()]),
    ...section("shapes", [...shapes.all.keys()]),
    ...section("values", lines),
    ...body,
    "",
  ].join("\n")
}

/** The traces of a packed file again, as `plainTrace` made them. */
export function unpack(text) {
  const lines = text.split("\n")
  let at = 0
  const section = (name) => {
    const [found, size] = lines[at].split(" ")
    if (found !== name) throw new Error(`${name} is missing`)
    const list = lines.slice(at + 1, at + 1 + Number(size))
    at += 1 + Number(size)
    return list
  }
  const styles = section("styles")
  const rows = section("rows")
  const shapes = section("shapes").map((line) => JSON.parse(line))
  const values = section("values")
  const whole = (value) => {
    if (!Array.isArray(value)) return value
    const [kind, ...rest] = value
    if (kind === -1) return whole(JSON.parse(values[rest[0]]))
    if (kind === -2) return rest[0].repeat(rest[1])
    if (kind === 0) return rest.map(whole)
    return Object.fromEntries(shapes[kind - 1].map((key, index) => [key, whole(rest[index])]))
  }
  const full = (spans) => {
    const out = []
    for (let n = 0; n < spans.length; n += 3) {
      for (let more = 0; more < spans[n + 1]; more++) {
        const [line, runs] = rows[spans[n + 2] + more].split("\t")
        out.push([spans[n] + more, line, runs.split(" ").filter((part) => part !== "").map((run) => {
          const [, from, to, style] = /^(\d+)-(\d+):(\d+)$/.exec(run)
          return [Number(from), Number(to), styles[style]]
        })])
      }
    }
    return out
  }
  const traces = []
  while (lines[at]?.startsWith("trace ")) {
    const [, size, name, title] = /^trace (\d+) (\S+) (.*)$/.exec(lines[at])
    const end = at + 1 + Number(size)
    at++
    const apps = []
    while (at < end) {
      const [, steps, setup] = /^(\d+) (.*)$/.exec(lines[at])
      apps.push({
        setup: whole(JSON.parse(setup)),
        steps: lines.slice(at + 1, at + 1 + Number(steps)).map((line) => {
          const step = whole(JSON.parse(line))
          return step.rows ? { ...step, rows: full(step.rows) } : step
        }),
      })
      at += 1 + Number(steps)
    }
    traces.push({ name, title, apps })
  }
  return traces
}

/** The test blocks of src/replay_tests.blood, one for each trace. */
function tests(names) {
  const quoted = (text) => JSON.stringify(text).replaceAll("$", "$$$$")
  return `/// What the tests of the TypeScript app did, done again. Written by scripts/pack-traces.mjs: do not
/// edit it. src/replay.blood says how to run one, and how to see how far each one gets.
namespace replay_tests

${names.map(({ name, title }) => `test ${quoted(`${name} ${title}`)} { provide { std.sys.Host } { replay.check("${name}") } }`).join("\n")}
`
}

function main() {
  const [from, to = fileURLToPath(new URL("../test/traces", import.meta.url))] = process.argv.slice(2)
  if (from === undefined) {
    process.stderr.write("node scripts/pack-traces.mjs <folder of the traces> [folder to write]\n")
    process.exit(1)
  }
  const groups = new Map()
  for (const file of readdirSync(from).filter((name) => name.endsWith(".json")).sort()) {
    const raw = JSON.parse(readFileSync(join(from, file), "utf8"))
    groups.set(raw.file, [...(groups.get(raw.file) ?? []), plainTrace({ ...raw, id: file.replace(".json", "") })])
  }
  mkdirSync(to, { recursive: true })
  let size = 0
  for (const [name, traces] of groups) {
    const text = pack(traces)
    if (!same(unpack(text), traces)) throw new Error(`${name} is not the same once it is unpacked`)
    writeFileSync(join(to, `${name}.txt`), text)
    size += Buffer.byteLength(text)
  }
  if (process.argv[3] === undefined) {
    writeFileSync(fileURLToPath(new URL("../src/replay_tests.blood", import.meta.url)), tests([...groups.values()].flat()))
  }
  process.stdout.write(`${[...groups.values()].flat().length} traces in ${groups.size} files, ${Math.round(size / 1024)} KB\n`)
}

if (process.argv[1] === fileURLToPath(import.meta.url)) main()
