"use client"

import { useCallback, useEffect, useMemo, useRef, useState, type RefObject } from "react"
import {
  AudioLines,
  Check,
  ChevronRight,
  ThumbsUp,
  ThumbsDown,
  CirclePlay,
  Disc3,
  Pencil,
  Play,
  RotateCcw,
  ScanLine,
  Search,
  AudioWaveform,
  SlidersHorizontal,
  X,
} from "lucide-react"
import { type Track } from "@/lib/music"
import {
  comparisonGains,
  clip,
  studioNotes,
  featureMatches,
  featureRequest,
  type FeatureGoal,
  fmt,
  db,
  pct,
  matchTracks,
  parseIntent,
  range,
} from "@/lib/dna/insights"
import { summarize, keyNames, type Span } from "@/lib/dna/signal"
import { processTrack } from "@/lib/dna/browser"
import { useCurrentTrack, useHubActions, usePlaying } from "../hub-context"
import { PlayIcon } from "../tracks"
import { type Entry, useDna } from "./session"
import { Fingerprint, Wave, StemBalance } from "./visuals"
import { Delivery, Features, Lyrics } from "./lab"
import { VocalLab } from "./vocal-lab"
import { Assistant } from "./assistant"

const bandNames = [
  "Sub · 30–65 Hz",
  "Bass · 65–150",
  "Low mid · 150–400",
  "Mid · 400–1.2k",
  "Presence · 1.2–3.5k",
  "High · 3.5–7.5k",
  "Air · 7.5k+",
]
export function Results({
  song,
  exportButton,
}: {
  song: Entry
  exportButton: RefObject<HTMLButtonElement | null>
}) {
  const { entries, setEntries, setActive, objectUrl } = useDna()
  const { audio, reviewPlay } = useHubActions()
  const current = useCurrentTrack()
  const playing = usePlaying()
  const d = song.dna,
    track = song.track
  const [selected, setSelected] = useState<Span | null>(null)
  const [time, setTime] = useState(0)
  const [edit, setEdit] = useState(false)
  const [query, setQuery] = useState("")
  const [features, setFeatures] = useState(false)
  const [goal, setGoal] = useState<FeatureGoal>("Verse")
  function updateSearch(value: string) {
    setQuery(value)
    const request = featureRequest(value)
    if (request) {
      setFeatures(true)
      setGoal(request)
    }
    return request
  }
  const [filter, setFilter] = useState("Auto")
  const [compare, setCompare] = useState("")
  const [normalize, setNormalize] = useState(true)
  const [referenceTime, setReferenceTime] = useState<number | null>(null)
  const [splitting, setSplitting] = useState(false)
  const [problem, setProblem] = useState("")
  const splitJob = useRef<AbortController | null>(null)
  const selfActive = current.src === track.src
  const stemActive = current.src === song.stems?.center.src || current.src === song.stems?.backing.src
  const part = useMemo(() => (selected ? summarize(d.slices, selected) : d.summary), [d, selected])
  const other = useMemo(() => entries.filter((e) => e.track.src !== track.src), [entries, track.src])
  const pool = useMemo(() => {
    if (filter !== "Auto") return other.filter((e) => filter === "All" || e.role === filter)
    const refs = other.filter((e) => e.role === "Reference")
    const real = other.filter((e) => e.role !== "Demo")
    return refs.length ? refs : real.length ? real : other
  }, [other, filter])
  const matches = useMemo(() => matchTracks(song, pool, part, query), [song, pool, part, query])
  const intent = parseIntent(query, pool)
  const readyVocals = pool.filter((x) => x.method === "Demucs" && x.voice).length
  const favorite = pool.find((x) => x.dna.fingerprint === song.preferences?.like)
  const skipped = song.preferences?.skip ?? []
  const v = song.voice,
    demucs = song.method === "Demucs"
  const { integrated, short, shortAt, truePeak, truePeakAt } = d.meters
  const loudest = short[shortAt]
  const compareItem = other.find((e) => e.track.src === compare)
  const notes = useMemo(() => studioNotes(song, part, compareItem), [song, part, compareItem])
  const referenceLevel = compareItem?.dna.meters.integrated ?? null
  const canNormalize = integrated !== null && referenceLevel !== null
  const gains = normalize ? comparisonGains(integrated, referenceLevel) : [1, 1]
  const compareStart = (which: number, duration: number) =>
    Math.min(which === 1 && referenceTime !== null ? referenceTime : part.start, Math.max(0, duration - 10))

  useEffect(() => {
    const el = audio.current
    if (!el) return
    function update() {
      if (!el) return
      if (selfActive || stemActive) setTime(el.currentTime)
    }
    const timer = requestAnimationFrame(update)
    el.addEventListener("timeupdate", update)
    return () => {
      el.removeEventListener("timeupdate", update)
      cancelAnimationFrame(timer)
    }
  }, [audio, selfActive, stemActive, current.src])
  useEffect(() => () => splitJob.current?.abort(), [])
  function patch(changes: Partial<Entry>) {
    setEntries((list) => list.map((x) => (x.track.src === track.src ? { ...x, ...changes } : x)))
  }
  const listen = useCallback((t: Track, at: number, end?: number, previewGain = 1) => {
    if (t.src === track.src) setTime(at)
    reviewPlay(t, { at, end: end && end < t.duration - 0.1 ? end : undefined, autoplay: true, previewGain })
  }, [reviewPlay, track.src])
  function compareTo(item: Entry, at: number) {
    setReferenceTime(at)
    setCompare(item.track.src)
    document.getElementById("dn-compare")?.scrollIntoView({ block: "center", behavior: "smooth" })
  }
  const passage = useCallback((span: Span) => {
    setSelected(span)
    listen(track, span.start, span.end)
  }, [listen, track])
  function seek(at: number) {
    const t = Math.max(0, Math.min(d.duration - 0.05, at))
    setSelected(clip(d, t))
    setTime(t)
    reviewPlay(track, { at: t, autoplay: playing && selfActive })
  }
  function toggle(t: Track, at = 0, end?: number, previewGain = 1) {
    if (playing && current.src === t.src) audio.current?.pause()
    else listen(t, at, end, previewGain)
  }
  async function split() {
    const controller = new AbortController()
    splitJob.current = controller
    setSplitting(true)
    setProblem("")
    try {
      const data = await processTrack(track, controller.signal, true)
      if (controller.signal.aborted) return
      function layer(bytes: ArrayBuffer, label: string) {
        const src = objectUrl(new Blob([bytes], { type: "audio/wav" }))
        return { ...track, id: src, src, title: track.title + " · " + label, credits: [] }
      }
      patch({ stems: { center: layer(data.center, "Center"), backing: layer(data.backing, "Residual") } })
    } catch (e) {
      if (!controller.signal.aborted) setProblem((e as Error).message)
    } finally {
      if (!controller.signal.aborted) setSplitting(false)
    }
  }
  async function download() {
    try {
      const { exportDna } = await import("./report")
      await exportDna(song, matches)
    } catch {
      setProblem("Could not export the report. Try another browser.")
    }
  }
  const metrics = [
    [
      "Tempo",
      d.tempo ? d.tempo + " BPM" : "Unknown",
      d.alternate ? "Also " + d.alternate + " BPM" : "Estimated pulse",
    ],
    ["Key", d.key ?? "Unknown", d.runnerUp ? "Also " + d.runnerUp : "Pitch estimate"],
    ["Sample peak", db(d.peak), d.peak > 0 ? "Above full scale" : fmt(d.peakAt) + " · Max level"],
    ["Average level", db(part.rms), selected ? "Passage RMS" : "Full mix RMS"],
  ]
  return (
    <>
      <button hidden ref={exportButton} onClick={download} tabIndex={-1} aria-hidden="true">
        Generate PDF
      </button>
      <div className="dn-hero">
        <div className="dn-top">
          <Fingerprint dna={d} flow={demucs ? v?.detail?.windows : undefined} part={part} time={time} seek={seek} />
          <div className="dn-summary">
            <div className="dn-row">
              <div className="dn-kicker">
                <span className="dn-dot" />
                {song.role} · {d.channels === 2 ? "Stereo" : "Mono"} · {fmt(d.duration)}
              </div>
              <button className="dn-link" onClick={() => setEdit(!edit)}>
                {edit ? <X /> : <Pencil />}
                {edit ? "Close" : "Edit"}
              </button>
            </div>
            <h2 title={track.title}>{track.title}</h2>
            {edit ? (
              <form
                className="dn-edit"
                onSubmit={(e) => {
                  e.preventDefault()
                  const form = new FormData(e.currentTarget),
                    tempo = Number(form.get("tempo")) || null,
                    key = String(form.get("key")) || null
                  patch({
                    role: form.get("role") as Entry["role"],
                    original: song.original ?? d,
                    dna: {
                      ...d,
                      tempo,
                      key,
                      alternate: tempo === d.tempo ? d.alternate : null,
                      runnerUp: key === d.key ? d.runnerUp : null,
                    },
                  })
                  setEdit(false)
                }}
              >
                <input
                  aria-label="Correct tempo"
                  name="tempo"
                  type="number"
                  step=".1"
                  min={30}
                  max={320}
                  placeholder="BPM"
                  defaultValue={d.tempo ?? ""}
                />
                <select aria-label="Correct key" name="key" defaultValue={d.key ?? ""}>
                  <option value="">Unknown</option>
                  {keyNames.map((k) => (
                    <option key={k}>{k}</option>
                  ))}
                </select>
                <select aria-label="Track role" name="role" defaultValue={song.role}>
                  {["Song", "Beat", "Reference", "Demo"].map((k) => (
                    <option key={k}>{k}</option>
                  ))}
                </select>
                <button className="dn-chip">
                  <Check />
                  Save
                </button>
                {song.original && (
                  <button
                    type="button"
                    className="dn-link"
                    onClick={() => {
                      patch({ dna: song.original, original: undefined })
                      setEdit(false)
                    }}
                  >
                    Reset estimates
                  </button>
                )}
              </form>
            ) : (
              <div className="dn-metrics">
                {metrics.map(([label, value, hint]) => (
                  <div key={label}>
                    <span>{label}</span>
                    <b>{value}</b>
                    <small className={label === "Sample peak" && d.peak > 0 ? "dn-hot" : ""}>{hint}</small>
                  </div>
                ))}
              </div>
            )}
            <div className="dn-actions">
              <button
                className="dn-btn primary"
                onClick={() => toggle(track, time >= d.duration - 0.1 ? 0 : time)}
              >
                <PlayIcon active={playing && selfActive} />
                {playing && selfActive ? "Pause" : "Play"} · {fmt(time)}
              </button>
              <button className="dn-btn" onClick={() => passage(d.preview)}>
                <ScanLine />
                Energy peak · {fmt(d.preview.start)}
              </button>
              {song.original && <small>Edited</small>}
            </div>
          </div>
        </div>
        <Wave dna={d} time={time} part={part} seek={seek} />
        <div className="dn-actions dn-spans">
          <button
            className="dn-chip"
            aria-pressed={!selected}
            onClick={() => {
              if (selfActive) reviewPlay(track, { preservePosition: true })
              setSelected(null)
            }}
          >
            Full song
          </button>
          {selected && (
            <button className="dn-chip" aria-pressed onClick={() => passage(selected)}>
              <Play />
              {range(selected)}
            </button>
          )}
          {d.changes.map((t) => (
            <button key={t} className="dn-chip" onClick={() => passage(clip(d, t - 5, 10))}>
              Shift · {fmt(t)}
            </button>
          ))}
        </div>
        {selected && (
          <div className="dn-edit dn-bounds">
            <label>
              From (s){" "}
              <input
                aria-label="Passage start in seconds"
                type="number"
                step=".1"
                min={0}
                max={selected.end - 0.1}
                value={Number(selected.start.toFixed(1))}
                onChange={(e) =>
                  setSelected({
                    ...selected,
                    start: Math.min(selected.end - 0.1, Math.max(0, +e.target.value)),
                  })
                }
              />
            </label>
            <label>
              To (s){" "}
              <input
                aria-label="Passage end in seconds"
                type="number"
                step=".1"
                max={d.duration}
                min={selected.start + 0.1}
                value={Number(selected.end.toFixed(1))}
                onChange={(e) =>
                  setSelected({
                    ...selected,
                    end: Math.min(d.duration, Math.max(selected.start + 0.1, +e.target.value)),
                  })
                }
              />
            </label>
            <button className="dn-link" onClick={() => passage(selected)}>
              <CirclePlay />
              Listen to selection
            </button>
          </div>
        )}
      </div>

      <div className="dn-jumps">
        {[[ "dn-matches", "Matches" ], ["dn-vocal-lab", "Advanced vocal DNA"], ["dn-voice", "Vocal profile"], ["dn-lyrics","Lyrics & emotion"], ["dn-notes","Mix notes"]].map(([id,label])=>
          (id !== "dn-voice" || v || d.channels===2 || song.stems) &&
          <button key={id} onClick={()=>document.getElementById(id)?.scrollIntoView({block:"start"})}>{label}<ChevronRight/></button>)}
      </div>
      <div id="dn-matches" className="dn-row dn-section">
        <h2>
          <Disc3 />
          {features ? "Artist compatibility" : "Sound matches"}
        </h2>
        <select
          className="dn-choice"
          aria-label="Reference pool"
          value={filter}
          onChange={(e) => setFilter(e.target.value)}
        >
          {["Auto", "All", "Reference", "Song", "Beat", "Demo"].map((k) => (
            <option key={k} value={k}>
              {k === "Auto" ? "Auto · " + pool.length + " references" : k}
            </option>
          ))}
        </select>
      </div>
      <div className="dn-modes">
        <button aria-pressed={!features} onClick={()=>setFeatures(false)}>Recordings</button>
        <button aria-pressed={features} onClick={()=>setFeatures(true)}>Find a feature</button>
      </div>
      <div className="dn-brief">
        <label className="dn-find">
          <Search />
          <input
            aria-label="Describe the sound"
            maxLength={600}
            placeholder="Caut o voce mai gravă, flow rapid…"
            value={query}
            onChange={(e) => updateSearch(e.target.value)}
          />
          {query && (
            <button aria-label="Clear search" onClick={() => setQuery("")}>
              <X />
            </button>
          )}
        </label>
        <div className="dn-actions">
          {["Voce gravă", "Flow rapid", "More bass", "More space", "Brighter"].map((q) => (
            <button
              key={q}
              className="dn-chip"
              aria-pressed={query === q}
              onClick={() => setQuery(query === q ? "" : q)}
            >
              {q}
            </button>
          ))}
        </div>
        {(song.preferences?.like || skipped.length > 0) && (
          <div className="dn-feedback">
            <small>
              {favorite
                ? "More like " + favorite.track.title
                : song.preferences?.like
                  ? "Your pick is outside this pool"
                  : "Preferences for this song"}{" "}
              · {skipped.length} hidden
            </small>
            <button className="dn-link" onClick={() => patch({ preferences: undefined })}>
              Reset preferences
            </button>
          </div>
        )}
        <small aria-live="polite">
          {selected ? range(selected) : "Full song"} · {pool.length} recordings ·{" "}
          {intent.title ? "Title or artist · " + intent.title + (intent.labels.length ? " · " + intent.labels.join(" + ") : "") : intent.labels.length
            ? intent.labels.join(" + ")
            : query
              ? "No recognized filters. Showing sound matches."
              : "Ranked by sound. Describe your preference in Romanian or English."}
        </small>
        {readyVocals > 0 && (
          <small>
            {readyVocals} vocal profiles · Reference vocals are estimated from the marked excerpts.
          </small>
        )}
        {(intent.low || intent.high || intent.melodic || intent.voice) &&
          pool.some((x) => x.method === "REPET") && (
            <small>
              Foreground pitch can include instruments. Listen to the matched passage to check the voice.
            </small>
          )}
      </div>
      {features ? <Features goal={goal} setGoal={setGoal} song={song} pool={pool} part={part} query={query}
        playing={playing ? current.src : ""} compare={compareTo}
        play={(item,at)=>toggle(item.track,at,Math.min(item.dna.duration,at+10))}/> :
      <div className="dn-cards">
        {matches.map((m) => (
          <div className="dn-box dn-card" key={m.mode}>
            <div className="dn-row">
              <span className="dn-kicker">{m.mode}</span>
              <b>
                {m.score}
                <small>/100</small>
              </b>
            </div>
            <button
              className="dn-match"
              onClick={() => toggle(m.item.track, m.at, Math.min(m.item.dna.duration, m.at + 10))}
            >
              <span>
                <PlayIcon active={playing && current.src === m.item.track.src} />
              </span>
              <div>
                <strong title={m.item.track.title}>{m.item.track.title}</strong>
                <small>
                  {fmt(m.at)} · {m.item.dna.tempo ?? "—"} BPM · {m.item.dna.key ?? "Key unclear"}
                </small>
              </div>
            </button>
            <p>{m.why}</p>
            <div className="dn-actions dn-vote">
              <button
                className="dn-chip"
                title="Find other tracks with this sound"
                onClick={() => patch({ preferences: { like: m.item.dna.fingerprint, skip: skipped } })}
              >
                <ThumbsUp />
                More like this
              </button>
              <button
                className="dn-chip"
                title="Hide this match for the current song"
                onClick={() =>
                  patch({
                    preferences: { like: song.preferences?.like, skip: [...skipped, m.item.dna.fingerprint] },
                  })
                }
              >
                <ThumbsDown />
                Hide
              </button>
            </div>
            <button
              type="button"
              className="dn-link"
              onClick={() => compareTo(m.item, m.at)}
            >
              Compare mixes
            </button>
            <details className="dn-breakdown">
              <summary>How this scored</summary>
              {m.dimensions.map((part) => (
                <div key={part.label}>
                  <span>{part.label}</span>
                  <meter min={0} max={1} value={part.value} aria-label={part.label} />
                  <span>{pct(part.value)}</span>
                  <small>
                    {Math.round((part.weight * 100) / m.dimensions.reduce((n, x) => n + x.weight, 0))}% wt
                  </small>
                </div>
              ))}
              <small>
                Weighted fit for this mode, based on the available measurements. Scores are estimates.
              </small>
            </details>
            <button
              className="dn-link"
              onClick={() => {
                setActive(m.item.track.src)
                window.scrollTo({ top: 0, behavior: "smooth" })
              }}
            >
              View DNA
              <ChevronRight />
            </button>
          </div>
        ))}
        {!matches.length && (
          <div className="dn-box dn-no">
            {query
              ? "No eligible recordings. Try another preference or reference pool."
              : "Add a recording, reset your preferences or change the reference pool."}
          </div>
        )}
      </div>}
      <div className="dn-columns">
        <div className="dn-stack">
          <div className="dn-box">
            <h2>
              <AudioWaveform />
              Mastering checks
            </h2>
            <p>Full mix · Select a peak or a bar to hear that passage.</p>
            <div className="dn-engineering">
              <div>
                <small>Integrated</small>
                <b>{integrated === null ? "Below gate" : integrated.toFixed(1) + " LUFS"}</b>
              </div>
              <button onClick={() => passage(clip(d, shortAt, 3))}>
                <small>Loudest 3 s · {fmt(shortAt)}</small>
                <b>{loudest?.toFixed(1)} LUFS</b>
              </button>
              <button onClick={() => passage(clip(d, truePeakAt - 2, 5))}>
                <small>Est. true peak · {fmt(truePeakAt)}</small>
                <b className={truePeak > 0 ? "dn-hot" : ""}>{truePeak.toFixed(1)} dBTP</b>
              </button>
              <div>
                <small>Crest factor</small>
                <b>{(d.peak - d.rms).toFixed(1)} dB</b>
              </div>
              <div>
                <small>L/R correlation</small>
                <b>{d.correlation?.toFixed(2) ?? "Unavailable"}</b>
              </div>
              <div>
                <small>Side / total RMS</small>
                <b>{d.width === null ? "Mono" : pct(d.width)}</b>
              </div>
            </div>
            <div className="dn-trend" aria-label="Short-term loudness in three-second windows">
              {Array.from({ length: Math.min(96, short.length) }, (_, i) => {
                const n = Math.min(96, short.length),
                  t = Math.floor((i * short.length) / n),
                  end = Math.floor(((i + 1) * short.length) / n)
                const level = Math.max(...short.slice(t, end)),
                  peakTime = short.indexOf(level, t)
                return (
                  <button
                    key={i}
                    title={fmt(peakTime) + " · " + level.toFixed(1) + " LUFS"}
                    aria-label={"Loudness at " + fmt(peakTime)}
                    onClick={() => passage(clip(d, peakTime, 3))}
                  >
                    <span
                      style={{
                        height: Math.max(3, 100 + (level - loudest) * 4) + "%",
                        background: shortAt >= t && shortAt < end ? "var(--dn-mint)" : undefined,
                      }}
                    />
                  </button>
                )
              })}
            </div>
            <small>
              Short-term loudness · {fmt(0)} – {fmt(d.duration)}
            </small>
            {d.correlation !== null && d.correlation < 0.15 && (
              <p role="alert">Low channel correlation. Check the mix in mono before adding stereo width.</p>
            )}
          </div>
          <div className="dn-box">
            <div className="dn-row">
              <h2>
                <AudioLines />
                Frequency balance
              </h2>
              <small>{selected ? range(selected) : "Full song"}</small>
            </div>
            {part.bands.map((v, j) => (
              <div className="dn-band" key={j}>
                <span>{bandNames[j]}</span>
                <div>
                  <i style={{ width: pct(v) }} />
                </div>
                <b>{pct(v)}</b>
              </div>
            ))}
            <small>Average spectral energy share · 30 Hz and above</small>
          </div>
          <div className="dn-box">
            <h2 id="dn-notes">
              <SlidersHorizontal />
              Mix notes
            </h2>
            <p>{selected ? range(selected) : "Full song"} · {compareItem ? "Compared with " + compareItem.track.title : "Choose a reference in Compare recordings to tailor the low-end check."}</p>
            {notes.map((n) => (
              <div className="dn-note" key={n.title}>
                <button className="dn-link" onClick={() => passage(clip(d, n.at - 2, 8))}>
                  <Play />
                  {fmt(n.at)} · {n.title}
                </button>
                <p>{n.text}</p>
              </div>
            ))}
          </div>
        </div>
        <div className="dn-stack">
          <Assistant
            song={song}
            part={part}
            matches={matches}
            search={(q) => {
              const request = updateSearch(q)
              if (request) {
                return featureMatches(song, pool, part, q, request).map(({ example, score }) => ({
                  ...example, score,
                }))
              }
              setFeatures(false)
              return matchTracks(song, pool, part, q)
            }}
            listen={(m) => toggle(m.item.track, m.at, Math.min(m.at + 10, m.item.dna.duration))}
            jump={(t) => passage(clip(d, t))}
            save={(reading) => patch({ reading })}
          />
          <VocalLab key={demucs && song.stems?.separated ? song.stems.center.src : song.track.src} song={song} play={passage} />
          <Lyrics song={song} play={passage} />
          {song.reading && (
            <div className="dn-box">
              <h2>AI interpretation</h2>
              <p>{song.reading.genres.join(" · ")}</p>
              <p>{song.reading.vocal}</p>
              <p>{song.reading.production}</p>
              <div className="dn-actions">
                {song.reading.sections.map((s, i) => (
                  <button className="dn-chip" key={i} onClick={() => passage(s)}>
                    {s.name} · {fmt(s.start)}
                  </button>
                ))}
              </div>
            </div>
          )}
          {(d.channels === 2 || song.stems || v) && (
            <div className="dn-box">
              <h2 id="dn-voice">
                {demucs ? "Vocal profile" : song.method === "REPET" ? "Foreground profile" : "Center focus"}
              </h2>
              <p>
                {demucs
                  ? "Local Demucs estimate. Listen for instrumental bleed and separation artifacts."
                  : song.method === "REPET"
                    ? "REPET estimates non-repeating sound. Pitch and attacks can include instruments."
                    : "Audition centered sound and the remaining stereo mix. This filter can include vocals, drums and other centered instruments."}
              </p>
              {demucs && !v && (
                <p>
                  No reliable voiced frames in this passage. Vocal matching is unavailable for this recording.
                </p>
              )}
              {v && (
                <>
                  <div className="dn-kicker">
                    {range(v)} · {v.end - v.start < d.duration - 1 ? "Excerpt" : "Full recording"}
                  </div>
                  {demucs && <Delivery song={song} part={part} play={passage}/>}
                  <div className="dn-engineering">
                    <div>
                      <small>Median pitch</small>
                      <b>{v.hz} Hz</b>
                    </div>
                    <div>
                      <small>Pitch range · P10–90</small>
                      <b>
                        {v.low}–{v.high} Hz
                      </b>
                    </div>
                    <div>
                      <small>Attack density</small>
                      <b>{v.attacks.toFixed(1)} / s</b>
                    </div>
                    <div>
                      <small>Active time</small>
                      <b>{pct(v.activity)}</b>
                    </div>
                    <div>
                      <small>Pitch span</small>
                      <b>{v.span.toFixed(1)} st</b>
                    </div>
                    <div>
                      <small>Relative to backing</small>
                      <b>{v.level.toFixed(1)} dB</b>
                    </div>
                  </div>
                  <div className="dn-actions">
                    <button className="dn-link" onClick={() => passage(clip(d, v.start))}>
                      <Play />
                      Listen · {fmt(v.start)}
                    </button>
                    <button className="dn-link" onClick={() => passage(clip(d, v.upperAt - 1, 4))}>
                      <Play />
                      Check highs · {fmt(v.upperAt)}
                    </button>
                  </div>
                  <p>
                    At {fmt(v.upperAt)}, 5–10 kHz accounts for {pct(v.upper)} of the measured 150 Hz–10 kHz
                    band. Listen for sharp consonants or cymbals before applying a de-esser.
                  </p>
                </>
              )}
              {v?.curves && <StemBalance curves={v.curves} time={time} foreground={!demucs} seek={seek} />}
              {song.stems ? (
                <div className="dn-actions">
                  {[
                    ["Mix", track],
                    [song.stems.separated ? (demucs ? "Vocals" : "Foreground") : "Center", song.stems.center],
                    [song.stems.separated ? "Backing" : "Residual", song.stems.backing],
                  ].map(([label, t]) => (
                    <button
                      className="dn-chip"
                      key={String(label)}
                      aria-pressed={current.src === (t as Track).src}
                      onClick={() =>
                        toggle(
                          t as Track,
                          audio.current && (selfActive || stemActive) ? audio.current.currentTime : part.start
                        )
                      }
                    >
                      <PlayIcon active={playing && current.src === (t as Track).src} />
                      {String(label)}
                    </button>
                  ))}
                </div>
              ) : (
                d.channels === 2 && (
                  <button className="dn-btn" disabled={splitting} onClick={split}>
                    {splitting ? "Processing locally…" : "Create listening previews"}
                  </button>
                )
              )}
            </div>
          )}
          {other.length > 0 && (
            <div className="dn-box">
              <h2 id="dn-compare">Compare recordings</h2>
              <select
                className="dn-choice"
                value={compare}
                aria-label="Compare recording"
                onChange={(e) => {
                  setReferenceTime(null)
                  setCompare(e.target.value)
                }}
              >
                <option value="">Choose a second mix</option>
                {other.map((o) => (
                  <option key={o.track.src} value={o.track.src}>
                    {o.track.title}
                  </option>
                ))}
              </select>
              {compareItem && (
                <>
                  <div className="dn-ab">
                    <p>
                      <b>A</b> {track.title}
                    </p>
                    <p>
                      <b>B</b> {compareItem.track.title}
                    </p>
                    {d.summary.bands.map((value, i) => {
                      const other = compareItem.dna.summary.bands[i]
                      return (
                        <div key={i} className="dn-ab-row">
                          <span>{bandNames[i]}</span>
                          <div>
                            <i style={{ width: pct(value) }} />
                            <i style={{ width: pct(other) }} />
                          </div>
                          <span>
                            {pct(value)} / {pct(other)}
                          </span>
                        </div>
                      )
                    })}
                  </div>
                  <p>B relative to A · Full track</p>
                  <div className="dn-delta">
                    {[
                      ["Sample peak", compareItem.dna.peak - d.peak],
                      ["RMS", compareItem.dna.rms - d.rms],
                      ["Est. true peak", compareItem.dna.meters.truePeak - truePeak],
                      ...(integrated !== null && compareItem.dna.meters.integrated !== null
                        ? [["Loudness", compareItem.dna.meters.integrated - integrated]]
                        : []),
                      ["Bass share", (compareItem.dna.summary.bass - d.summary.bass) * 100],
                    ].map(([k, v]) => (
                      <span key={k}>
                        {k}
                        <b>
                          {Number(v) > 0 ? "+" : ""}
                          {Number(v).toFixed(1)} {k === "Bass share" ? "pp" : k === "Loudness" ? " LU" : "dB"}
                        </b>
                      </span>
                    ))}
                  </div>
                  <div className="dn-actions">
                    {[track, compareItem.track].map((t, j) => (
                      <button
                        className="dn-chip"
                        key={t.src}
                        aria-pressed={current.src === t.src}
                        onClick={() => {
                          const at = compareStart(j, t.duration)
                          toggle(t, at, at + 10, gains[j])
                        }}
                      >
                        <PlayIcon active={playing && current.src === t.src} />
                        {j ? "B" : "A"} · {fmt(compareStart(j, t.duration))}
                      </button>
                    ))}
                  </div>
                  {canNormalize && (
                    <label className="dn-level">
                      <input
                        type="checkbox"
                        checked={normalize}
                        onChange={(e) => setNormalize(e.target.checked)}
                      />{" "}
                      Match loudness on playback
                    </label>
                  )}
                  <small>
                    {canNormalize && normalize
                      ? "10 s previews · The louder mix is reduced by " +
                        Math.abs(integrated - referenceLevel).toFixed(1) +
                        " dB using full-track loudness."
                      : "10 s previews at original levels."}{" "}
                    {referenceTime === null
                      ? "Select a passage to change the start."
                      : "B starts at the matched passage."}
                  </small>
                </>
              )}
            </div>
          )}
        </div>
      </div>
      {problem && (
        <button className="toast" role="alert" onClick={() => setProblem("")}>
          {problem} ×
        </button>
      )}
      <div className="dn-row dn-section">
        <small>Session ID · {d.fingerprint}</small>
        <button
          className="dn-link"
          onClick={() => {
            setSelected(null)
            setQuery("")
            setFilter("Auto")
            setFeatures(false)
            seek(0)
            setSelected(null)
          }}
        >
          <RotateCcw />
          Reset selection
        </button>
      </div>
    </>
  )
}
