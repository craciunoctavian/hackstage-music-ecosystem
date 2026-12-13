"use client"

import { memo, useEffect, useRef, useState } from "react"
import { useRouter } from "next/navigation"
import { Check, ChevronRight, LockKeyhole, Plus, Upload } from "lucide-react"
import { artists, projects, searchMusic, toggleTrack, type Playlist, type Track } from "@/lib/music"
import { prepareUploadAnalysis } from "@/lib/dna/browser"
import { addAudio } from "@/lib/hub-client"
import { AccountPanel, useAccount } from "./account"
import { AlertsPanel } from "./connect-alerts"
import { useCurrentTrack, useHubActions, useLibrary, usePlaylists, useQueue, type Panel } from "./hub-context"
import { Avatar, Cover, SongList } from "./tracks"
import { Button } from "./ui/button"
import { Modal } from "./ui/dialog"

type Props = {
  panel: Panel
  upload: (track: Track, autoplay: boolean) => void
  saveLists: (lists: Playlist[]) => void
}

function QueueSongs() {
  const queue = useQueue()
  return <SongList items={queue} />
}

function ManageCurrentTrack({ settings = false }: { settings?: boolean }) {
  const current = useCurrentTrack()
  const { open } = useHubActions()
  const manage = () => open({ kind: "add", track: current })
  return settings
    ? <button className="option" onClick={manage}>Manage playlists for {current.title}<ChevronRight size={17} /></button>
    : <Button className="mt-4" variant="outline" onClick={manage}>Manage current track</Button>
}

export const Panels = memo(function Panels({ panel, upload, saveLists }: Props) {
  const { open } = useHubActions()
  const router = useRouter()
  const playlists = usePlaylists()
  const library = useLibrary()
  const { account, configured } = useAccount()
  const [query, setQuery] = useState("")
  const [busy, setBusy] = useState(false)
  const [drag, setDrag] = useState(false)
  const [privateUpload, setPrivateUpload] = useState(
    !!account && !(panel.kind === "upload" && panel.source === "local")
  )
  const cloud = !!account && privateUpload
  const [analyze, setAnalyze] = useState(panel.kind === "upload" && panel.source !== "local")
  const [error, setError] = useState("")
  const pending = useRef<AbortController | null>(null)
  useEffect(() => () => pending.current?.abort(), [])
  const close = () => open(null)

  if (panel.kind === "account") return <AccountPanel close={close} />

  if (panel.kind === "upload") {
    async function add(file?: File) {
      if (!file || pending.current) return
      const task = new AbortController()
      pending.current = task
      setBusy(true)
      setError("")
      try {
        const track = await addAudio(file, cloud ? account?.id : undefined, task.signal)
        if (task.signal.aborted) {
          if (track.src.startsWith("blob:")) URL.revokeObjectURL(track.src)
          return
        }
        if (analyze && cloud && track.duration <= 600) prepareUploadAnalysis(track, file)
        upload(track, !analyze)
        if (analyze) router.push("/music-dna?track=" + encodeURIComponent(String(track.id)))
      } catch (e) {
        if (!task.signal.aborted) setError(e instanceof Error ? e.message : "Couldn’t load that file.")
      } finally {
        pending.current = null
        setBusy(false)
      }
    }
    return <Modal title="Add audio" close={close}>
      {account && <div className="roles mb-4">
        <button disabled={busy} aria-pressed={cloud} onClick={() => setPrivateUpload(true)}><LockKeyhole size={15} />Private upload</button>
        <button disabled={busy} aria-pressed={!cloud} onClick={() => setPrivateUpload(false)}>Local preview</button>
      </div>}
      <p className="muted mb-4" aria-live="polite">
        {cloud
          ? "Saved to your private library across devices. Only you can access this recording."
          : "Local preview · No upload. The preview clears when you reload, close this tab or switch accounts."}
      </p>
      <label className="mb-4 flex cursor-pointer items-center gap-2 text-sm">
        <input type="checkbox" checked={analyze} disabled={busy} onChange={e => setAnalyze(e.target.checked)} />
        {cloud ? "Open in Music DNA after upload" : "Analyze locally in Music DNA"}
      </label>
      <label className={"drop" + (drag ? " drag" : "")}
        onDragOver={e => { e.preventDefault(); setDrag(true) }}
        onDragLeave={() => setDrag(false)}
        onDrop={e => { e.preventDefault(); e.stopPropagation(); setDrag(false); add(e.dataTransfer.files[0]) }}>
        <Upload className="text-primary-light" />
        <strong aria-live="polite">{busy ? cloud ? "Uploading…" : "Reading file…" : "Drop audio here or choose a file"}</strong>
        <span className="muted">MP3, WAV, FLAC, M4A, OGG, WebM or AAC{cloud && " · 50 MiB max"}</span>
        <input type="file" className="sr-only" accept="audio/*,.mp3,.wav,.flac,.m4a,.ogg,.webm,.aac" disabled={busy}
          onChange={e => { void add(e.target.files?.[0]); e.target.value = "" }} />
      </label>
      {configured && !account && <button className="mt-4 text-primary-light" onClick={() => open({ kind: "account" })}>Sign in for private uploads</button>}
      {error && <p className="mt-4 text-rose-300" role="alert">{error}</p>}
    </Modal>
  }

  if (panel.kind === "settings") return <Modal title="Settings" close={close}>
    <h3>Music preferences</h3>
    <p className="muted my-3">Likes and playlists are stored in this browser. Local previews clear on reload.</p>
    <button className="option" onClick={() => open({ kind: "account" })}><LockKeyhole size={17} />{account ? "Edit my profile" : configured ? "Sign in" : "Demo account"}</button>
    <button className="option" onClick={() => open({ kind: "new" })}><Plus size={18} />Create a playlist</button>
    <ManageCurrentTrack settings />
  </Modal>

  if (panel.kind === "notifications") return <AlertsPanel close={close} />

  if (panel.kind === "queue") return <Modal title="Play queue" close={close}><QueueSongs /></Modal>

  if (panel.kind === "artist") {
    const artist = artists[panel.id]
    return <Modal title={artist.name} close={close}>
      <div className="detail"><Avatar id={panel.id} /><p>{artist.role} · {artist.genre}</p></div>
      <h3>Tracks</h3>
      <SongList items={library.filter(t => t.credits.includes(panel.id))} />
    </Modal>
  }

  if (panel.kind === "project") {
    const { track, stage, updated } = projects[panel.id]
    return <Modal title={track.title} close={close}>
      <p className="muted">Sample project · Read-only</p>
      <div className="detail"><Cover track={track} />
        <strong>{stage} · {track.bpm} BPM · {track.key}</strong>
        <p className="muted">Updated {updated}</p>
      </div>
      <h3>Demo mix</h3>
      <SongList items={[track]} />
      <h3 className="mt-4">Collaborators</h3>
      {track.credits.map(id => <button key={id} className="option" onClick={() => open({ kind: "artist", id })}>
        <Avatar id={id} />{artists[id].name}<ChevronRight size={16} className="ml-auto" />
      </button>)}
    </Modal>
  }

  if (panel.kind === "new") {
    const name = query.trim()
    const exists = playlists.some(p => p.name.toLowerCase() === name.toLowerCase())
    return <Modal title="New playlist" close={close}>
      <form onSubmit={e => {
        e.preventDefault()
        if (!name || exists) return
        saveLists([...playlists, { name, ids: panel.track ? [panel.track.id] : [] }])
        open({ kind: "playlist", id: playlists.length })
      }}>
        <input autoFocus className="field" placeholder="Playlist name" aria-label="Playlist name" maxLength={50} value={query} onChange={e => setQuery(e.target.value)} />
        {exists && <p className="muted">A playlist with that name already exists.</p>}
        <Button className="mt-4" disabled={!name || exists}>Create playlist</Button>
      </form>
    </Modal>
  }

  if (panel.kind === "playlist") {
    const list = playlists[panel.id]
    const songs = list.ids.flatMap(id => library.filter(track => track.id === id))
    return <Modal title={list.name} close={close}>
      {songs.length ? <SongList items={songs} /> : <p className="muted">Use a track’s options menu to add music here.</p>}
      <ManageCurrentTrack />
    </Modal>
  }

  if (panel.kind === "add") {
    const { track } = panel
    return <Modal title={"Playlists · " + track.title} close={close}>
      {playlists.map(({ name, ids }, i) => {
        const exists = ids.includes(track.id)
        return <button key={i} className="option" aria-pressed={exists} onClick={() =>
          saveLists(playlists.map((p, index) => index === i ? {
            name, ids: toggleTrack(ids, track.id)
          } : p))}>
          {exists ? <Check className="text-primary-light" size={18} /> : <Plus size={18} />}{name}
        </button>
      })}
      <Button className="mt-4" onClick={() => open({ kind: "new", track })}>New playlist</Button>
    </Modal>
  }

  const { songs, people, work } = searchMusic(library, query)
  return <Modal title="Search" close={close}>
    <input autoFocus className="field mb-4" placeholder="Search tracks, artists, sample projects…" aria-label="Search" value={query} onChange={e => setQuery(e.target.value)} />
    {work.length > 0 && <h3>Sample projects</h3>}
    {work.map(id => <button key={id} className="option" onClick={() => open({ kind: "project", id })}>
      <Cover track={projects[id].track} />{projects[id].track.title}
    </button>)}
    {songs.length > 0 && <h3 className="mt-3">Tracks</h3>}
    <SongList items={songs} />
    {people.length > 0 && <h3 className="mt-3">Artists</h3>}
    {people.map(id => <button key={id} className="option" onClick={() => open({ kind: "artist", id })}>
      <Avatar id={id} />{artists[id].name}
    </button>)}
    {!songs.length && !people.length && !work.length && <p className="muted">No matches found. Try a different name.</p>}
  </Modal>
})
