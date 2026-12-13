import { isDatasetSource, type Track } from "../music"
import type { VocalFeatures } from "./vocal"
import type { DiscoveryProfile } from "./discovery"
import type { Dna } from "./signal"
import { wav } from "./audio"

const limit = 96 * 1024 * 1024
export const isAudio = (file: File) => /\.(mp3|wav|flac|m4a|ogg|aac|webm|opus)$/i.test(file.name)
export function makeTrack(file: File, url: string): Track {
  return {
    id: url,
    src: url,
    title: file.name.replace(/\.[^.]*$/, "").slice(0, 120),
    cover: "/art/6.webp",
    duration: 0,
    credits: [],
  }
}

// Keep the original file only for the first analysis after a successful private upload.
// Track identity scopes it to this session. Later visits use the authenticated audio route.
const originals = new WeakMap<Track, File>()
export function prepareUploadAnalysis(track: Track, file: File) {
  originals.set(track, file)
}

async function audioBytes(track: Track, signal: AbortSignal) {
  signal.throwIfAborted()
  const file = originals.get(track)
  if (file) {
    originals.delete(track)
    return file.arrayBuffer()
  }
  const res = await fetch(track.src, { signal, cache: "no-store", credentials: "same-origin" })
  if (!res.ok) throw new Error("Could not read the recording.")
  if (Number(res.headers.get("content-length")) > limit) throw new Error("Choose a file up to 96 MiB.")
  return res.arrayBuffer()
}

async function decode(track: Track, signal: AbortSignal, rate: number) {
  if (track.reviewProjectId) throw new Error("Choose a recording in My Library.")
  if (track.duration > 600) throw new Error("Maximum recording length is 10 minutes.")
  const bytes = await audioBytes(track, signal)
  if (bytes.byteLength < 44 || bytes.byteLength > limit) throw new Error("Incomplete file or over 96 MiB.")
  signal.throwIfAborted()
  const ctx = new OfflineAudioContext(2, 1, rate)
  const buf = await ctx.decodeAudioData(bytes).catch(() => {
    throw new Error("Cannot decode this recording.")
  })
  signal.throwIfAborted()
  if (buf.duration > 600 || buf.duration < 3 || buf.numberOfChannels > 2)
    throw new Error("Choose 3 seconds to 10 minutes of mono or stereo audio.")
  return buf
}

type Stems = { center: ArrayBuffer; backing: ArrayBuffer }
// New recordings may not yet have a precomputed hook.
export async function processDatasetHook(src: string, signal: AbortSignal) {
  if (!isDatasetSource(src)) throw new Error("Invalid dataset file")
  const buf = await decode({ src, id: src, duration: 0, credits: [], title: "", cover: "" }, signal, 44100)
  const left = buf.getChannelData(0).slice()
  const right = buf.numberOfChannels > 1 ? buf.getChannelData(1).slice() : undefined
  const discovery = await runJob<DiscoveryProfile>({ left, right, rate: buf.sampleRate, discovery: true },
    right ? [left.buffer, right.buffer] : [left.buffer], signal)
  return { duration: buf.duration, discovery }
}

export async function processTrack(track: Track, signal: AbortSignal, split?: false): Promise<Dna>
export async function processTrack(track: Track, signal: AbortSignal, split: true): Promise<Stems>
export async function processTrack(track: Track, signal: AbortSignal, split = false) {
  const buf = await decode(track, signal, 44100)
  const left = buf.getChannelData(0).slice(),
    right = buf.numberOfChannels > 1 ? buf.getChannelData(1).slice() : undefined
  return runJob<Dna | Stems>({ left, right, rate: buf.sampleRate, split },
    right ? [left.buffer, right.buffer] : [left.buffer], signal)
}

function runJob<T>(data: object, transfer: Transferable[], signal: AbortSignal) {
  signal.throwIfAborted()
  return new Promise<T>((resolve, reject) => {
    const worker = new Worker(new URL("./worker.ts", import.meta.url), { type: "module" })
    const done = () => {
      worker.terminate()
      signal.removeEventListener("abort", cancel)
    }
    const cancel = () => {
      done()
      reject(new DOMException("Cancelled", "AbortError"))
    }
    signal.addEventListener("abort", cancel, { once: true })
    worker.onmessage = ({ data }) => {
      done()
      if (data.error) reject(new Error(data.error))
      else resolve(data.result)
    }
    worker.onerror = () => {
      done()
      reject(new Error("Audio worker failed. Reload and retry."))
    }
    try {
      worker.postMessage(data, transfer)
    } catch (error) {
      done()
      reject(error)
    }
  })
}

export async function monoAudio(track: Track, signal: AbortSignal) {
  const b = await decode(track, signal, 16000)
  if (b.duration > 440) throw new Error("Cloud analysis supports recordings up to 7 min 20 s.")
  const left = b.getChannelData(0)
  if (b.numberOfChannels === 2) {
    const right = b.getChannelData(1)
    for (let i = 0; i < left.length; i++) left[i] = (left[i] + right[i]) / 2
  }
  return wav(left, 16000)
}

export async function processVocals(
  song: Track, source: File | Track, backing: Track | undefined, adlibs: File | undefined, signal: AbortSignal,
) {
  async function samples(input: Track | File) {
    signal.throwIfAborted()
    const file = input instanceof File ? input : null
    if (file && file.size > limit) throw new Error("Choose stems up to 96 MiB each.")
    const track = input instanceof File ? makeTrack(input, URL.createObjectURL(input)) : input
    try {
      const buf = await decode(track, signal, 16000)
      if (Math.abs(buf.duration-song.duration) > .1)
        throw new Error("Export each stem from the same start and end as the song.")
      const mono = buf.getChannelData(0).slice()
      if (buf.numberOfChannels === 2) {
        const right = buf.getChannelData(1)
        for (let i=0; i<mono.length; i++) mono[i] = (mono[i]+right[i])*.5
      }
      return mono
    } finally {
      if (file) URL.revokeObjectURL(track.src)
    }
  }
  const lead = await samples(source)
  const bed = backing && await samples(backing)
  const extras = adlibs && await samples(adlibs)
  const transfer: Transferable[] = [lead.buffer]
  if (bed) transfer.push(bed.buffer)
  if (extras) transfer.push(extras.buffer)
  return runJob<VocalFeatures>({ lead, bed, extras }, transfer, signal)
}
