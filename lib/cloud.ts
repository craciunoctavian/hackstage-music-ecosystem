import type { Track } from "./music"

export const roles = ["Artist", "Producer", "Sound engineer", "Songwriter", "DJ", "Manager", "Label", "Music fan"] as const
export type Profile = {
  display_name: string
  roles: string[]
  genre: string
  bio: string
}
export type Account = { id: string; email: string; profile: Profile | null }
export type Session = { configured: boolean; google: boolean; account: Account | null }
export type AudioRow = { file: string; title: string; duration: string | number }

export function readProfile(input: unknown): Profile | null {
  if (!input || typeof input !== "object") return null
  const { display_name: name, roles: selected, genre, bio } = input as Profile
  if (typeof name !== "string" || !name.trim() || name.trim().length > 60 ||
    typeof genre !== "string" || genre.length > 80 || typeof bio !== "string" || bio.length > 400 ||
    !Array.isArray(selected) || !selected.length || selected.some(role => !roles.some(r => r === role))) {
    return null
  }
  return { display_name: name.trim(), roles: [...new Set(selected)], genre: genre.trim(), bio: bio.trim() }
}

export const maxBytes = 50 * 1024 * 1024
export const audioTypes: Record<string, string> = {
  mp3: "audio/mpeg", wav: "audio/wav", m4a: "audio/mp4", flac: "audio/flac",
  ogg: "audio/ogg", webm: "audio/webm", aac: "audio/aac",
}

export function validFile(file: unknown): file is string {
  return typeof file === "string" &&
    /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}\.[a-z0-9]+$/.test(file) &&
    Object.hasOwn(audioTypes, file.slice(37))
}

export function cloudTrack(row: AudioRow): Track {
  const duration = Number(row.duration)
  return {
    id: row.file, title: row.title?.trim().slice(0, 120) || "Untitled track",
    credits: [], cover: "/art/6.webp", src: "/api/audio/" + row.file,
    duration: Number.isFinite(duration) && duration > 0 ? duration : 0,
  }
}
