"use client"

import { useMemo, useState } from "react"
import { AudioLines, BookOpen, ChevronRight, Mic2, Play, X } from "lucide-react"
import { featureMatches, fmt, pct, range, vocalSummary, type FeatureGoal, type Recording } from "@/lib/dna/insights"
import type { Slice, Span } from "@/lib/dna/signal"
import { lyricReading } from "@/lib/dna/lyrics"
import { PlayIcon } from "../tracks"

type Passage = (part: Span) => void

export function Delivery({song, part, play}: {song: Recording; part: Slice; play: Passage}) {
  const v = song.voice
  const summary = v && vocalSummary(v)
  if (!v?.detail || !summary) return null
  const { busiest, restful } = summary
  const { centroid, dynamics, presence, windows } = v.detail
  const height = Math.max(1,...windows.map(w=>w.attacks))
  const selected = part.end-part.start < song.dna.duration-0.01
  return <div className="dn-delivery">
    <div className="dn-row"><strong>{summary.flow}</strong><small>Attacks per second</small></div>
    <div className="dn-flow" aria-label="Flow by passage">
      {windows.map(w => {
        const label = range(w) + " · " + w.attacks + " attacks/s · " + pct(w.activity) + " active"
        return <button key={w.start} aria-label={label} title={label} onClick={() => play(w)}
          aria-pressed={selected && part.start < w.end && part.end > w.start}>
          <span style={{height: Math.max(4,100*w.attacks/height)+"%"}}/>
        </button>
      })}
    </div>
    <div className="dn-axis"><span>{fmt(v.start)}</span><span>Select a phrase to listen</span><span>{fmt(v.end)}</span></div>
    <div className="dn-actions">
      {busiest && <button className="dn-chip" onClick={()=>play(busiest)}><Play/>Densest · {fmt(busiest.start)}</button>}
      {restful && busiest && restful.attacks < busiest.attacks &&
        <button className="dn-chip" onClick={()=>play(restful)}><Play/>Spacious · {fmt(restful.start)}</button>}
    </div>
    <p>Attacks track changes in vocal level. Breaths and effects can also register. {summary.delivery} across the analyzed passage.</p>
    <div className="dn-engineering">
      <div><small>Active dynamics</small><b>{dynamics} dB</b></div>
      <div><small>Timbre · {summary.timbre}</small><b>{centroid} Hz</b></div>
      <div><small>Presence · 2–5 kHz</small><b>{pct(presence)}</b></div>
    </div>
    <small>Dynamics show the middle 80% of active levels. Timbre uses the spectral center of the 150 Hz–10 kHz band.</small>
  </div>
}

export function Lyrics({ song, play }: {song: Recording; play: Passage}) {
  const [draft,setDraft] = useState("")
  const data = useMemo(()=>lyricReading(draft),[draft])
  const ai = song.reading
  return <div className="dn-box dn-lyrics" id="dn-lyrics">
    <h2><BookOpen/>Lyrics &amp; emotion</h2>
    {ai && <>
      <div className="dn-kicker">Audio interpretation {ai.language && " · "+ai.language}</div>
      <p>{ai.lyrics || ai.theme || "No clear lyrics reported."}</p>
      {ai.lyrics && ai.theme && <p>{ai.theme}</p>}
      <div className="dn-actions">{[...new Set([...ai.moods,...(ai.topics??[])])].map(tag=><span className="dn-tag" key={tag}>{tag}</span>)}</div>
      {ai.emotion && <p>{ai.emotion}</p>}
      {ai.arc?.map((row,i)=><button key={i} className="dn-emotion" onClick={()=>play(row)}>
        <span><Play/>{fmt(row.start)}</span><div><b>{row.mood}</b><small>{row.evidence}</small></div>
      </button>)}
    </>}
    <p>Paste Romanian lyrics to explore themes on this device. The text stays in this tab and clears when you switch songs.</p>
    <textarea aria-label="Romanian lyrics" placeholder="Lipește versurile aici…" value={draft} maxLength={12000} rows={4} autoComplete="off" spellCheck={false} autoCorrect="off" onChange={e=>setDraft(e.target.value)}/>
    {draft && <div className="dn-row">
      <small>{data.lines} lines · {data.words} words · {data.repeated} repeated lines</small>
      <button className="dn-link" onClick={()=>setDraft("")}><X/>Clear lyrics</button>
    </div>}
    {data.lines > 0 && <div aria-live="polite">
      {data.groups.length ? <>
        <div className="dn-arc">{data.arc.map(a=><div key={a.from}>
          <small>{a.from === a.to ? "Rândul " + a.from : "Rânduri " + a.from + "–" + a.to}</small><b>{a.mood}</b>
        </div>)}</div>
        {data.groups.map(g=><div className="dn-cue" key={g.emotion}>
          <b>{g.emotion} · {g.topic}</b><small>{g.evidence.slice(0,6).join(", ")} · {g.count} {g.count===1?"indiciu":"indicii"}</small>
        </div>)}
      </> : <p>Nu sunt suficiente indicii clare în text.</p>}
      <p>Estimare lexicală după cuvinte și ordinea versurilor. Nu detectează ironia sau intonația. {data.mixed > 0 && "Am omis indiciile apropiate de negații."}</p>
    </div>}
    {!ai && <button className="dn-link" onClick={()=>document.getElementById("dn-assistant")?.scrollIntoView({block:"center"})}>
      Explore optional audio analysis <ChevronRight/>
    </button>}
  </div>
}

type FeatureProps = {
  goal: FeatureGoal
  setGoal: (goal: FeatureGoal) => void
  song: Recording; pool: Recording[]; part: Slice; query: string; playing: string
  play: (item: Recording, at:number) => void
  compare: (item: Recording, at:number) => void
}
export function Features({goal,setGoal,song,pool,part,query,playing,play,compare}: FeatureProps) {
  const hasVoice = song.method === "Demucs" && !!song.voice
  const picks = useMemo(()=>featureMatches(song,pool,part,query,goal),[song,pool,part,query,goal])
  return <div className="dn-features">
    <div className="dn-row">
      <div className="dn-kicker"><Mic2/>Guest part</div>
      <div className="dn-actions">{(["Verse","Hook","Contrast"] as const).map(g=>
        <button key={g} className="dn-chip" aria-pressed={goal===g} onClick={()=>setGoal(g)}>{g}</button>)}</div>
    </div>
    <div className="dn-cards" aria-live="polite">
      {picks.map(({artist,score,roleHint,count,example})=>{
        const {item,at}=example
        return <div key={artist} className="dn-box dn-card">
          <div className="dn-row"><h3 title={artist}>{artist}</h3><b>{score}<small>/100</small></b></div>
          <div className="dn-kicker"><AudioLines/>{count} {count===1?"reference":"references"} · {goal}</div>
          <p>{roleHint}</p>
          <button className="dn-match" onClick={()=>play(item,at)}>
            <span><PlayIcon active={playing===item.track.src}/></span>
            <div><strong title={item.track.title}>{item.track.title}</strong>
              <small>{fmt(at)} · {item.dna.tempo??"—"} BPM · {item.voice?.hz} Hz</small></div>
          </button>
          <button className="dn-link" onClick={()=>compare(item,at)}>Compare mixes<ChevronRight/></button>
        </div>
      })}
      {!picks.length && <div className="dn-box dn-no">
        No eligible artist for this search. Use prepared references named “Artist - Title” with an isolated vocal estimate. Group credits are skipped.
      </div>}
    </div>
    <p>Artist names come from single-artist filenames. Scores combine average sound fit (70%) with {goal==="Hook"?"pitch movement":goal==="Verse"?(hasVoice?"cadence fit":"attack density"):(hasVoice?"register contrast":"pitch movement")} (30%). These excerpts suggest a creative direction. Voices and availability are unverified.</p>
  </div>
}
