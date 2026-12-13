"use client"

import { useEffect, useRef, useState } from "react"
import Link from "next/link"
import { useSearchParams } from "next/navigation"
import {
  FolderOpen,
  RefreshCw,
  AudioLines,
  Download,
  FileAudio,
  Upload,
  HardDrive,
  X,
  ChevronDown,
  LoaderCircle,
} from "lucide-react"
import { isDatasetSource, tracks, type Track } from "@/lib/music"
import { useCurrentTrack, useHubActions, useLibrary } from "../hub-context"
import { isAudio, makeTrack, processTrack } from "@/lib/dna/browser"
import { useDna, type Entry } from "./session"
import { Results } from "./results"

type Prepared = Partial<Pick<Entry, "dna" | "voice" | "method">>
type Source = Prepared & {
  file?: File
  track?: Track
  role: Entry["role"]
  stems?: Entry["stems"]
  size?: number
}
function role(file: File): Entry["role"] {
  if (/^instr[-_ ]/i.test(file.name)) return "Beat"
  if (/^my[ _-]?song/i.test(file.name)) return "Song"
  return "Reference"
}

export function Studio() {
  const { entries, active, setActive, setEntries, objectUrl, discard } = useDna()
  const library = useLibrary()
  const current = useCurrentTrack()
  const params = useSearchParams()
  const { open } = useHubActions()
  const requested = params.get("track")
  const [status, setStatus] = useState(""),
    [warnings, setWarnings] = useState<string[]>([])
  const [drag, setDrag] = useState(false)
  const task = useRef<AbortController | null>(null)
  const files = useRef<HTMLInputElement>(null),
    folder = useRef<HTMLInputElement>(null)
  const exportButton = useRef<HTMLButtonElement>(null)
  const song = entries.find((x) => x.track.src === active) ?? entries[0]
  const source = library.find((t) => String(t.id) === requested)
  const busy = !!status

  async function load(sources: Source[], refresh = false, failures: string[] = []) {
    task.current?.abort()
    const job = new AbortController()
    task.current = job
    const signal = job.signal
    const nextSources = new Set(sources.map((x) => x.track?.src))
    const retained = refresh
      ? entries.filter((e) => !e.track.src.startsWith("/__dna/") || nextSources.has(e.track.src))
      : entries
    if (refresh)
      setEntries((old) =>
        old.filter((e) => !e.track.src.startsWith("/__dna/") || nextSources.has(e.track.src))
      )
    // A private upload must remain selectable even if its audio matches a demo.
    const identity = (track: Track, fingerprint: string) =>
      track.src.startsWith("/api/audio/") || isDatasetSource(track.src) ? track.src : fingerprint
    const seen = new Map(retained.map((v) => [identity(v.track, v.dna.fingerprint), v.track.src]))
    let selected = refresh && retained.some((e) => e.track.src === active)
    setWarnings([])
    for (const [index, s] of sources.entries()) {
      if (signal.aborted) return
      const { file } = s
      const title = file?.name ?? s.track?.title
      setStatus("Analyzing " + (index + 1) + " / " + sources.length + " · " + title)
      let owned = ""
      try {
        if (s.size !== undefined && s.size < 44)
          throw new Error("Incomplete recording (" + s.size + " bytes).")
        if (file && (file.size < 44 || file.size > 96 * 1024 * 1024))
          throw new Error(file.size < 44 ? "Incomplete recording (" + file.size + " bytes)." : "Over 96 MiB.")
        const track = file ? makeTrack(file, (owned = objectUrl(file))) : s.track!
        const existing = entries.find((x) => x.track.src === track.src)
        const dna = existing?.dna ?? s.dna ?? (await processTrack(track, signal))
        signal.throwIfAborted()
        const stems = s.stems
          ? {
              center: { ...s.stems.center, duration: dna.duration },
              backing: { ...s.stems.backing, duration: dna.duration },
              separated: true,
            }
          : undefined
        const key = identity(track, dna.fingerprint)
        const previous = seen.get(key)
        if (existing && refresh) {
          setEntries((old) =>
            old.map((e) =>
              e.track.src === track.src
                ? {
                    ...e,
                    voice: s.voice,
                    method: s.method,
                    stems: stems ?? (e.stems?.separated ? undefined : e.stems),
                  }
                : e
            )
          )
        }
        if (previous) {
          if (owned) discard(owned)
          if (!selected) setActive(previous)
        } else {
          seen.set(key, track.src)
          const item = {
            track: { ...track, duration: dna.duration },
            role: s.role,
            dna,
            stems,
            voice: s.voice,
            method: s.method,
          }
          setEntries((old) => [...old, item])
          if (!selected) setActive(track.src)
        }
        selected = true
      } catch (err) {
        if (owned) discard(owned)
        if (signal.aborted) return
        failures.push(title + " — " + (err instanceof Error ? err.message : "Could not read recording."))
      }
    }
    if (!signal.aborted) {
      if (!sources.length) failures.push("Select a folder containing audio files.")
      setWarnings(failures)
      setStatus("")
    }
  }

  async function loadCatalog(refresh = false, first?: Source) {
    task.current?.abort()
    const t = new AbortController()
    task.current = t
    setStatus("Loading demo dataset…")
    try {
      const res = await fetch("/__dna/catalog.json", { signal: t.signal, cache: "no-store" })
      if (!res.ok) throw new Error()
      type FileInfo = { src: string; title: string }
      const catalog: (FileInfo &
        Prepared & {
          role: Entry["role"]
          size: number
          vocals?: FileInfo
          backing?: FileInfo
        })[] = await res.json()
      const track = (f: FileInfo): Track => ({
        src: f.src,
        title: f.title,
        id: f.src,
        cover: "/art/6.webp",
        credits: [],
        duration: 0,
      })
      if (!catalog.length || !catalog.every(f => isDatasetSource(f.src) &&
        (!f.vocals || isDatasetSource(f.vocals.src)) && (!f.backing || isDatasetSource(f.backing.src))))
        throw new Error("Dataset unavailable")
      // A Discovery selection is carried in this tab, never in the URL.
      if (active.startsWith("/__dna/") && !refresh)
        catalog.sort((a, b) => Number(b.src === active) - Number(a.src === active))
      if (!t.signal.aborted)
        await load(
          [...(first ? [first] : []), ...catalog.map((f): Source => ({
            track: track(f),
            role: f.role,
            size: f.size,
            dna: f.dna,
            voice: f.voice,
            method: f.method,
            stems:
              f.vocals && f.backing
                ? { center: track(f.vocals), backing: track(f.backing), separated: true }
                : undefined,
          }))],
          refresh
        )
    } catch {
      if (t.signal.aborted) return
      const warning = "Demo dataset unavailable. You can still add your own audio."
      if (first) await load([first], false, [warning])
      else if (!entries.length)
        await load([tracks[5], tracks[0], tracks[1], tracks[3]].map(track => ({ track, role: "Demo" })), false, [warning])
      else {
        setStatus("")
        setWarnings([warning])
      }
    }
  }
  useEffect(() => {
    // Start once per navigation, including when a requested private track finishes loading.
    const handle = setTimeout(() => {
      if (requested && !source) {
        setWarnings(["Track unavailable. Select it from My Library once it has loaded."])
        return
      }
      const recent = !requested && !entries.length && !active
        ? library.find(t => t.src === current.src && typeof t.id === "string")
        : undefined
      const head = source ?? recent
      const first: Source | undefined = head ? { track: head, role: typeof head.id === "number" ? "Demo" : "Song" } : undefined
      if (!entries.some(x => isDatasetSource(x.track.src)) ||
        (isDatasetSource(active) && !entries.some(x => x.track.src === active)))
        void loadCatalog(false, first)
      else if (first) void load([first])
    }, 0)
    return () => {
      clearTimeout(handle)
      task.current?.abort()
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [requested, source?.src])

  function importFiles(list: FileList, asFolder = false) {
    const audio = Array.from(list).filter(isAudio)
    const sources: Source[] = audio.map((file, i) => ({
      file,
      role: asFolder ? role(file) : i === 0 ? "Song" : "Reference",
    }))
    if (asFolder)
      sources.sort(
        (a, b) =>
          Number(b.role === "Song") - Number(a.role === "Song") || a.file!.name.localeCompare(b.file!.name)
      )
    void load(sources)
  }
  const opts = library.filter((t) => !entries.some((e) => e.track.src === t.src) && !t.reviewProjectId)
  return (
    <div
      className={"dna " + (drag ? "dn-drag" : "")}
      onDragOver={(e) => {
        e.preventDefault()
        setDrag(true)
      }}
      onDragLeave={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setDrag(false)
      }}
      onDrop={(e) => {
        e.preventDefault()
        setDrag(false)
        importFiles(e.dataTransfer.files)
      }}
    >
      <div className="dn-bar">
        <div>
          <h1>Music DNA</h1>
          <span className="dn-safe">
            <HardDrive />
            {song?.track.src.startsWith("/api/audio/") ? "Private upload" :
              isDatasetSource(song?.track.src) ? "Demo dataset" : "Session audio"} · Browser analysis
          </span>
        </div>
        <div className="dn-actions">
          <Link className="dn-btn" href="/discover?dataset=demo"><AudioLines /> Discovery</Link>
          <button
            className="dn-btn"
            aria-label="Refresh demo dataset"
            title="Load new files and prepared vocal profiles"
            disabled={busy}
            onClick={() => void loadCatalog(true)}
          >
            <RefreshCw />
          </button>
          <button
            className="dn-btn"
            title="Import your dataset folder locally"
            onClick={() => folder.current?.click()}
          >
            <FolderOpen />
            Open folder
          </button>
          <button className="dn-btn" onClick={() => files.current?.click()}>
            <FileAudio />
            Local files
          </button>
          <button className="dn-btn primary" onClick={() => open({ kind: "upload", source: "private" })}>
            <Upload />
            Upload
          </button>
          <button className="dn-btn" onClick={() => exportButton.current?.click()} disabled={!song}>
            <Download />
            PDF
          </button>
        </div>
        <input
          hidden
          ref={files}
          type="file"
          accept="audio/*,.wav,.mp3,.flac,.m4a,.ogg,.aac,.webm,.opus"
          multiple
          onChange={(e) => {
            if (e.target.files?.length) importFiles(e.target.files)
            e.target.value = ""
          }}
        />
        <input
          hidden
          ref={folder}
          type="file"
          multiple
          {...{ webkitdirectory: "" }}
          onChange={(e) => {
            if (e.target.files?.length) importFiles(e.target.files, true)
            e.target.value = ""
          }}
        />
      </div>
      <div className="dn-bar dn-chooser">
        <label className="dn-select">
          <AudioLines />
          <span>{song?.track.title || "Select a recording"}</span>
          <ChevronDown />
          <select
            aria-label="Recording"
            value={song?.track.src || ""}
            onChange={(e) => {
              const src = e.target.value
              const t = opts.find((t) => t.src === src)
              if (t) void load([{ track: t, role: typeof t.id === "number" ? "Demo" : "Song" }])
              else setActive(src)
            }}
          >
            {!song && <option value="">Select a recording</option>}
            {entries.length > 0 && (
              <optgroup label="Analyzed this session">
                {entries.map((e) => (
                  <option key={e.track.src} value={e.track.src}>
                    {e.track.title} · {e.role}
                  </option>
                ))}
              </optgroup>
            )}
            <optgroup label="My Library">
              {opts.map((t) => (
                <option key={t.src} value={t.src}>
                  {t.title}
                </option>
              ))}
            </optgroup>
          </select>
        </label>
        {busy ? (
          <div className="dn-progress" role="status">
            <LoaderCircle className="animate-spin" />
            <span>{status}</span>
            <button
              aria-label="Stop analysis"
              onClick={() => {
                task.current?.abort()
                setStatus("")
              }}
            >
              <X />
            </button>
          </div>
        ) : (
          <small>{entries.length} analyzed · Drop files for local analysis</small>
        )}
      </div>
      {warnings.length > 0 && (
        <div className="dn-warning" role="alert">
          <button
            className="float-right"
            aria-label="Dismiss import messages"
            onClick={() => setWarnings([])}
          >
            <X />
          </button>
          {warnings.map((f, i) => (
            <div key={i}>{f}</div>
          ))}
        </div>
      )}
      {song ? (
        <Results key={song.track.src} song={song} exportButton={exportButton} />
      ) : (
        <div className="dn-empty">
          <AudioLines size={45} />
          <h2>{busy ? "Reading the audio…" : "Choose a song to begin"}</h2>
          <p>Open your dataset folder or drop audio files here. Up to 96 MiB per track.</p>
        </div>
      )}
    </div>
  )
}
