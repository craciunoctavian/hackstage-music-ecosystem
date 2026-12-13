// Build static assets outside the Next server bundle. Only --index reads local analysis caches.
import { createHash } from "node:crypto"
import { constants } from "node:fs"
import { copyFile, lstat, mkdir, readFile, readdir, unlink, writeFile } from "node:fs/promises"
import { basename, extname, join } from "node:path"

const indexPath = "dataset/index.json"
const output = "public/__dna"
const audio = join(output, "audio")
const update = process.argv.includes("--index")
const hash = data => createHash("sha256").update(data).digest("hex")
const version = hash(Buffer.concat(await Promise.all(
  ["lib/dna/signal.ts", "lib/dna/discovery.ts", "scripts/dna-audio.py"].map(path => readFile(path))
)))
async function json(path) {
  try {
    return JSON.parse(await readFile(path, "utf8"))
  } catch (error) {
    if (error.code === "ENOENT") return null
    throw error
  }
}
const previous = await json(indexPath)
const entries = {}
const catalog = []
const discovery = []
const assets = new Set()
await mkdir(audio, { recursive: true })
const files = await readdir("dataset", { withFileTypes: true })
for (const file of files.sort((a, b) => a.name.localeCompare(b.name, "en"))) {
  const name = file.name
  if (!file.isFile() || name.startsWith(".") || !/\.(mp3|wav|flac|ogg|m4a|aac)$/i.test(name)) continue
  const path = join("dataset", name)
  const { size, mtimeMs } = await lstat(path)
  if (size < 44 || size > 96 * 1024 ** 2) throw new Error("Invalid dataset file size: " + name)
  const digest = hash(await readFile(path))
  const ext = extname(name)
  const asset = digest + ext.toLowerCase()
  if (assets.has(asset)) continue
  assets.add(asset)
  await copyFile(path, join(audio, asset), constants.COPYFILE_FICLONE)
  // Git checkouts change mtimes and sometimes Unicode normalization. Match analysis by content.
  const cached = previous?.version === version ? previous.entries[digest] : undefined
  let { dna, discovery: profile, voice, method } = cached ?? {}
  if (update) {
    const index = await json(join(".music-dna", "index", name + ".json"))
    if (index?.version === 2 && index.size === size && index.mtimeMs === mtimeMs && index.discoveryVersion === 1) {
      dna = index.dna
      profile = index.discovery
    }
    const stems = await json(join(".music-dna", "stems", name, "profile.json"))
    if (stems?.version === 1 && stems.size === size && stems.modified === Math.floor(mtimeMs)) {
      voice = stems.voice
      method = stems.method || "Demucs"
    }
  }
  if (dna) entries[digest] = { dna, discovery: profile, voice, method }
  const role = /^my[ _-]?song/i.test(name) ? "Song" : /^instr[-_ ]/i.test(name) ? "Beat" : "Reference"
  const item = { src: "/__dna/audio/" + asset, title: basename(name, ext).normalize("NFC"), role }
  catalog.push({ ...item, size, dna, voice, method })
  discovery.push({ ...item, duration: dna?.duration, discovery: profile })
}
for (const name of await readdir(audio)) {
  if (/^[a-f0-9]{64}\.[a-z0-9]+$/.test(name) && !assets.has(name)) await unlink(join(audio, name))
}
const order = ["Song", "Reference", "Beat"]
const byRole = (a, b) => order.indexOf(a.role) - order.indexOf(b.role)
await writeFile(join(output, "catalog.json"), JSON.stringify(catalog.sort(byRole)))
await writeFile(join(output, "discovery.json"), JSON.stringify(discovery.sort(byRole)))
if (update) {
  const lines = Object.keys(entries).sort().map(key => JSON.stringify(key) + ":" + JSON.stringify(entries[key]))
  await writeFile(indexPath, '{"version":"' + version + '","entries":{\n' + lines.join(",\n") + '\n}}\n')
}
console.log("Demo dataset:", catalog.length, "recordings,", Object.keys(entries).length, "pre-analyzed")
