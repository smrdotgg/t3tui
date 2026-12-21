// Serves a folder of release files, to try the installers: node scripts/serve.mjs <folder> <port>
import { readFile } from "node:fs/promises"
import { createServer } from "node:http"
import { basename, join } from "node:path"

const [folder = "release", port = "8123"] = process.argv.slice(2)
createServer(async (request, response) => {
  const name = basename(request.url ?? "")
  const file = await readFile(join(folder, name)).catch(() => null)
  // The type GitHub gives every release file.
  response.writeHead(file === null ? 404 : 200, { "content-type": "application/octet-stream" })
  response.end(file ?? "")
}).listen(Number(port), "127.0.0.1")
