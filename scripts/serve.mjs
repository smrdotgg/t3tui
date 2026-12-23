// Serves a folder of release files, to try the installers: node scripts/serve.mjs <folder> <port> [<seconds>]
// With seconds, an archive takes that long to send.
import { readFile } from "node:fs/promises"
import { createServer } from "node:http"
import { basename, join } from "node:path"

const [folder = "release", port = "8123", seconds = "0"] = process.argv.slice(2)
createServer(async (request, response) => {
  const name = basename(request.url ?? "")
  if (name === "latest") {
    // As if a version came out a little after somebody asked.
    await new Promise((done) => setTimeout(done, 4000))
    response.writeHead(302, { location: "/tag/v99.0.0" })
    response.end()
    return
  }
  const file = await readFile(join(folder, name)).catch(() => null)
  // The type GitHub gives every release file.
  response.writeHead(file === null ? 404 : 200, { "content-type": "application/octet-stream", ...(file === null ? {} : { "content-length": file.length }) })
  const parts = file !== null && /\.(gz|zip)$/.test(name) ? Number(seconds) * 50 : 0
  for (let part = 0; part < parts; part++) {
    response.write(file.subarray(Math.floor((file.length * part) / parts), Math.floor((file.length * (part + 1)) / parts)))
    await new Promise((done) => setTimeout(done, 20))
  }
  response.end(parts > 0 || file === null ? "" : file)
}).listen(Number(port), "127.0.0.1")
