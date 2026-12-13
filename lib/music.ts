export const artists = [
  { name: "Octi", role: "Artist & producer", genre: "Electronica" },
  { name: "Luna Rae", role: "Vocalist", genre: "Alt-pop" },
  { name: "Kairo", role: "Artist", genre: "R&B" },
  { name: "Ivy Rose", role: "Songwriter", genre: "Indie pop" },
  { name: "NØVA", role: "Producer", genre: "House" },
  { name: "Mika Lin", role: "DJ", genre: "Synthwave" },
  { name: "Elias Cole", role: "Producer", genre: "Ambient" },
  { name: "Zaya", role: "Vocalist", genre: "Soul" },
]

export type TrackId = number | string
export type Track = {
  id: TrackId
  title: string
  credits: number[]
  cover: string
  src: string
  duration: number
  bpm?: number
  key?: string
  reviewProjectId?: string
  reviewVersionId?: string
}

function demo(id: number, title: string, credits: number[], duration: number, bpm: number, key: string): Track {
  return { id, title, credits, duration, bpm, key, src: "/audio/" + id + ".mp3", cover: "/art/" + id + ".webp" }
}

export const tracks = [
  demo(0, "Midnight Echoes", [0, 1], 155, 124, "F♯ minor"),
  demo(1, "After Hours", [2], 163, 94, "D minor"),
  demo(2, "Liquid Sky", [4], 171, 112, "A minor"),
  demo(3, "Neon Drive", [5, 0], 150, 128, "E minor"),
  demo(4, "Solar Flare", [6], 145, 106, "G minor"),
  demo(5, "Out of Reach", [1], 181, 85, "F minor"),
  demo(6, "Monochrome", [0, 6], 160, 120, "E♭ minor"),
  demo(7, "Undertow", [7], 157, 98, "A♭ minor"),
  demo(8, "In Bloom", [3], 166, 116, "B♭ minor"),
]

export const projects = [
  { track: tracks[0], stage: "Mixing", updated: "2 hours ago" },
  { track: tracks[3], stage: "Production", updated: "Yesterday" },
  { track: tracks[6], stage: "Mastering", updated: "3 days ago" },
]

export type Playlist = { name: string; ids: TrackId[] }
export const initialPlaylists: Playlist[] = [
  { name: "Late Night", ids: [3, 5, 1] },
  { name: "Studio Refs", ids: [7, 2, 0] },
  { name: "Inspiration", ids: [8, 4, 6] },
]

// Local previews have session-only IDs. Never restore one onto a different file.
export function catalogPreferences(likes: unknown, playlists: unknown, includeCloud = false) {
  function catalogIds(ids: unknown) {
    if (!Array.isArray(ids)) return []
    return [...new Set(ids.filter((id): id is TrackId =>
      (Number.isInteger(id) && id >= 0 && id < tracks.length) ||
      (includeCloud && typeof id === "string" && /^[a-f0-9-]{36}\.[a-z0-9]{2,4}$/.test(id))
    ))]
  }
  const lists = Array.isArray(playlists) ? playlists : initialPlaylists
  return {
    likes: catalogIds(likes),
    playlists: lists.flatMap((list): Playlist[] => {
      if (typeof list?.name !== "string" || !list.name.trim()) return []
      return [{ name: list.name.trim(), ids: catalogIds(list.ids) }]
    }),
  }
}

export function toggleTrack(ids: TrackId[], id: TrackId) {
  return ids.includes(id) ? ids.filter(item => item !== id) : [...ids, id]
}

// Extensionless URLs are issued by the optional desktop stem server.
export function isDatasetSource(src: unknown): src is string {
  return typeof src === "string" && /^\/__dna\/audio\/[a-f0-9]{64}(?:\.(?:mp3|wav|flac|ogg|m4a|aac))?$/.test(src)
}

export function trackSource(track: Track) {
  if (track.reviewProjectId) return track.src.startsWith("/api/review/stem/") ? "stem" : "mix"
  if (track.src.startsWith("/__dna/audio/")) return track.src.includes(".") ? "dataset" : "local"
  if (track.src.startsWith("blob:")) return "local"
  if (track.src.startsWith("/api/audio/")) return "private"
  return "catalog"
}

export function byline(track: Track) {
  switch (trackSource(track)) {
    case "stem": return "Shared stem · members only"
    case "mix": return "Shared mix · members only"
    case "local": return "Local preview"
    case "dataset": return "Demo dataset"
    case "private": return "Private upload"
  }
  return track.credits.map(id => artists[id].name).join(", ")
}

export function searchMusic(library: Track[], query: string) {
  const normalize = (text: string) => text.toLowerCase().replaceAll("ø", "o")
  const needle = normalize(query.trim())
  const matches = (text: string) => normalize(text).includes(needle)
  return {
    songs: library.filter(t => matches(t.title + " " + byline(t))),
    people: artists.flatMap((artist, i) => matches(artist.name) ? [i] : []),
    work: projects.flatMap(({ track }, i) => matches(track.title) ? [i] : []),
  }
}

export function clock(seconds: number) {
  const s = Math.max(0, Math.floor(seconds))
  return Math.floor(s / 60) + ":" + String(s % 60).padStart(2, "0")
}

export function advance(queue: Track[], current: Track, step: 1 | -1, repeat: "off" | "all" | "one", ended: boolean) {
  if (ended && repeat === "one") return current
  const i = queue.indexOf(current) + step
  if (ended && repeat === "off" && i === queue.length) return
  return queue[(i + queue.length) % queue.length]
}

export function shuffled(queue: Track[], first: Track) {
  const rest = queue.filter(t => t !== first)
  for (let i = rest.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1))
    ;[rest[i], rest[j]] = [rest[j], rest[i]]
  }
  return [first, ...rest]
}
