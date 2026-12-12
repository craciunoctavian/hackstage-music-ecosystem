"use client"

import { useEffect, useState, type RefObject } from "react"
import { ListMusic, Maximize2, Repeat, Repeat1, Shuffle, SkipBack, SkipForward, Volume1, Volume2, VolumeX } from "lucide-react"
import { byline, clock } from "@/lib/music"
import { useCurrentTrack, useDiscoveryHook, useHubActions, usePlaying } from "./hub-context"
import { Cover, Like, PlayIcon } from "./tracks"
import { Modal } from "./ui/dialog"

type PlayerProps = {
  audio: RefObject<HTMLAudioElement | null>
  seek: (time: number) => void
  togglePlayback?: () => void
  setOutput: (volume: number, muted: boolean) => void
  skip: (step: 1 | -1) => void
  expanded: boolean
  shuffle: boolean
  toggleShuffle: () => void
  repeat: string
  toggleRepeat: () => void
}

export function Player({ audio, seek, togglePlayback, setOutput, skip, expanded, shuffle, toggleShuffle, repeat, toggleRepeat }: PlayerProps) {
  const { play, open } = useHubActions()
  const current = useCurrentTrack()
  const playing = usePlaying()
  const hook = useDiscoveryHook()
  const [time, setTime] = useState(0)
  const [volume, setVolume] = useState(0.75)
  const [muted, setMuted] = useState(false)
  useEffect(() => {
    const el = audio.current!
    const update = () => setTime(el.currentTime)
    const events = ["timeupdate", "loadedmetadata", "emptied", "seeking", "seeked"]
    events.forEach(event => el.addEventListener(event, update))
    return () => events.forEach(event => el.removeEventListener(event, update))
  }, [audio])
  useEffect(() => {
    setOutput(volume, muted)
  }, [setOutput, volume, muted])

  const activeHook = hook?.trackId === current.id ? hook : null
  const rangeStart = activeHook?.start ?? 0
  const rangeEnd = activeHook?.end ?? current.duration
  const position = Math.max(rangeStart, Math.min(time, rangeEnd))
  const subtitle = activeHook ? "Fan Discovery · " + byline(current) : byline(current)
  const Volume = muted || !volume ? VolumeX : volume < 0.5 ? Volume1 : Volume2
  const Loop = repeat === "one" ? Repeat1 : Repeat
  const controls = <div className="transport">
    <div className="buttons">
      <button className="control mode" aria-label="Shuffle" aria-pressed={shuffle} onClick={toggleShuffle}><Shuffle /></button>
      <button className="control back" aria-label="Previous track" onClick={() => skip(-1)}><SkipBack fill="currentColor" /></button>
      <button className="main-play" aria-label={playing ? "Pause" : "Play"} onClick={() => togglePlayback ? togglePlayback() : play(current)}><PlayIcon active={playing} size={19} /></button>
      <button className="control" aria-label="Next track" onClick={() => skip(1)}><SkipForward fill="currentColor" /></button>
      <button className="control mode" aria-label={"Repeat: " + repeat} aria-pressed={repeat !== "off"} onClick={toggleRepeat}><Loop /></button>
    </div>
    <div className="timeline">
      <span>{clock(position)}</span>
      <input type="range" min={rangeStart} step={0.1} max={rangeEnd} value={position} aria-label={activeHook ? "Seek Discovery hook" : "Seek"} aria-valuetext={clock(position)}
        style={{ backgroundSize: ((position - rangeStart) / (rangeEnd - rangeStart || 1)) * 100 + "% 100%" }}
        onChange={e => {
          const next = Number(e.target.value)
          seek(next)
          setTime(next)
        }} />
      <span>{clock(rangeEnd)}</span>
    </div>
  </div>
  return <>
    <footer className="player" aria-label="Music player">
      <div className="now">
        <button className="current" aria-label={"Now playing: " + current.title} onClick={() => open({ kind: "expanded" })}>
          <Cover track={current} />
          <span className="min-w-0"><strong>{current.title}</strong><span className="subtitle">{subtitle}</span></span>
        </button>
        <Like track={current} />
      </div>
      {controls}
      <div className="utilities">
        <button className="control" aria-label="Play queue" onClick={() => open({ kind: "queue" })}><ListMusic size={21} /></button>
        <div className="volume">
          <button className="control" aria-label={muted || !volume ? "Unmute" : "Mute"} onClick={() => {
            if (!volume) { setVolume(.75); setMuted(false) } else setMuted(!muted)
          }}><Volume size={19} /></button>
          <input type="range" min={0} max={1} step=".01" value={muted ? 0 : volume} aria-label="Volume"
            style={{ backgroundSize: (muted ? 0 : volume * 100) + "% 100%" }}
            onChange={e => { setVolume(Number(e.target.value)); setMuted(false) }} />
        </div>
        <button className="control expand" aria-label="Expand player" onClick={() => open({ kind: "expanded" })}><Maximize2 size={17} /></button>
      </div>
    </footer>
    {expanded && <Modal title="Now playing" close={() => open(null)}>
      <div className="expanded">
        <Cover track={current} />
        <div className="my-5 flex items-center justify-between gap-3">
          <div className="min-w-0"><strong className="text-xl">{current.title}</strong><span className="subtitle">{subtitle}</span></div>
          <Like track={current} />
        </div>
        {controls}
      </div>
    </Modal>}
  </>
}
