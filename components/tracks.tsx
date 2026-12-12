"use client"

import Image from "next/image"
import Link from "next/link"
import * as Menu from "@radix-ui/react-dropdown-menu"
import { Dna, Ellipsis, Heart, ListPlus, Pause, Play, UserRound } from "lucide-react"
import { artists, byline, clock, type Track } from "@/lib/music"
import { useCurrentTrack, useHubActions, useLikes, usePlaying } from "./hub-context"

export function Avatar({ id }: { id: number }) {
  return <Image unoptimized src={"/art/artist-" + id + ".webp"} alt="" width={300} height={300} className="avatar" />
}

export function Cover({ track }: { track: Track }) {
  return <Image unoptimized src={track.cover} alt="" width={307} height={307} className="cover" />
}

export function PlayIcon({ active, size = 17 }: { active: boolean; size?: number }) {
  const Icon = active ? Pause : Play
  return <Icon size={size} fill="currentColor" className={active ? "" : "ml-0.5"} />
}

export function Like({ track }: { track: Track }) {
  const { like } = useHubActions()
  const likes = useLikes()
  const liked = likes.includes(track.id)
  return <button aria-pressed={liked} className="control" aria-label={"Like " + track.title} onClick={() => like(track)}>
    <Heart size={20} fill={liked ? "currentColor" : "none"} />
  </button>
}

function TrackMenu({ track }: { track: Track }) {
  const { open, like } = useHubActions()
  const likes = useLikes()
  return (
    <Menu.Root>
      <Menu.Trigger aria-label={"More options for " + track.title} className="dots"><Ellipsis size={19} /></Menu.Trigger>
      <Menu.Portal>
        <Menu.Content align="end" sideOffset={4} className="popup">
          <Menu.Item onSelect={() => like(track)}><Heart />{likes.includes(track.id) ? "Unlike" : "Like track"}</Menu.Item>
          <Menu.Item onSelect={() => open({ kind: "add", track })}><ListPlus />Add to playlist</Menu.Item>
          {!track.reviewProjectId && <Menu.Item asChild><Link href={"/music-dna?track=" + encodeURIComponent(String(track.id))}><Dna />Analyze in Music DNA</Link></Menu.Item>}
          {track.credits.map(id => <Menu.Item key={id} onSelect={() => open({ kind: "artist", id })}>
            <UserRound />View {artists[id].name}
          </Menu.Item>)}
        </Menu.Content>
      </Menu.Portal>
    </Menu.Root>
  )
}

export function TrackGrid({ items, preview = false }: { items: Track[]; preview?: boolean }) {
  const { play } = useHubActions()
  const current = useCurrentTrack()
  const playing = usePlaying()
  return (
    <div className={"tiles" + (preview ? " preview" : "")}>
      {items.map(track => {
        const active = playing && track === current
        return (
          <article key={track.id} className="tile">
            <button type="button" className="block w-full text-left" onClick={() => play(track, items)}
              aria-label={(active ? "Pause " : "Play ") + track.title}>
              <span className="art"><Cover track={track} />
                <span className={"hover-play" + (active ? " visible-play" : "")}><PlayIcon active={active} /></span>
              </span>
              <strong className="tile-title">{track.title}</strong>
              <span className="subtitle">{byline(track)}</span>
            </button>
            <TrackMenu track={track} />
          </article>
        )
      })}
    </div>
  )
}

export function SongList({ items }: { items: Track[] }) {
  const { play } = useHubActions()
  const current = useCurrentTrack()
  const playing = usePlaying()
  return items.map(track => (
    <div className="song" key={track.id}>
      <button onClick={() => play(track, items)}>
        <Cover track={track} />
        <span className="min-w-0 flex-1">
          <strong className={current === track ? "text-primary-light" : ""}>{track.title}</strong>
          <span className="subtitle">{byline(track)}</span>
        </span>
        <span className="text-xs tabular-nums text-muted-foreground">{clock(track.duration)}</span>
        <PlayIcon active={playing && current === track} size={14} />
      </button>
      <Like track={track} />
    </div>
  ))
}
