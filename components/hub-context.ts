import { createContext, useContext, type RefObject } from "react"
import type { ReviewPlaybackOptions } from "../lib/review-playback"
import type { DiscoveryHook } from "../lib/discovery-playback"
import type { Track, TrackId, Playlist } from "@/lib/music"

export type Panel =
  | { kind: "artist" | "project" | "playlist"; id: number }
  | { kind: "add"; track: Track }
  | { kind: "new"; track?: Track }
  | { kind: "upload"; source?: "local" | "private" }
  | { kind: "account" | "notifications" | "search" | "queue" | "settings" | "expanded" }

export interface Hub {
  current: Track
  playing: boolean
  play: (track: Track, list?: Track[]) => void
  togglePlayback: () => void
  playHook: (track: Track, start: number, duration: number) => void
  stopHook: () => void
  playFullSong: (track: Track) => void
  hook: DiscoveryHook | null
  audio: RefObject<HTMLAudioElement | null>
  reviewPlay: (track: Track, options?: ReviewPlaybackOptions) => void
  stopReview: (projectId: string) => void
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
