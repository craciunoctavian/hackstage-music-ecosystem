"use client"

import { useCallback, useEffect, useRef, useState, type ReactNode } from "react"
import { advance, catalogPreferences, initialPlaylists, shuffled, toggleTrack, tracks, type Playlist, type Track, type TrackId } from "@/lib/music"
import { getUploads } from "@/lib/hub-client"
import { useAccount } from "./account"
import { HubContext, type Panel } from "./hub-context"
import { Navigation } from "./navigation"
import { Player } from "./player"
import { Panels } from "./panels"

export function MusicHub({ children }: { children: ReactNode }) {
  const { account } = useAccount()
  const accountId = account?.id
  const preferenceKey = accountId ? "hackstage-v1:" + accountId : "hackstage-v1"
  const audio = useRef<HTMLAudioElement>(null)
  const previews = useRef(new Set<string>())
  const [playing, setPlaying] = useState(false)
  const [current, setCurrent] = useState(tracks[0])
  const [library, setLibrary] = useState(tracks)
  const [recent, setRecent] = useState(tracks.slice(1))
  const [queue, setQueue] = useState(tracks)
  const [order, setOrder] = useState(tracks)
  const [shuffle, setShuffle] = useState(false)
  const [repeat, setRepeat] = useState<"off" | "all" | "one">("off")
  const [panel, open] = useState<Panel | null>(account && !account.profile ? { kind: "account" } : null)
  const [likes, setLikes] = useState<TrackId[]>([])
  const [playlists, setPlaylists] = useState(initialPlaylists)
  const [error, setError] = useState("")

  useEffect(() => {
    const frame = requestAnimationFrame(() => {
      try {
        const saved = localStorage.getItem(preferenceKey)
        if (saved) {
          const parsed = JSON.parse(saved)
          const data = catalogPreferences(parsed?.likes, parsed?.playlists, !!accountId)
          setLikes(data.likes)
          setPlaylists(data.playlists)
        }
      } catch {
        setError("Could not read saved music preferences.")
      }
    })
    return () => cancelAnimationFrame(frame)
  }, [accountId, preferenceKey])

  useEffect(() => {
    let active = true
    const el = audio.current
    const urls = previews.current
    if (accountId) getUploads(accountId).then(uploads => {
      if (active) setLibrary(old => [...uploads.filter(t => !old.some(item => item.id === t.id)), ...old])
    }).catch(() => {
      if (active) setError("Couldn’t load your private tracks. Refresh to try again.")
    })
    return () => {
      active = false
      el?.pause()
      urls.forEach(url => URL.revokeObjectURL(url))
      urls.clear()
    }
  }, [accountId])

  const setOutput = useCallback((volume: number, muted: boolean) => {
    const el = audio.current!
    el.volume = volume
    el.muted = muted
  }, [])

  function save(nextLikes: TrackId[], lists: Playlist[]) {
    setLikes(nextLikes)
    setPlaylists(lists)
    try {
      localStorage.setItem(preferenceKey, JSON.stringify(catalogPreferences(nextLikes, lists, !!accountId)))
    } catch {
      setError("Changes will only last for this session.")
    }
  }

  function like(track: Track) {
    save(toggleTrack(likes, track.id), playlists)
  }

  function start(track: Track, restart = false) {
    const el = audio.current!
    setError("")
    if (track !== current) {
      el.src = track.src
      setCurrent(track)
    } else if (restart) el.currentTime = 0
    el.play().catch(err => {
      if (err.name !== "AbortError") setError("Playback failed. Try another track or audio format.")
    })
  }

  function play(track: Track, list?: Track[]) {
    if (track === current && !audio.current!.paused) return audio.current!.pause()
    if (list && list !== queue) {
      setOrder(list)
      setQueue(shuffle ? shuffled(list, track) : list)
    }
    start(track)
  }

  function skip(step: 1 | -1, ended = false) {
    const next = advance(queue, current, step, repeat, ended)
    if (next) start(next, true)
    else setPlaying(false)
  }

  function upload(track: Track) {
    if (track.src.startsWith("blob:")) previews.current.add(track.src)
    setLibrary(old => [track, ...old.filter(item => item.id !== track.id)])
    open(null)
    play(track, [track])
  }

  return <HubContext.Provider value={{ current, playing, play, queue, recent, library, playlists, likes, like, open }}>
    <Navigation />
    <main>{children}</main>
    <audio ref={audio} preload="metadata" src={tracks[0].src}
      onPlaying={() => {
        setPlaying(true)
        setRecent(old => old[0] === current ? old : [current, ...old.filter(t => t !== current)])
      }}
      onPause={() => setPlaying(false)}
      onEnded={() => skip(1, true)}
    />
    <Player audio={audio} setOutput={setOutput} seek={time => { audio.current!.currentTime = time }} skip={skip} expanded={panel?.kind === "expanded"}
      shuffle={shuffle} toggleShuffle={() => {
        setQueue(shuffle ? order : shuffled(order, current))
        setShuffle(!shuffle)
      }}
      repeat={repeat} toggleRepeat={() => setRepeat(repeat === "off" ? "all" : repeat === "all" ? "one" : "off")} />
    {panel && panel.kind !== "expanded" &&
      <Panels key={panel.kind} panel={panel} upload={upload} saveLists={lists => save(likes, lists)} />}
    {error && <button className="toast" role="alert" onClick={() => setError("")}>{error} ×</button>}
  </HubContext.Provider>
}
