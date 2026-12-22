import assert from "node:assert/strict"
import { test } from "node:test"
import { withoutPath } from "../src/uninstall.ts"

const DIR = "/home/dev/.local/bin"
const LINE = `export PATH="${DIR}:$PATH"`

test("the installer's lines come out of a startup file, and nothing else does", () => {
  assert.equal(withoutPath(`alias ll='ls -l'\n\n# t3tui\n${LINE}\n`, DIR), "alias ll='ls -l'\n")
  assert.equal(withoutPath(`a\n\n# t3tui\n${LINE}\nb\n`, DIR), "a\nb\n")
  assert.equal(withoutPath(`\n# t3tui\n${LINE}\n`, DIR), "")
  assert.equal(withoutPath(`a\n# t3tui\n${LINE}\nb\n`, DIR), "a\nb\n")
  assert.equal(withoutPath(`\n# t3tui\nset -gx PATH "${DIR}" $PATH\n`, DIR), "")
})

test("a line the person wrote stays, and so does one for another folder", () => {
  for (const text of [`${LINE}\n`, `# mine\n${LINE}\n`, `# not # t3tui\n${LINE}\n`, `\n# t3tui\nexport PATH="/opt/bin:$PATH"\n`, ""]) {
    assert.equal(withoutPath(text, DIR), text)
  }
})
