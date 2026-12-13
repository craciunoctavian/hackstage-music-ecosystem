"use client"

import Link from "next/link"
import { useEffect, useMemo, useRef, useState } from "react"
import { ArrowUpRight, Compass, HardDrive, RefreshCw, Search, X } from "lucide-react"
import {
  datasetSong, isDatasetFile, rankDataset, type DatasetFilter, type DatasetSong,
} from "@/lib/dataset-discovery"
import { processDatasetHook } from "@/lib/dna/browser"
import { observeDiscoveryHook } from "@/lib/discovery-telemetry"
import { useDna } from "./dna/session"
import { DiscoveryDeck } from "./discovery-deck"
import { useDiscoveryHook, useHubActions, useLikes, usePlaying } from "./hub-context"

const filters = ["All", "Song", "Reference", "Beat", "Saved"] as const

function DatasetAnalysis({ song }: { song: DatasetSong }) {
  const { setActive } = useDna()
  return <Link href="/music-dna?dataset=local" onClick={() => setActive(song.track.src)}>
    Full analysis <ArrowUpRight size={15} />
  </Link>
}

export function DatasetDiscovery() {
  const [revision, setRevision] = useState(0)
  return <DatasetSession key={revision} refresh={() => setRevision(n => n + 1)} />
}

function DatasetSession({ refresh }: { refresh: () => void }) {
  const { audio, playHook, stopHook, playFullSong, togglePlayback, closeDataset, like } = useHubActions()
  const hook = useDiscoveryHook()
  const playing = usePlaying()
  const likes = useLikes()
  const [songs, setSongs] = useState<DatasetSong[]>([])
  const [status, setStatus] = useState("Reading local recordings…")
  const [loading, setLoading] = useState(true)
  const [filter, setFilter] = useState<DatasetFilter>("All")
  const [query, setQuery] = useState("")
  const [selection, setSelection] = useState<DatasetSong | null>(null)
  const [history, setHistory] = useState<DatasetSong[]>([])
  const [forward, setForward] = useState<DatasetSong[]>([])
  const [dismissed, setDismissed] = useState<string[]>([])
  const [finished, setFinished] = useState<string[]>([])
  const observer = useRef<(() => void) | null>(null)

  useEffect(() => {
    const controller = new AbortController()
    const { signal } = controller
    async function load() {
      if (location.hostname !== "localhost") throw new Error()
      const response = await fetch("/__dna/discovery", { method: "POST", cache: "no-store", signal })
      if (!response.ok) throw new Error()
      const files: unknown[] = await response.json()
      if (!Array.isArray(files)) throw new Error()
      const eligible = files.filter(isDatasetFile)
      const pending = []
      const ready: DatasetSong[] = []
      for (const file of eligible) {
        const item = datasetSong(file)
        if (item) ready.push(item)
        else if (!file.duration || file.duration >= 15) pending.push(file)
      }
      signal.throwIfAborted()
      setSongs([...ready])
      // Decode uncached files one at a time to keep memory bounded.
      for (const [i, file] of pending.entries()) {
        signal.throwIfAborted()
        setStatus(`Analyzing new recordings · ${i + 1} / ${pending.length}`)
        try {
          const info = await processDatasetHook(file.src, signal)
          signal.throwIfAborted()
          const item = datasetSong({ ...file, ...info })
          if (item) {
            ready.push(item)
            setSongs([...ready])
          }
        } catch {
          signal.throwIfAborted()
        }
      }
      const skipped = files.length - ready.length
      setStatus(ready.length ? `${ready.length} tracks${skipped ? " · " + skipped + " unavailable" : ""}` :
        "No playable tracks. Add recordings between 15 seconds and 10 minutes to dataset/ and refresh.")
    }
    load().catch(() => {
      if (!signal.aborted) setStatus("The dataset is available on the Music DNA local server. Run npm run dna:local after building the app.")
    }).finally(() => {
      if (!signal.aborted) setLoading(false)
    })
    return () => {
      controller.abort()
      observer.current?.()
      closeDataset()
    }
  }, [closeDataset])

  const ranked = useMemo(() => rankDataset(songs, filter, query, likes, dismissed, finished),
    [songs, filter, query, likes, dismissed, finished])
  const visited = history.filter(item => ranked.includes(item))
  const remaining = ranked.filter(item => !visited.includes(item))
  const song = selection && remaining.includes(selection) ? selection : remaining[0]
  const upcoming = [...forward.filter(item => item !== song && remaining.includes(item)),
    ...remaining.filter(item => item !== song && !forward.includes(item))]
  const audible = playing && hook?.trackId === song?.track.id

  function stop() {
    observer.current?.()
    observer.current = null
    stopHook()
  }
  function preview(item: DatasetSong) {
    const el = audio.current
    if (!el) return
    if (hook?.trackId === item.track.id && el.currentTime < hook.end) {
      togglePlayback()
      return
    }
    observer.current?.()
    setSelection(item)
    observer.current = observeDiscoveryHook(el, {
      src: item.track.src, ...item.hook,
      onStart: () => {},
      onComplete: () => setFinished(ids => ids.includes(item.track.id) ? ids : [...ids, item.track.id]),
    })
    playHook(item.track, item.hook.start, item.hook.duration)
  }
  function reset() {
    stop()
    setHistory([])
    setForward([])
    setSelection(null)
  }
  function move(item?: DatasetSong, play = audible, back = false) {
    if (!song) return
    stop()
    setHistory(back ? visited.slice(0, -1) : [...visited, song])
    setForward(back ? [song, ...forward] : forward.filter(other => other !== item))
    setSelection(item ?? null)
    if (item && play) preview(item)
  }
  function dismiss(item: DatasetSong) {
    const excluded = [...dismissed, item.track.id]
    setDismissed(excluded)
    setForward([])
    const next = rankDataset(songs, filter, query, likes, excluded, finished).find(other => !history.includes(other))
    stop()
    setSelection(next ?? null)
    if (next && audible) preview(next)
  }

  return <div className="fd-root fd-dataset">
    <div className="fd-page-heading">
      <h1>Fan <span>Discovery</span></h1>
      <div className="fd-mood-search">
        <Search size={16} />
        <input aria-label="Search local recordings" placeholder="Search title, artist, BPM or key"
          value={query} onChange={event => { reset(); setQuery(event.target.value) }} />
        {query && <button aria-label="Clear search" onClick={() => { reset(); setQuery("") }}><X size={15} /></button>}
      </div>
      <button className="fd-tune" onClick={refresh}><RefreshCw size={15} /> Refresh</button>
    </div>
    <div className="fd-tabs">
      <Link href="/discover"><Compass size={16} /> Public feed</Link>
      <span aria-current="page"><HardDrive size={16} /> Local dataset</span>
      <span role="status">{status}</span>
    </div>
    {songs.length > 0 && <div className="fd-filters">
      <div className="fd-mood-presets" role="group" aria-label="Dataset filters">
        {filters.map(value => <button key={value} aria-pressed={filter === value}
          onClick={() => { reset(); setFilter(value) }}>
          {value === "All" || value === "Saved" ? value : value + "s"}
        </button>)}
      </div>
      {dismissed.length > 0 && <button className="fd-text-link" onClick={() => {
        reset(); setDismissed([])
      }}>Restore dismissed ({dismissed.length})</button>}
    </div>}
    {song ? <div className="fd-feed-layout">
      <DiscoveryDeck song={song} position={visited.length} upcoming={upcoming}
        onPrevious={() => move(visited.at(-1), audible, true)}
        onNext={() => move(upcoming[0])}
        onPick={item => move(item, true)}
        onReset={reset}
        onPreview={() => preview(song)}
        onSave={() => {
          if (filter === "Saved") reset()
          else setSelection(song)
          like(song.track)
        }}
        onDismiss={() => dismiss(song)}
        onFull={() => { stop(); setSelection(song); playFullSong(song.track) }}
        queueFooter={<span className="fd-why"><HardDrive size={15} /> Private on this device</span>}
        analysisLink={<DatasetAnalysis song={song} />}
      />
      <p className="fd-mode-note">Saves, completed hooks and dismissals shape this mix. Saves last until you reload the app. Local tracks stay out of public links and Fan Passport.</p>
    </div> : songs.length > 0 ? <div className="fd-empty">
      <h2>{history.length ? "End of this selection" : filter === "Saved" ? "No saved matches" : "No matching recordings"}</h2>
      <button className="fd-tune" onClick={() => { reset(); setQuery(""); setFilter("All") }}>Browse all tracks</button>
    </div> : <div className="fd-empty"><HardDrive size={30} /><h2>{loading ? "Preparing your mix…" : "Local dataset unavailable"}</h2>
      <Link href="/discover" className="fd-text-link">Return to public feed</Link></div>}
  </div>
}
