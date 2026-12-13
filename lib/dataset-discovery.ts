import { dnaSimilarity, type DiscoveryProfile } from "./dna/discovery"
import type { Track, TrackId } from "./music"

export type DatasetRole = "Song" | "Reference" | "Beat"
export type DatasetFile = {
  title: string
  src: string
  role: DatasetRole
  duration?: number
  discovery?: DiscoveryProfile
}
export type DatasetSong = {
  track: Track & { id: string }
  role: DatasetRole
  dna: DiscoveryProfile
  hook: DiscoveryProfile["hook"]
}

const registered = new WeakSet<Track>()

export function isDatasetTrack(track: Track) {
  return registered.has(track)
}

export function isDatasetFile(value: unknown): value is DatasetFile {
  if (!value || typeof value !== "object") return false
  const file = value as DatasetFile
  return typeof file.src === "string" && /^\/__dna\/audio\/[a-f0-9]{64}$/.test(file.src)
    && typeof file.title === "string" && !!file.title.trim()
    && ["Song", "Reference", "Beat"].includes(file.role)
}

// Only grant playback to the immutable object built from a local catalog entry.
// A copied object, an arbitrary URL or a public-looking ID cannot opt in.
export function datasetSong(file: DatasetFile): DatasetSong | null {
  const { duration, discovery: dna } = file
  if (!isDatasetFile(file) || !dna || !duration || !Number.isFinite(duration) || duration < 15 || duration > 600)
    return null
  const hook = dna.hook
  if (!hook || !Number.isFinite(hook.start) || !Number.isFinite(hook.duration)
      || hook.start < 0 || hook.duration < 15 || hook.duration > 30 || hook.start + hook.duration > duration
      || !Array.isArray(dna.bands) || dna.bands.length !== 7 || !dna.bands.every(Number.isFinite)
      || !Array.isArray(dna.waveform) || !dna.waveform.length || !dna.waveform.every(Number.isFinite)
      || !Number.isFinite(dna.rms) || !Number.isFinite(dna.motion)
      || (dna.tempo !== null && !(Number.isFinite(dna.tempo) && dna.tempo > 0))
      || (dna.key !== null && typeof dna.key !== "string")
      || (dna.loudness !== null && !Number.isFinite(dna.loudness))) return null
  const title = file.title.replace(/_/g, " ").replace(/\s+/g, " ").trim()
  const cover = Math.abs(Math.round(dna.motion * 100)) % 9
  const track = Object.freeze({
    id: file.src, src: file.src, title, duration, credits: [], cover: `/art/${cover}.webp`,
  })
  registered.add(track)
  return { track, role: file.role, dna, hook }
}

export type DatasetFilter = DatasetRole | "All" | "Saved"
const normalize = (s: string) => s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/_/g, " ")

export function rankDataset(songs: DatasetSong[], filter: DatasetFilter, query: string,
  likes: TrackId[], dismissed: string[], finished: string[]) {
  const terms = normalize(query).trim().split(/\s+/)
  const saved = songs.filter(s => likes.includes(s.track.id) && !dismissed.includes(s.track.id))
  const heard = songs.filter(s => finished.includes(s.track.id) && !dismissed.includes(s.track.id))
  const skipped = songs.filter(s => dismissed.includes(s.track.id))
  const similarity = (item: DatasetSong, refs: DatasetSong[]) => refs.length
    ? refs.reduce((sum, ref) => sum + dnaSimilarity(item.dna, ref.dna), 0) / refs.length : 0
  return songs.filter(song => {
    if (filter === "Saved" ? !likes.includes(song.track.id) : filter !== "All" && filter !== song.role) return false
    const text = normalize([song.track.title, song.dna.key, song.role].join(" "))
    const tempo = song.dna.tempo
    // A track number in a title shouldn't match the first digit of every BPM.
    const bpm = tempo === null ? [] : [String(tempo), String(Math.round(tempo))]
    return !dismissed.includes(song.track.id) && terms.every(term => text.includes(term)
      || (bpm.length && (term === "bpm" || bpm.includes(term.replace(/bpm$/, "")))))
  }).map(song => ({
    song,
    score: 4 * similarity(song, saved) - 5 * similarity(song, skipped)
      + 1.5 * similarity(song, heard) - Number(finished.includes(song.track.id))
      - 2 * Number(filter !== "Saved" && likes.includes(song.track.id)),
  })).sort((a, b) => b.score - a.score).map(match => match.song)
}
