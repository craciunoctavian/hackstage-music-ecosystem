// The same signal code runs in the browser worker and this local-only indexer.
import { mkdir, readdir, stat, rename, writeFile, readFile } from "node:fs/promises"
import { join } from "node:path"
import { execFileSync } from "node:child_process"
import { discoveryProfile } from "../lib/dna/discovery.ts"
import { analyze } from "../lib/dna/signal.ts"

const dir = ".music-dna/index"
await mkdir(dir, { recursive: true })
const python = process.env.DNA_PYTHON || ".venv-dna/bin/python"
const tracks = (await readdir("dataset", { withFileTypes: true }))
  .filter((d) => d.isFile() && /\.(wav|mp3|flac|ogg)$/i.test(d.name))
  .map((d) => d.name)
tracks.sort((a, b) => Number(/^my_song/i.test(b)) - Number(/^my_song/i.test(a)) || a.localeCompare(b))
let failed = 0
for (const [i, name] of tracks.entries()) {
  const input = join("dataset", name),
    file = join(dir, name + ".json")
  const { size, mtimeMs } = await stat(input)
  if (size > 96 * 1024 * 1024) continue
  let cachedDna
  if (!process.argv.includes("--force")) {
    const cached = await readFile(file, "utf8")
      .then(JSON.parse)
      .catch(() => null)
    if (cached?.version === 2 && cached.size === size && cached.mtimeMs === mtimeMs) {
      if (cached.discoveryVersion === 1) continue
      cachedDna = cached.dna
    }
  }
  try {
    const b = execFileSync(python, ["scripts/dna-audio.py", "decode", name], { maxBuffer: 215 * 1024 * 1024 })
    const stereo = b.readUInt32LE(0) === 2
    const pcm = new Float32Array(b.buffer, b.byteOffset + 4, (b.length - 4) / 4)
    const left = stereo ? pcm.subarray(0, pcm.length / 2) : pcm
    const right = stereo ? pcm.subarray(pcm.length / 2) : undefined
    const dna = cachedDna ?? analyze(left, right, 44100)
    const discovery = dna.duration >= 15 ? discoveryProfile(dna, left, right) : null
    await writeFile(file + ".tmp", JSON.stringify({ version: 2, size, mtimeMs, dna, discoveryVersion: 1, discovery }))
    await rename(file + ".tmp", file)
    console.log(
      i + 1,
      tracks.length,
      name,
      dna.tempo,
      dna.meters.integrated?.toFixed(1),
      dna.meters.truePeak.toFixed(1)
    )
  } catch (e) {
    console.error("Skipped", name, e.message.slice(0, 300))
    failed++
  }
}
console.log("Index complete", tracks.length - failed, "of", tracks.length)
if (failed) process.exitCode = 1
