// Optional desktop demo with live folder refresh and separated stem playback.
import next from "next"
import { createServer } from "node:http"
import { createReadStream } from "node:fs"
import { readdir, readFile, lstat } from "node:fs/promises"
import { extname, join, resolve, basename } from "node:path"
import { createHash, createHmac, randomUUID } from "node:crypto"
import { pipeline } from "node:stream/promises"

const port = Number(process.env.DNA_PORT || 3037)
const host = "localhost:" + port
const origin = "http://" + host
process.env.HACKSTAGE_ORIGIN = origin
process.env.DNA_LOCAL_SESSION = "1"
process.env.NODE_ENV = "production"
const folder = resolve("dataset")
const types = {
  ".mp3": "audio/mpeg",
  ".wav": "audio/wav",
  ".flac": "audio/flac",
  ".m4a": "audio/mp4",
  ".ogg": "audio/ogg",
  ".aac": "audio/aac",
}
const files = new Map()
const secret = randomUUID()
// A fresh checkout has portable analysis but no machine-specific timestamps or stems.
const bundled = new Map()
const catalogFiles = await readFile("public/__dna/catalog.json", "utf8").then(JSON.parse)
const hooks = await readFile("public/__dna/discovery.json", "utf8").then(JSON.parse)
for (const item of catalogFiles) bundled.set(item.src, item)
for (const item of hooks) {
  const match = bundled.get(item.src)
  if (match) match.discovery = item.discovery
}
async function metadata(path) {
  try {
    const info = await lstat(path)
    if (info.isFile() && info.size < 1024 * 1024) return JSON.parse(await readFile(path, "utf8"))
  } catch {
    return null
  }
}
async function register(path) {
  const info = await lstat(path)
  if (!info.isFile() || info.size > 96 * 1024 * 1024) return
  const src =
    "/__dna/audio/" +
    createHmac("sha256", secret)
      .update(JSON.stringify([path, info.size, info.mtimeMs]))
      .digest("hex")
  const ext = extname(path)
  if (!files.has(src)) files.set(src, { path, type: types[ext.toLowerCase()], size: info.size, modified: info.mtimeMs })
  return { src, title: basename(path, ext), size: info.size }
}
async function catalog(discoveryOnly = false) {
  const list = []
  const nextFiles = new Set()
  if (!(await lstat(folder)).isDirectory()) throw new Error("Expected a local dataset directory")
  for (const de of await readdir(folder, { withFileTypes: true })) {
    const ext = extname(de.name).toLowerCase()
    if (!de.isFile() || !Object.hasOwn(types, ext)) continue
    const track = await register(join(folder, de.name))
    if (!track) continue
    nextFiles.add(track.src)
    const role = /^my[ _-]?song/i.test(de.name) ? "Song" : /^instr[-_ ]/i.test(de.name) ? "Beat" : "Reference"
    const dir = resolve(".music-dna", "stems", de.name)
    const file = files.get(track.src)
    const { modified } = file
    const index = await metadata(join(".music-dna", "index", de.name + ".json"))
    const current = index?.version === 2 && index.size === track.size && index.mtimeMs === modified
    if (!current && file.bundled === undefined) {
      const digest = createHash("sha256").update(await readFile(file.path)).digest("hex")
      file.bundled = bundled.get("/__dna/audio/" + digest + ext) ?? null
    }
    track.dna = current ? index.dna : file.bundled?.dna
    if (discoveryOnly) {
      list.push({ src: track.src, title: track.title, role, duration: track.dna?.duration,
        discovery: current && index.discoveryVersion === 1 ? index.discovery : file.bundled?.discovery })
      continue
    }
    track.voice = file.bundled?.voice
    track.method = file.bundled?.method
    const profile = await metadata(join(dir, "profile.json"))
    if (profile?.version === 1 && profile.size === track.size && profile.modified === Math.floor(modified)) {
      track.voice = profile.voice
      track.method = profile.method || "Demucs"
      if (profile.full) {
        const vocals = await register(join(dir, "vocals.wav")).catch(() => null)
        const backing = await register(join(dir, "backing.wav")).catch(() => null)
        if (vocals && backing) {
          track.vocals = vocals
          track.backing = backing
          nextFiles.add(vocals.src)
          nextFiles.add(backing.src)
        }
      }
    }
    list.push({ ...track, role })
  }
  if (!discoveryOnly) for (const src of files.keys()) if (!nextFiles.has(src)) files.delete(src)
  const order = ["Song", "Reference", "Beat"]
  return list.sort((a, b) => order.indexOf(a.role) - order.indexOf(b.role) || a.title.localeCompare(b.title))
}
const count = (await catalog()).length
const app = next({ dev: false, hostname: "localhost", port })
const handle = app.getRequestHandler()
await app.prepare()
function deny(res, status = 404) {
  res.writeHead(status)
  res.end()
}
const server = createServer(async (req, res) => {
  try {
    if (req.headers.host !== host) return deny(res, 403)
    if (!req.url.startsWith("/__dna/")) return await handle(req, res)
    res.setHeader("Cache-Control", "private, no-store")
    res.setHeader("Cross-Origin-Resource-Policy", "same-origin")
    res.setHeader("X-Content-Type-Options", "nosniff")
    if (
      req.headers["sec-fetch-site"] !== "same-origin" ||
      (req.headers.origin && req.headers.origin !== origin)
    )
      return deny(res, 403)
    if (["/__dna/catalog.json", "/__dna/discovery.json"].includes(req.url) && req.method === "GET") {
      res.setHeader("Content-Type", "application/json")
      return res.end(JSON.stringify(await catalog(req.url === "/__dna/discovery.json")))
    }
    const file = files.get(req.url)
    if (!file || !["GET", "HEAD"].includes(req.method)) return deny(res)
    const info = await lstat(file.path)
    if (!info.isFile() || file.size !== info.size || file.modified !== info.mtimeMs || file.size < 44)
      return deny(res)
    const { size } = info,
      range = req.headers.range
    const m = /^bytes=(\d+)-(\d*)$/.exec(range || "")
    const start = m ? Number(m[1]) : 0,
      end = m?.[2] ? Math.min(Number(m[2]), size - 1) : size - 1
    if (start > end || start >= size) return deny(res, 416)
    if (m) res.setHeader("Content-Range", "bytes " + start + "-" + end + "/" + size)
    res.writeHead(m ? 206 : 200, {
      "Content-Type": file.type,
      "Content-Length": end - start + 1,
      "Accept-Ranges": "bytes",
    })
    if (req.method === "HEAD") return res.end()
    await pipeline(createReadStream(file.path, { start, end }), res)
  } catch {
    if (!res.headersSent) deny(res)
    else res.end()
  }
})
server.listen(port, "127.0.0.1", () =>
  console.log("Music DNA · " + count + " local recordings · " + origin + "/music-dna?dataset=local", "\nFan Discovery · " + origin + "/discover?dataset=local")
)
