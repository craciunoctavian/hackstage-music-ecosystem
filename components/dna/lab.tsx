"use client"

import { memo, useMemo, useState } from "react"
import { AudioLines, BookOpen, ChevronRight, Mic2, Play, X } from "lucide-react"
import { featureMatches, fmt, pct, range, vocalSummary, type FeatureGoal, type Recording } from "@/lib/dna/insights"
import type { Slice, Span } from "@/lib/dna/signal"
import { lyricMetrics, lyricReading, markLyric } from "@/lib/dna/lyrics"
import { useHubActions } from "../hub-context"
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

export const Lyrics = memo(function Lyrics({ song, play }: {song: Recording; play: Passage}) {
  const { audio } = useHubActions()
  const [draft,setDraft] = useState("")
  const [undo,setUndo] = useState("")
  const [issue,setIssue] = useState("")
  function edit(value: string) {
    setDraft(value)
    setUndo("")
    setIssue("")
  }
  function mark() {
    const player = audio.current
    if (!player || player.getAttribute("src") !== song.track.src || player.readyState < 1) {
      setIssue("Play this song first, then tap at the start of each line.")
      return
    }
    try {
      const next = markLyric(draft,Math.min(player.currentTime,song.dna.duration))
      setUndo(draft)
      setDraft(next)
      setIssue("")
    } catch (e) {
      setIssue((e as Error).message)
    }
  }
  const metrics = useMemo(()=>lyricMetrics(draft,song.dna.duration),[draft,song.dna.duration])
  const data = useMemo(()=>lyricReading(metrics.clean),[metrics.clean])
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
    <p>Paste Romanian lyrics to find rhymes, repeated hooks and themes. The text stays in this tab and clears when you switch songs.</p>
    <details className="dn-cue-format">
      <summary>Add timestamps for syllables per second</summary>
      <p>Start each line with a time. Add a final time on its own to close the last line. Mark ad-libs in parentheses. For an exact count, add a vertical bar and the number of performed lead syllables.</p>
      <pre>{`[00:12.00] Vin pe beat (hei) | 3
[00:13.50] Nu mă opresc | 4
[00:15.00]`}</pre>
    </details>
    <textarea aria-label="Romanian lyrics" placeholder="Lipește versurile aici…" value={draft} maxLength={12000} rows={4} autoComplete="off" spellCheck={false} autoCorrect="off" onChange={e=>edit(e.target.value)}/>
    {draft && <div className="dn-row">
      <small>{data.lines} lines · {data.words} words · {data.repeated} repeated lines</small>
      <button className="dn-link" onClick={()=>edit("")}><X/>Clear lyrics</button>
    </div>}
    {draft.trim() && <>
      <div className="dn-actions dn-mark">
        <button className="dn-chip" onClick={()=>play({start:0,end:song.dna.duration})}><Play/>Play from start</button>
        <button className="dn-chip" onClick={mark}>Mark next line</button>
        {undo && <button className="dn-link" onClick={()=>edit(undo)}>Undo mark</button>}
      </div>
      <small>Tap at each line start while listening. Tap once more at the end of the last line.</small>
      {issue && <p role="alert">{issue}</p>}
    </>}
    {metrics.invalid && <p role="alert">Use increasing times within this track, in [mm:ss.xx] format.</p>}
    {metrics.adlibs > 0 && <p>{metrics.adlibs} marked ad-libs{metrics.adlibRate !== null && " · "+metrics.adlibRate.toFixed(1)+" per minute across timed lines"}</p>}
    {metrics.lineCount > 0 && <div className="dn-vocal-data">
      <h3>Delivery &amp; rhyme density</h3>
      <div className="dn-engineering">
        <div><small>Syllables / s</small><b>{metrics.rate === null ? "Add times" : metrics.rate.toFixed(2)}</b>
          {metrics.rate !== null && <small>{metrics.estimated ? "Estimated" : "Counted"} · {metrics.timed.length} timed lines</small>}</div>
        <div><small>Internal rhymes</small><b>{pct(metrics.internal/metrics.wordCount)}</b><small>of words</small></div>
        <div><small>End rhymes</small><b>{metrics.lineCount > 1 ? pct(metrics.ends/metrics.lineCount) : "Add lines"}</b><small>of lines</small></div>
      </div>
      {metrics.pairs.length > 0 && <div className="dn-actions">
        {metrics.pairs.map(pair=><span className="dn-tag" key={pair}>{pair}</span>)}
      </div>}
      <p>Rhyme candidates use similar spellings within a line or across four nearby line endings. Stress and pronunciation can change the result.</p>
      {metrics.rate !== null && <>
        <p>Line rates include gaps up to the next timestamp. {metrics.estimated && "Unmarked counts use Romanian vowel patterns. Correct elisions and English words with a manual count."}</p>
        <div className="dn-moments">{metrics.timed.map(cue=>
          <button key={cue.start} className="dn-chip" onClick={()=>play({start:cue.start,end:cue.end})}>
            <Play/>{fmt(cue.start)} · {cue.manual ? "" : "≈"}{cue.rate.toFixed(1)} syll/s
          </button>)}</div>
      </>}
      {metrics.repeated.length > 0 && <>
        <h3>Repeated phrases</h3>
        {metrics.repeated.map(p=><div key={p.text} className="dn-phrase"><b>{p.times}×</b> {p.text}</div>)}
      </>}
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
})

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
