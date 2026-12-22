import assert from "node:assert/strict"
import { mkdtempSync, readFileSync, rmSync, statSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { test } from "node:test"
import { findServer, loadConfig, rememberServer } from "../src/config.ts"
import { readDiff } from "../src/diff.ts"
import { ago, clean, oneLine, score, shortPath, took } from "../src/format.ts"
import { originOf, parsePairing } from "../src/link.ts"
import { isLoopback } from "../src/remote.ts"
import { cut, mention } from "../src/transcript.ts"
import { validTarget } from "../src/tunnel.ts"

test("reads every form of a pairing link", () => {
  const want = { base: "http://127.0.0.1:3773", code: "ABC123" }
  assert.deepEqual(parsePairing("http://127.0.0.1:3773/pair#token=ABC123"), want)
  assert.deepEqual(parsePairing("  http://127.0.0.1:3773/pair?token=ABC123\n"), want)
  assert.deepEqual(parsePairing("t3code://pair?pairingUrl=http%3A%2F%2F127.0.0.1%3A3773%2Fpair%23token%3DABC123"), want)
  assert.deepEqual(parsePairing("127.0.0.1:3773 ABC123"), want)
  assert.deepEqual(parsePairing("https://app.t3.codes/pair?host=https%3A%2F%2Fbox.ts.net#token=ABC123"), {
    base: "https://box.ts.net",
    code: "ABC123",
  })
  assert.equal(parsePairing("http://127.0.0.1:3773")?.code, "")
  assert.equal(parsePairing(""), null)
  assert.equal(parsePairing("one two three"), null)
})

test("an address keeps only its origin, and never credentials", () => {
  assert.equal(originOf("HTTP://Box.Local:3773/a/b?c#d"), "http://box.local:3773")
  assert.equal(originOf("http://user:pass@box"), "")
})

test("knows which addresses mean only this machine", () => {
  assert.ok(isLoopback("http://127.0.0.1:3773"))
  assert.ok(isLoopback("http://localhost:3773"))
  assert.ok(isLoopback("http://[::1]:3773"))
  assert.ok(!isLoopback("http://10.0.0.4:3773"))
  assert.ok(!isLoopback("http://127.0.0.1.example.com"))
})

test("an SSH host cannot be read as an option", () => {
  assert.ok(validTarget("you@server"))
  assert.ok(validTarget("dev-box.example.com"))
  assert.ok(!validTarget("-oProxyCommand=evil"))
  assert.ok(!validTarget("a b"))
  assert.ok(!validTarget("$(x)"))
})

test("strips what would move or color the terminal", () => {
  assert.equal(clean("\x1b[31mred\x1b[0m \x1b]0;title\x07ok\x1b(B"), "red ok")
  assert.equal(clean("10%\r50%\rdone\nnext\r\n"), "done\nnext\n")
  assert.equal(clean("a\tb\x00\x07"), "a  b")
  assert.equal(clean("\x9b31mx\x9by"), "x")
  assert.equal(oneLine("\n\n  a   b \n c"), "a b")
})

test("words for time", () => {
  assert.equal(ago(0, 30_000), "now")
  assert.equal(ago(0, 5 * 60_000), "5m")
  assert.equal(ago(0, 50 * 3_600_000), "2d")
  assert.equal(took(72_000), "1m 12s")
  assert.equal(took(7_500_000), "2h 5m")
})

test("ranks what was meant above what merely matches", () => {
  assert.ok(score("mod", "Change model") > 0)
  assert.ok(score("cm", "Change model") > 0)
  assert.equal(score("xyz", "Change model"), -1)
  assert.ok(score("read", "Read the port") > score("read", "Unread the port"))
  assert.ok(score("port shop", "Read the port shop") > 0)
})

test("cuts by cells, not characters", () => {
  assert.equal(cut("hello", 5), "hello")
  assert.equal(cut("hello!", 5), "hell…")
  assert.equal(cut("漢字漢字", 5), "漢字…")
})

test("writes file mentions as T3 Code does", () => {
  assert.equal(mention("docs/My File (draft).md"), "[My File (draft).md](docs/My%20File%20%28draft%29.md)")
  assert.equal(shortPath("/home/dev/shop/src/a.ts", "/home/dev/shop"), "src/a.ts")
  assert.equal(shortPath("/home/dev/other", "/home/dev/shop", "/home/dev"), "~/other")
})

test("reads a Git diff with a removed line that looks like a heading", () => {
  const diff = readDiff(
    [
      "diff --git a/src/a.sql b/src/a.sql",
      "index 1..2 100644",
      "--- a/src/a.sql",
      "+++ b/src/a.sql",
      "@@ -4,3 +4,3 @@ select",
      " one",
      "--- old comment",
      "+-- new comment",
      " two",
      "\\ No newline at end of file",
      "diff --git a/new.ts b/new.ts",
      "new file mode 100644",
      "--- /dev/null",
      "+++ b/new.ts",
      "@@ -0,0 +1 @@",
      "+export {}",
      "",
    ].join("\n"),
  )
  assert.deepEqual(
    diff.files.map((file) => [file.name, file.added, file.removed]),
    [
      ["src/a.sql", 1, 1],
      ["new.ts", 1, 0],
    ],
  )
  assert.deepEqual(diff.lines.find((line) => line.kind === "remove"), { kind: "remove", number: 5, text: "-- old comment" })
  assert.equal(diff.lines[diff.files[1]?.row ?? -1]?.text, "new.ts")
})

test("a bare patch gets a heading too", () => {
  const diff = readDiff("--- a/x.ts\n+++ b/x.ts\n@@ -1 +1 @@\n-a\n+b")
  assert.deepEqual(diff.files.map((file) => file.name), ["x.ts"])
})

test("saves servers where only their owner can read them", () => {
  const home = mkdtempSync(join(tmpdir(), "t3tui-"))
  process.env.T3TUI_HOME = home
  try {
    const config = loadConfig()
    assert.deepEqual(config.servers, [])
    const server = { id: "e", name: "Box", base: "http://box:3773", token: "t", expiresAt: 5, ssh: "me@box", route: "" }
    rememberServer(config, server)
    rememberServer(config, { ...server, token: "u" })
    const again = loadConfig()
    assert.deepEqual(again.servers, [{ ...server, token: "u" }])
    assert.equal(again.last, "e")
    assert.equal(findServer(again, "box")?.id, "e")
    assert.equal(findServer(again, "box:3773")?.id, "e")
    assert.equal(findServer(again, "nope"), null)
    if (process.platform !== "win32") {
      assert.equal(statSync(join(home, "config.json")).mode & 0o777, 0o600)
    }
    assert.ok(readFileSync(join(home, "config.json"), "utf8").endsWith("}\n"))
  } finally {
    rmSync(home, { recursive: true })
    delete process.env.T3TUI_HOME
  }
})
