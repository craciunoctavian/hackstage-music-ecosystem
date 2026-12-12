"use client"

import { memo, useEffect, useMemo, useRef, useState } from "react"
import { Mic2, Play, Upload, X } from "lucide-react"
import { processVocals } from "@/lib/dna/browser"
import { fmt, pct } from "@/lib/dna/insights"
import type { Span } from "@/lib/dna/signal"
import { beatOrigin, rhythmDetail, type VocalFeatures } from "@/lib/dna/vocal"
import type { Entry } from "./session"

type Play = (span: Span) => void
type Source = "prepared" | "file" | "solo"
const seconds = (p: Span) => p.end - p.start
const stamp = (t: number) => fmt(t) + "." + Math.floor((t % 1) * 10 + 1e-6)

function StemInput({ label, file, change }: {
  label: string
  file?: File
  change: (file?: File) => void
}) {
  const input = useRef<HTMLInputElement>(null)
  return <div className="dn-stem-input">
    <input type="file" accept="audio/*,.wav,.flac,.m4a" hidden ref={input} aria-label={label}
      onChange={e => {
        const picked = e.target.files?.[0]
        if (picked) change(picked)
        e.target.value = ""
      }} />
    <button className="dn-btn" onClick={()=>input.current?.click()} title={file?.name}>
      <Upload/><span>{file?.name ?? label}</span>
    </button>
    {file && <button className="dn-link" aria-label={"Remove " + label} onClick={()=>change()}><X/></button>}
  </div>
}

export const VocalLab = memo(function VocalLab({ song, play }: { song: Entry; play: Play }) {
  const prepared = song.method === "Demucs" && song.stems?.separated ? song.stems : undefined
  const [source, setSource] = useState<Source>(prepared ? "prepared" : "file")
  const [lead, setLead] = useState<File>()
  const [extras, setExtras] = useState<File>()
  const [features, setFeatures] = useState<VocalFeatures>()
  const [error, setError] = useState("")
  const [busy, setBusy] = useState(false)
  const job = useRef<AbortController | null>(null)
  useEffect(() => () => job.current?.abort(), [])

  function reset() {
    job.current?.abort()
    job.current = null
    setBusy(false)
    setFeatures(undefined)
    setError("")
  }

  const input = source === "prepared" ? prepared?.center : source === "solo" ? song.track : lead
  const backing = source === "solo" ? undefined : prepared?.backing ?? song.track
  async function run() {
    if (!input || job.current) return
    const task = new AbortController()
    job.current = task
    setBusy(true)
    setError("")
    try {
      const result = await processVocals(song.track,input,backing,extras,task.signal)
      if (!task.signal.aborted) setFeatures(result)
    } catch (e) {
      if (!task.signal.aborted) setError(e instanceof Error ? e.message : "Could not read the vocal.")
    } finally {
      if (job.current === task) {
        setBusy(false)
        job.current = null
      }
    }
  }

  return <section className="dn-box dn-vocal-lab" id="dn-vocal-lab">
    <h2><Mic2/>Advanced vocal DNA</h2>
    <p>Measure the full take on this device. Choose an isolated vocal and use stems exported from the same start and end as the song.</p>
    <div className="dn-actions" role="group" aria-label="Vocal source">
      {(["prepared","file","solo"] as const).map(key => key === "prepared" && !prepared ? null :
        <button key={key} className="dn-chip" aria-pressed={key === source}
          onClick={()=>{ if (key !== source) { reset(); setSource(key) } }}>
          {{prepared:"Demucs vocals",file:"Add lead stem",solo:"This track is a cappella"}[key]}
        </button>)}
    </div>
    <div className="dn-stems">
      {source === "file" && <StemInput label="Choose lead vocal" file={lead} change={f=>{ reset(); setLead(f) }}/>}
      <StemInput label="Ad-lib stem (optional)" file={extras} change={f=>{ reset(); setExtras(f) }}/>
    </div>
    {source === "prepared" && <p>Demucs may include backing singers, doubles or instrumental bleed. Use a separate lead for cleaner timing.</p>}
    {source === "solo" && <p>Use this only for an isolated recording. Enter the song tempo and a known beat time to check alignment.</p>}
    <div className="dn-actions">
      {busy ? <button className="dn-btn" onClick={reset}><X/>Cancel analysis</button>
        : features ? <button className="dn-link" onClick={()=>{ reset(); setLead(undefined); setExtras(undefined) }}>Clear analysis and stems</button>
        : <button className="dn-btn primary" disabled={!input} onClick={run}>Analyze vocals</button>}
      <button className="dn-link" onClick={()=>document.getElementById("dn-lyrics")?.scrollIntoView({block:"start"})}>
        Syllables, rhymes &amp; hooks ↓
      </button>
    </div>
    {busy && <p role="status">Listening for voiced passages and rhythmic changes…</p>}
    {error && <p role="alert" className="dn-hot">{error}</p>}
    {features && <VocalResults data={features} bpm={song.dna.tempo} play={play}
      reference={backing ? prepared ? "backing stem" : "song mix" : null}/>}
  </section>
})

function VocalResults({data, bpm, play, reference}: {
  data: VocalFeatures; bpm: number | null; play: Play; reference: string | null
}) {
  const [anchor,setAnchor] = useState("")
  const inferred = useMemo(()=>bpm ? beatOrigin(data.beatEvents,60/bpm) : null,[bpm,data])
  const invalid = !!anchor && (!Number.isFinite(+anchor) || +anchor < 0 || +anchor >= data.duration)
  const origin = invalid ? null : anchor ? Number(anchor) : inferred
  const rhythm = useMemo(()=>rhythmDetail(data.events,bpm,origin),[data,bpm,origin])
  const {alignment, switches, triplets} = rhythm
  const {texture, pauses, interventions} = data
  const clips = useMemo(()=>[
    ...switches.map(t=>({start:t,end:t,label:"Flow switch"})),
    ...triplets.map(p=>({...p,label:"Triplets"})),
    ...(interventions ?? []).map(p=>({...p,label:"Ad-lib"})),
  ].sort((a,b)=>a.start-b.start),[switches,triplets,interventions])
  const longest = useMemo(()=>[...pauses].sort((a,b)=>seconds(b)-seconds(a))[0],[pauses])
  const hear = (p:Span) => play({start:Math.max(0,p.start-1.5),end:Math.min(data.duration,p.end+1.5)})
  const delivery = texture.sustained >= .55 && texture.span >= 2 ? "Sung tendency"
    : texture.sustained <= .25 && data.events.length >= 8 ? "Speech-like tendency" : "Mixed or unclear"
  return <div className="dn-vocal-data">
    <h3>Rhythm &amp; timing</h3>
    <div className="dn-row">
      <small>{bpm ? bpm+" BPM" : "Set BPM in Edit"} · {anchor ? "Manual grid" : reference ?? "No backing"}</small>
      <label>Known beat (s) <input type="number" step=".001" min="0" max={data.duration}
        value={anchor} placeholder="Auto" aria-invalid={invalid} onChange={e=>setAnchor(e.target.value)}/></label>
    </div>
    {invalid && <p role="alert">Choose a beat time inside the song.</p>}
    <div className="dn-engineering">
      <div><small>Beat alignment</small><b>{alignment?.label ?? "Unclear"}</b>
        {alignment && <small>{alignment.ms>0?"+":""}{alignment.ms} ms median</small>}</div>
      <div><small>Flow switches</small><b>{switches.length}</b><small>Cadence changes</small></div>
      <div><small>Triplet runs</small><b>{bpm ? triplets.length : "Needs BPM"}</b><small>Candidate patterns</small></div>
    </div>
    <p>{!bpm ? "Edit the track tempo above to enable beat and triplet analysis."
      : origin === null ? "No reliable beat grid. Enter the time of a known beat above."
      : alignment ? alignment.hits+" attacks near beats. The on-beat range is ±25 ms."
      : "Too few consistent attacks near beats to call a timing tendency."} Timing uses vocal attacks. Verify the tempo, especially at half or double time.</p>
    <h3>Phrase spacing</h3>
    <div className="dn-engineering">
      <div><small>150–399 ms</small><b>{pauses.filter(p=>seconds(p)<.4-1e-6).length}</b></div>
      <div><small>400–999 ms</small><b>{pauses.filter(p=>seconds(p)>=.4-1e-6 && seconds(p)<1-1e-6).length}</b></div>
      <div><small>1 s or longer</small><b>{pauses.filter(p=>seconds(p)>=1-1e-6).length}</b></div>
    </div>
    <p>Quiet gaps between phrases can include breaths or arrangement breaks.</p>
    {longest && <button className="dn-chip" onClick={()=>hear(longest)}>
      <Play/>Longest gap · {seconds(longest).toFixed(2)} s at {stamp(longest.start)}
    </button>}
    <h3>Melodicity &amp; texture</h3>
    <div className="dn-row"><b>{delivery}</b><small>{pct(texture.sustained)} sustained · {texture.span.toFixed(1)} semitones</small></div>
    <div className="dn-hold"><span style={{width:pct(texture.sustained)}}/></div>
    <div className="dn-engineering">
      <div><small>Breathiness cue</small><b>{pct(texture.breathiness)}</b><small>Aperiodicity</small></div>
      <div><small>Roughness cue</small><b>{texture.roughness === null ? "Unclear" : texture.roughness.toFixed(2)+" st"}</b><small>Pitch fluctuation</small></div>
      <div><small>Brightness</small><b>{texture.brightness} Hz</b><small>Spectral center</small></div>
    </div>
    <details><summary>How to interpret these cues</summary>
      <p>Melodicity combines pitch range with the share of voiced frames held steadily for at least 180 ms. Rap and singing can overlap. Breathiness uses loss of periodicity. Roughness uses the upper quartile of small pitch changes over 20 ms. Vibrato, processing and bleed affect both.</p>
      <p>Flow switches compare four attack intervals on each side of a change. Triplet runs need at least four attacks spaced about one or two thirds of a beat apart.</p>
    </details>
    <h3>Ad-lib density</h3>
    {interventions ? <p><b>{(interventions.length*60/data.duration).toFixed(1)} per minute</b> · {interventions.length} vocal bursts in the ad-lib stem, merging gaps under 250 ms.</p>
      : <p>Add a separate ad-lib stem above, or mark ad-libs in parentheses in your timed lyrics.</p>}
    {clips.length > 0 && <details open>
      <summary>Listen in the song · {clips.length} moments</summary>
      <div className="dn-moments">{clips.map((p,i)=>
        <button key={i} className="dn-chip" onClick={()=>hear(p)}><Play/>{stamp(p.start)} · {p.label}</button>)}</div>
    </details>}
  </div>
}
