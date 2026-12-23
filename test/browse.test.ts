import assert from "node:assert/strict"
import { mkdtempSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { test } from "node:test"
import { above, parts, pastedPath, under } from "../src/browse.ts"
import { type FakeSession, snapshot, start, threadRow, tick } from "./demo.ts"

process.env.T3TUI_HOME = mkdtempSync(join(tmpdir(), "t3tui-browse-"))

const disk = () => ({
  "/": ["home", "srv"],
  "/home": ["dev"],
  "/home/dev": [".config", "code", "Downloads"],
  "/home/dev/.config": ["nvim"],
  "/home/dev/.config/nvim": [],
  "/home/dev/code": [".cache", "blog", "photos", "shop", "shop-admin"],
  "/home/dev/code/blog": ["src"],
  "/home/dev/code/shop": [],
  "/home/dev/code/shop-admin": [".git"],
  "/home/dev/Downloads": [".trash"],
  "/srv": ["www"],
  "/srv/www": [],
  "/srv/file.txt": null,
})

const roots = [
  { id: "p1", title: "Shop", workspaceRoot: "/home/dev/code/shop" },
  { id: "p2", title: "scratch", workspaceRoot: "/home/dev/.t3/scratch/a" },
  { id: "p3", title: "scratch", workspaceRoot: "/home/dev/.t3/scratch/b" },
]

function open(projects: object[] = roots, settings: object = {}, size: [number, number] = [110, 32]) {
  const t = start(...size)
  t.session.disk = disk()
  t.session.settings = { ...settings }
  t.session.shell.apply({ kind: "snapshot", snapshot: { projects, threads: [threadRow("t1", "Read the port")] } })
  t.stream(snapshot("t1", []))
  t.app.addProject()
  t.screen.settle()
  const press = async (...keys: string[]) => {
    for (const key of keys) {
      t.screen.press(key)
      await tick()
      t.screen.settle()
    }
  }
  const type = async (text: string) => {
    t.screen.type(text)
    await tick()
    t.screen.settle()
  }
  const browser = () => {
    assert.ok(t.app.browser)
    return t.app.browser
  }
  return {
    ...t,
    session: t.session as FakeSession,
    press,
    type,
    browser,
    path: () => browser().editor.value,
    rows: () => browser().rows.map((row) => `${row.kind} ${row.kind === "folder" ? row.label : row.path}`),
    on: () => {
      const row = browser().rows[browser().at]
      return row ? `${row.kind} ${row.kind === "folder" ? row.label : row.path}` : ""
    },
    made: () => t.session.calls.filter((call) => call.tag === "projects.mutate").map((call) => [call.payload["workspaceRoot"], call.payload["createWorkspaceRootIfMissing"] === true]),
  }
}

test("splits, joins and climbs paths, on Windows servers too", () => {
  assert.deepEqual(parts("~/code/sh"), { folder: "~/code/", leaf: "sh" })
  assert.deepEqual(parts("code"), { folder: "~/", leaf: "code" })
  assert.deepEqual(parts("~"), { folder: "~/", leaf: "" })
  assert.deepEqual(parts("/srv/.."), { folder: "/srv/../", leaf: "" })
  assert.deepEqual(parts("C:\\work\\sh"), { folder: "C:\\work\\", leaf: "sh" })
  assert.deepEqual(parts("/odd\\name"), { folder: "/", leaf: "odd\\name" })
  assert.equal(under("C:\\work", "shop"), "C:\\work\\shop")
  assert.equal(under("/", "srv"), "/srv")
  assert.deepEqual(["/a/b/", "/a/b", "/a", "/", "~/", "C:\\", "C:\\a"].map(above), ["/a/", "/a/", "/", "", "", "", "C:\\"])
  assert.equal(pastedPath("\n  '/srv/my app'\r\n"), "/srv/my app")
  assert.equal(pastedPath("file:///srv/my%20app"), "/srv/my app")
})

test("opens where the projects are, and lists its folders", async () => {
  const t = open()
  await tick()
  t.screen.settle()
  assert.equal(t.path(), "/home/dev/code/")
  assert.deepEqual(t.rows(), ["add /home/dev/code", "folder blog", "folder photos", "folder shop", "folder shop-admin", "new /home/dev/code"])
  // Enter by reflex opens a folder, and adds nothing.
  assert.equal(t.on(), "folder blog")
  assert.match(t.text(), /shop\/ +project/)
  assert.doesNotMatch(t.text(), /\.cache/)
})

test("marks the folders that hold a repository", async () => {
  const t = open()
  t.session.repositoriesAt = ["/home/dev/code/blog"]
  await tick(5)
  t.screen.settle()
  assert.match(t.text(), /blog\/ +git/)
  assert.doesNotMatch(t.text(), /photos\/ +git/)
})

test("typing narrows the folders, enter goes in, and enter there adds it", async () => {
  const t = open()
  await tick()
  await t.type("admin")
  assert.deepEqual(t.rows(), ["folder shop-admin", "create /home/dev/code/admin"])
  await t.press("enter")
  assert.equal(t.path(), "/home/dev/code/shop-admin/")
  assert.equal(t.on(), "add /home/dev/code/shop-admin")
  assert.match(t.text(), /No folders in here\./)
  await t.press("enter")
  assert.deepEqual(t.made(), [["/home/dev/code/shop-admin", false]])
  assert.equal(t.app.browser, null)
  assert.ok(t.app.draft)
  assert.match(t.text(), /Added shop-admin\./)
})

test("goes up with left, backspace, shift+tab and alt+up, and keeps the place", async () => {
  for (const key of ["left", "backspace", "shift+tab", "alt+up"]) {
    const t = open()
    await tick()
    await t.press("down", "down", "tab", key)
    assert.equal(t.path(), "/home/dev/code/", key)
    assert.equal(t.on(), "folder shop", key)
    await t.press("right")
    assert.equal(t.path(), "/home/dev/code/shop/", key)
  }
})

test("left and right still move in what is typed", async () => {
  const t = open()
  await tick()
  await t.type("sop")
  await t.press("left", "left")
  await t.type("h")
  assert.equal(t.path(), "/home/dev/code/shop")
  assert.equal(t.on(), "add /home/dev/code/shop")
})

test("climbs out of the home folder, and lists places from the top", async () => {
  const t = open([])
  await tick()
  assert.equal(t.path(), "~/")
  assert.equal(t.on(), "folder code")
  await t.press("left")
  assert.equal(t.path(), "/home/")
  assert.equal(t.on(), "folder dev")
  await t.press("backspace", "backspace")
  assert.equal(t.path(), "")
  assert.deepEqual(t.rows(), ["place ~/", "place /"])
  await t.press("down", "enter")
  assert.equal(t.path(), "/")
})

test("a pasted path takes the place of the one there, and enter adds it", async () => {
  for (const text of ["/home/dev/code/blog", "/home/dev/code/blog/", '"/home/dev/code/blog"\n', "file:///home/dev/code/blog"]) {
    const t = open()
    t.screen.input(`\x1b[200~${text}\x1b[201~`)
    // Before the server has answered.
    t.screen.press("enter")
    await tick(5)
    assert.deepEqual(t.made(), [["/home/dev/code/blog", false]], text)
  }
})

test("a second slash and a ~ start over", async () => {
  const t = open()
  await tick()
  await t.type("/srv/")
  assert.equal(t.path(), "/srv/")
  await t.type("~")
  assert.equal(t.path(), "~/")
  await t.press("ctrl+u")
  await t.type("code/")
  assert.deepEqual(t.rows().slice(0, 2), ["add /home/dev/code", "folder blog"])
})

test("offers to create what is not there, and never by an early enter", async () => {
  const t = open()
  await tick()
  await t.type("new")
  assert.deepEqual(t.rows(), ["create /home/dev/code/new"])
  t.screen.press("ctrl+u")
  t.screen.type("/srv/a/b")
  t.screen.press("enter")
  await tick(5)
  t.screen.settle()
  assert.deepEqual(t.made(), [])
  assert.match(t.text(), /\+ Create b {2}\/srv\/a\/b/)
  await t.press("enter")
  assert.deepEqual(t.made(), [["/srv/a/b", true]])
})

test("makes a new folder where it is, by a row, a key or a click", async () => {
  const t = open()
  await tick()
  t.screen.settle()
  assert.match(t.text(), /\+ New folder…/)
  // From the top row, up goes round to it.
  await t.press("home", "end", "up", "up")
  assert.equal(t.on(), "new /home/dev/code")
  await t.press("enter")
  assert.match(t.text(), /New folder on devbox[\s\S]*Type a name for the new folder\./)
  assert.deepEqual(t.rows(), [])
  // Enter with no name does nothing, and names that are like others find none of them.
  await t.press("enter")
  await t.type("sho")
  assert.deepEqual(t.rows(), ["create /home/dev/code/sho"])
  assert.match(t.text(), /\+ Create sho {2}\/home\/dev\/code\/sho/)
  await t.type("p")
  assert.deepEqual(t.rows(), ["folder shop"])
  assert.match(t.text(), /This folder is already there\./)
  await t.type(" two")
  await t.press("enter")
  assert.deepEqual(t.made(), [["/home/dev/code/shop two", true]])
  assert.equal(t.app.browser, null)
})

test("escape and backspace go back from naming a folder to where it was", async () => {
  const t = open()
  await tick()
  await t.type("blog/")
  assert.match(t.text(), /New folder…/)
  await t.press("alt+n")
  await t.type("trip")
  await t.press("escape")
  assert.equal(t.path(), "/home/dev/code/blog/")
  assert.equal(t.browser().naming, false)
  const y = t.screen.screen().findIndex((line) => line.includes("alt+n new folder"))
  t.screen.click((t.screen.screen()[y]?.indexOf("alt+n") ?? 0) + 1, y)
  t.screen.settle()
  assert.equal(t.browser().naming, true)
  await t.press("backspace")
  assert.equal(t.browser().naming, false)
  assert.equal(t.path(), "/home/dev/code/blog/")
  await t.press("escape")
  assert.equal(t.app.browser, null)
  assert.deepEqual(t.made(), [])
})

test("what is typed already names the new folder", async () => {
  const t = open()
  await tick()
  await t.type("blo")
  await t.press("alt+n")
  assert.deepEqual(t.rows(), ["create /home/dev/code/blo"])
  await t.type("/deep")
  await t.press("enter")
  assert.deepEqual(t.made(), [["/home/dev/code/blo/deep", true]])
})

test("a folder that is a project starts a thread there instead", async () => {
  const t = open()
  await tick()
  await t.type("shop")
  assert.match(t.text(), /\+ New thread in Shop {2}already a project/)
  await t.press("enter")
  assert.deepEqual(t.made(), [])
  assert.equal(t.app.draft?.projectId, "p1")
  assert.equal(t.app.browser, null)
})

test("shows hidden folders when asked for", async () => {
  const t = open()
  await tick()
  await t.press("ctrl+u")
  await t.type("~/Downloads/")
  assert.match(t.text(), /1 hidden folder\. Type \. to see it\./)
  await t.type(".")
  assert.deepEqual(t.rows(), ["folder .trash"])
})

test("says what went wrong, and keeps the place", async () => {
  const t = open()
  await tick()
  await t.press("ctrl+u")
  await t.type("/srv/file.txt/")
  assert.match(t.text(), /That is a file, not a folder\./)
  await t.press("ctrl+u")
  await t.type("/srv/www/")
  t.session.disk = null
  t.session.refuse = "Workspace /srv/www is a worktree."
  await t.press("enter")
  assert.match(t.text(), /Workspace \/srv\/www is a worktree\./)
  assert.equal(t.path(), "/srv/www/")
  assert.equal(t.app.toast, null)
  // The next listing fails, and enter asks again.
  await t.press("ctrl+u")
  await t.type("~/")
  assert.match(t.text(), /enter try again/)
  t.session.refuse = ""
  t.session.disk = disk()
  await t.press("enter")
  assert.equal(t.on(), "add /home/dev")
})

test("a late answer does not move a person who has gone on", async () => {
  const t = open()
  t.screen.press("ctrl+u")
  t.screen.type("/srv/")
  await tick(5)
  assert.deepEqual(t.rows(), ["add /srv", "folder www", "new /srv"])
  t.app.addProject()
  t.screen.settle()
  t.screen.press("escape")
  await tick(5)
  assert.equal(t.app.browser, null)
})

test("the mouse opens, adds, scrolls and closes", async () => {
  const t = open()
  await tick()
  t.screen.settle()
  const click = async (label: string) => {
    const y = t.screen.screen().findIndex((line) => line.includes(label))
    const x = t.screen.screen()[y]?.indexOf(label) ?? 0
    t.screen.click(x + 1, y)
    await tick()
    t.screen.settle()
  }
  await click("blog/")
  assert.equal(t.path(), "/home/dev/code/blog/")
  await click("← up")
  assert.equal(t.path(), "/home/dev/code/")
  await click("photos/")
  await click("Add photos")
  assert.deepEqual(t.made(), [])
  t.app.addProject()
  t.screen.settle()
  t.screen.click(0, 31)
  assert.equal(t.app.browser, null)
})

test("starts from the folder set in T3 Code", async () => {
  const t = open(roots, { addProjectBaseDirectory: "~/code" })
  await tick()
  assert.equal(t.path(), "~/code/")
  assert.equal(t.on(), "folder blog")
})

test("a long path keeps its end in view, and small screens hold", async () => {
  const deep = `/home/dev/code/${"nested-folder/".repeat(9)}last`
  const t = open()
  await tick()
  t.screen.input(`\x1b[200~${deep}\x1b[201~`)
  await tick()
  t.screen.settle()
  assert.match(t.text(), /nested-folder\/last/)
  await t.press("home")
  assert.match(t.text(), /│ {2}\/home\/dev\/code\/nested/)
  for (const size of [[80, 24], [50, 12], [30, 8], [12, 4], [3, 2]] as [number, number][]) {
    const small = open(roots, {}, size)
    await tick()
    await small.press("down", "enter", "left", "ctrl+u", "escape")
    assert.equal(small.screen.screen().length, size[1])
  }
})

test("add project stays in reach while searching projects, and working threads are in the palette", async () => {
  const t = start(110, 32, { threads: [threadRow("t1", "Read the port"), threadRow("t2", "Retry webhooks", { status: "running" })] })
  t.session.disk = disk()
  t.screen.press("ctrl+n")
  t.screen.press("ctrl+n")
  t.screen.type("zzz")
  assert.match(t.text(), /Add project…/)
  t.screen.press("enter")
  assert.ok(t.app.browser)
  t.screen.press("escape")
  t.screen.press("ctrl+k")
  t.screen.type("webhooks")
  assert.match(t.text(), /Retry webhooks +shop +working/)
})

test("takes the typing when it is opened from the palette, and gives it back", async () => {
  const t = start()
  t.session.disk = disk()
  t.stream(snapshot("t1", []))
  t.screen.press("ctrl+k")
  t.screen.type("add proj")
  t.screen.press("enter")
  await tick()
  t.screen.settle()
  t.screen.type("blo")
  assert.equal(t.app.browser?.editor.value, "/home/dev/blo")
  assert.equal(t.app.editor.value, "")
  t.screen.press("escape")
  t.screen.type("hi")
  assert.equal(t.app.editor.value, "hi")
})
