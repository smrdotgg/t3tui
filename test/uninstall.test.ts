import assert from "node:assert/strict"
import { test } from "node:test"
import { withoutPath } from "../src/uninstall.ts"

const DIR = "/home/dev/.local/bin"
const LINE = `export PATH="${DIR}:$PATH"`

test("the installer's lines come out of a startup file, and nothing else does", () => {
  assert.equal(withoutPath(`alias ll='ls -l'\n\n# t3tui\n${LINE}\n`, (dir) => dir === DIR), "alias ll='ls -l'\n")
  assert.equal(withoutPath(`a\n\n# t3tui\n${LINE}\nb\n`, (dir) => dir === DIR), "a\nb\n")
  assert.equal(withoutPath(`\n# t3tui\n${LINE}\n`, (dir) => dir === DIR), "")
  assert.equal(withoutPath(`a\n# t3tui\n${LINE}\nb\n`, (dir) => dir === DIR), "a\nb\n")
  assert.equal(withoutPath(`\n# t3tui\nset -gx PATH "${DIR}" $PATH\n`, (dir) => dir === DIR), "")
})

test("a line the person wrote stays, and so does one for another folder", () => {
  for (const text of [`${LINE}\n`, `# mine\n${LINE}\n`, `# not # t3tui\n${LINE}\n`, `\n# t3tui\nexport PATH="/opt/bin:$PATH"\n`, ""]) {
    assert.equal(withoutPath(text, (dir) => dir === DIR), text)
  }
})
