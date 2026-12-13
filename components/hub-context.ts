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

export interface HubActions {
  play: (track: Track, list?: Track[]) => void
  togglePlayback: () => void
  playHook: (track: Track, start: number, duration: number) => void
  stopHook: () => void
  closeDataset: () => void
  playFullSong: (track: Track) => void
  audio: RefObject<HTMLAudioElement | null>
  reviewPlay: (track: Track, options?: ReviewPlaybackOptions) => void
  stopReview: (projectId: string) => void
  like: (track: Track) => void
  open: (panel: Panel | null) => void
}

export const ActionsContext = createContext<HubActions | null>(null)
export function useHubActions() {
  const actions = useContext(ActionsContext)
  if (!actions) throw new Error("Missing MusicHub")
  return actions
}

// Each value changes independently. In particular, pausing does not change
// the current track, queue, recents, or any of the library subscriptions.
function subscription<T>() {
  const context = createContext<T | undefined>(undefined)
  function useValue() {
    const value = useContext(context)
    if (value === undefined) throw new Error("Missing MusicHub")
    return value
  }
  return [context.Provider, useValue] as const
}

export const [CurrentTrackProvider, useCurrentTrack] = subscription<Track>()
export const [PlayingProvider, usePlaying] = subscription<boolean>()
export const [DiscoveryHookProvider, useDiscoveryHook] = subscription<DiscoveryHook | null>()
export const [QueueProvider, useQueue] = subscription<Track[]>()
export const [RecentProvider, useRecent] = subscription<Track[]>()
export const [LibraryProvider, useLibrary] = subscription<Track[]>()
export const [PlaylistsProvider, usePlaylists] = subscription<Playlist[]>()
export const [LikesProvider, useLikes] = subscription<TrackId[]>()
