// Only the public catalog can enter this index. Do not enumerate user libraries,
// review projects or the private local Music DNA dataset.
import { createHash } from "node:crypto"
import { execFileSync } from "node:child_process"
import { lstat, readFile, rename, writeFile } from "node:fs/promises"
import { tracks } from "../lib/music.ts"
import { analyze } from "../lib/dna/signal.ts"
import { discoveryProfile } from "../lib/dna/discovery.ts"

const file = "lib/discovery-index.json"
const python = process.env.DNA_PYTHON || ".venv-dna/bin/python"
const hash = data => createHash("sha256").update(data).digest("hex")
const sources = ["lib/dna/signal.ts", "lib/dna/discovery.ts", "scripts/discovery-index.mjs", "scripts/dna-audio.py"]
const version = hash(Buffer.concat(await Promise.all(sources.map(path => readFile(path)))))
const previous = await readFile(file, "utf8").catch(() => "")
const cached = previous && !process.argv.includes("--force") ? JSON.parse(previous) : null
const entries = {}
for (const track of tracks) {
  if (!Number.isInteger(track.id) || track.src !== `/audio/${track.id}.mp3` || track.reviewProjectId || track.reviewVersionId)
    throw new Error("Invalid public discovery source")
  const path = "public" + track.src
  const stat = await lstat(path)
  if (!stat.isFile() || stat.size > 96 * 1024 ** 2) throw new Error("Invalid public audio file " + path)
  const digest = hash(await readFile(path))
  if (cached?.version === version && cached.entries[track.id]?.digest === digest) {
    entries[track.id] = cached.entries[track.id]
    continue
  }
  console.log("Analyzing", track.title)
  let buffer
  try {
    buffer = execFileSync(python, ["scripts/dna-audio.py", "decode-public", track.id + ".mp3"], { maxBuffer: 215 * 1024 ** 2 })
  } catch (error) {
    throw new Error("Public audio changed. Set DNA_PYTHON to a Python with numpy, soundfile and soxr installed.", { cause: error })
  }
  const stereo = buffer.readUInt32LE(0) === 2
  const pcm = new Float32Array(buffer.buffer, buffer.byteOffset + 4, (buffer.length - 4) / 4)
  const left = stereo ? pcm.subarray(0, pcm.length / 2) : pcm
  const right = stereo ? pcm.subarray(pcm.length / 2) : undefined
  const profile = discoveryProfile(analyze(left, right, 44100), left, right)
  if (profile.hook.start + profile.hook.duration > track.duration)
    throw new Error("Update catalog duration for " + track.title)
  entries[track.id] = { digest, ...profile }
}
const output = JSON.stringify({ version, entries }, null, 2).replace(/\[\s+([\d.,\s]+)\s+\]/g, (_, values) =>
  "[" + values.replace(/\s/g, "") + "]") + "\n"
if (output !== previous) {
  const temp = file + "." + process.pid + ".tmp"
  await writeFile(temp, output)
  await rename(temp, file)
}
console.log("Public discovery index ready:", tracks.length, "tracks")
