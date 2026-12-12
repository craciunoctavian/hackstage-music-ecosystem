import { createContext, useContext } from "react"
import type { Track, TrackId, Playlist } from "@/lib/music"

export type Panel =
  | { kind: "artist" | "project" | "playlist"; id: number }
  | { kind: "add"; track: Track }
  | { kind: "new"; track?: Track }
  | { kind: "account" | "notifications" | "search" | "upload" | "queue" | "settings" | "expanded" }

export interface Hub {
  current: Track
  playing: boolean
  play: (track: Track, list?: Track[]) => void
  queue: Track[]
  recent: Track[]
  library: Track[]
  playlists: Playlist[]
  likes: TrackId[]
  like: (track: Track) => void
  open: (panel: Panel | null) => void
}

export const HubContext = createContext<Hub | null>(null)

export function useHub() {
  const value = useContext(HubContext)
  if (!value) throw new Error("Missing MusicHub")
  return value
}
