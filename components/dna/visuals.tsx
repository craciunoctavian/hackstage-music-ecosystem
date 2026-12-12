import type { Dna, Span } from "@/lib/dna/signal"
import { clamp, fmt, pct, type VocalWindow } from "@/lib/dna/insights"
import { useEffect, useRef, useState } from "react"

type Layer = "Energy" | "Bass" | "Flow"

function sample(d:Dna, t:number, layer:Layer, flow?:VocalWindow[]) {
  const section = d.slices[Math.min(d.slices.length - 1, Math.floor(t/5))]
  const rms = d.energy[Math.min(d.energy.length-1, Math.floor(t*d.energy.length/d.duration))]
  const window = layer === "Flow" ? flow?.find(w=>w.start<=t && t<w.end) : undefined
  if (layer === "Flow") return {v: (window?.attacks ?? 0)/6, text: window ? window.attacks.toFixed(1)+" /s" : "No data"}
  if (layer === "Bass") return {v: section.bass, text:pct(section.bass)}
  return {v: clamp((rms-d.rms+13)/20), text: Math.round(rms)+" dBFS"}
}

export function drawRing(
  c: CanvasRenderingContext2D,
  d: Dna,
  x: number,
  y: number,
  r: number,
  part?: Span,
  position = 0,
  layer: Layer = "Energy",
  flow?: VocalWindow[]
) {
  c.save()
  c.translate(x, y)
  c.scale(r / 120, r / 120)
  const circle = (r: number, color: string, w = 1) => {
    c.beginPath()
    c.arc(0, 0, r, 0, Math.PI * 2)
    c.strokeStyle = color
    c.lineWidth = w
    c.stroke()
  }
  circle(52, "#af8cff66")
  circle(115, "#bc9eff22")
  const ray = (from: number, to: number, color: string, w = 1) => {
    c.strokeStyle = color
    c.lineWidth = w
    c.beginPath()
    c.moveTo(0, -from)
    c.lineTo(0, -to)
    c.stroke()
  }
  c.lineCap = "round"
  const step = (Math.PI * 2) / d.energy.length
  for (let i = 0; i < d.energy.length; i++) {
    const t = (i / d.energy.length) * d.duration
    const s = d.slices[Math.min(d.slices.length - 1, Math.floor(t / 5))]
    const selected = part && part.end - part.start < d.duration && t >= part.start && t <= part.end
    const color = selected
      ? "#65fad5"
      : layer === "Flow" ? (i%2 ? "#68e5c4" : "#b4f8e6")
      : layer === "Bass" ? (i%2 ? "#efa37d" : "#ffcf9c")
      : "hsl(" + Math.round(275 - 67 * s.bass + 150 * s.air) + ", 90%, " + (i % 2 ? 70 : 78) + "%)"
    if (i % 5 === 0) ray(112, i % 15 === 0 ? 118 : 114, "#c0aaff88")
    const v = clamp(sample(d, t, layer, flow).v)
    ray(66, 69 + 40 * v, color, 1.56)
    ray(54, 55 + 9 * s.bass, "#b094ff", 1.3)
    c.rotate(step)
  }
  c.rotate((position / d.duration) * Math.PI * 2)
  ray(64, 112, "#ffffff", 1.6)
  c.fillStyle = "#fff"
  c.beginPath()
  c.arc(0, -112, 2.7, 0, 2 * Math.PI)
  c.fill()
  c.restore()
}

export function Fingerprint({
  dna,
  flow,
  part,
  time,
  seek,
}: {
  dna: Dna
  flow?: VocalWindow[]
  part: Span
  time: number
  seek: (s: number) => void
}) {
  const ref = useRef<HTMLCanvasElement>(null)
  const [layer, setLayer] = useState<Layer>("Energy")
  const [hover,setHover] = useState<number|null>(null)
  const at = hover ?? time
  const value = sample(dna,at,layer,flow)
  function point(e: React.MouseEvent<HTMLCanvasElement>) {
    const { left, top, width, height } = e.currentTarget.getBoundingClientRect()
    const angle = Math.atan2(e.clientX - left - width/2, top + height/2 - e.clientY)
    return (((angle + 2*Math.PI) % (2*Math.PI)) / (2*Math.PI)) * dna.duration
  }
  useEffect(() => {
    const c = ref.current?.getContext("2d")
    if (!c) return
    c.clearRect(0, 0, 640, 640)
    drawRing(c, dna, 320, 320, 308, part, at, layer, flow)
  }, [dna, part, at, layer, flow])
  return (
    <div className="dn-instrument">
      <div className="dn-orbit">
        <canvas width="640" height="640" ref={ref}
          aria-label={layer + " clockwise. Use arrow keys to select a passage."}
          role="slider" tabIndex={0} aria-valuemin={0} aria-valuemax={dna.duration}
          aria-valuenow={Math.min(at,dna.duration)} aria-valuetext={fmt(at)+" · "+value.text}
          onMouseMove={e=>setHover(point(e))} onMouseLeave={()=>setHover(null)}
          onClick={e=>{setHover(null);seek(point(e))}}
          onKeyDown={e=>{
            const to = ({ArrowRight:time+5,ArrowLeft:time-5,ArrowUp:time+5,ArrowDown:time-5,Home:0,End:dna.duration} as Record<string,number>)[e.key]
            if (typeof to === "number") {e.preventDefault();setHover(null);seek(to)}
          }}/>
        <div>
          <b className={hover!==null || layer!=="Energy"?"dn-reading":""}>
            {hover!==null || layer!=="Energy" ? value.text : (dna.tempo ?? "—")}
          </b>
          <span>{hover!==null || layer!=="Energy" ? fmt(at) : "BPM"}</span>
        </div>
      </div>
      <div className="dn-modes dn-layers">
        {(["Energy","Bass","Flow"] as const).map(x=>x==="Flow" && !flow?.length ? null :
          <button key={x} aria-pressed={x===layer} onClick={()=>setLayer(x)}>{x}</button>)}
      </div>
    </div>
  )
}

export function Wave({
  dna,
  part,
  time,
  seek,
}: {
  dna: Dna
  part: Span
  time: number
  seek: (s: number) => void
}) {
  const d = dna.duration,
    p = dna.waveform
  return (
    <div className="dn-wave">
      <div className="dn-peaks">
        <svg viewBox="0 0 960 70" preserveAspectRatio="none" aria-hidden="true">
          <rect
            x={(960 * part.start) / d}
            width={(960 * (part.end - part.start)) / d}
            height="70"
            rx="4"
            fill="#9b7eff"
            opacity={part.end - part.start === d ? 0 : 0.18}
          />
          {p.map((a, j) => {
            const sec = (j * d) / p.length,
              h = Math.max(1, a * 33)
            return (
              <path
                key={j}
                d={"M" + (j * 3 + 1) + " " + (35 - h) + "v" + 2 * h}
                strokeWidth="1.85"
                strokeLinecap="round"
                stroke={sec < time ? "#67f6d2" : sec >= part.start && sec <= part.end ? "#c3aaff" : "#756490"}
              />
            )
          })}
          <path d={"M" + (time / d) * 960 + " 0v70"} stroke="white" strokeWidth="2" />
        </svg>
        <input
          aria-label="Seek and select a 15 second passage"
          type="range"
          min={0}
          step={0.1}
          max={d}
          value={time}
          onChange={(e) => seek(Number(e.target.value))}
        />
      </div>
      <div className="dn-axis">
        {[0, 0.25, 0.5, 0.75, 1].map((f) => (
          <span key={f}>{fmt(d * f)}</span>
        ))}
      </div>
    </div>
  )
}

export function StemBalance({
  curves,
  time,
  seek,
  foreground,
}: {
  curves: [number[], number[]]
  time: number
  seek: (s: number) => void
  foreground: boolean
}) {
  const [voice, backing] = curves
  const length = Math.min(voice.length, backing.length)
  const moment = Math.min(length - 1, Math.max(0, Math.floor(time)))
  const ceiling = Math.max(...voice, ...backing)
  const label = foreground ? "Foreground" : "Vocals"
  const diff = voice[moment] - backing[moment]
  const relative =
    voice[moment] < ceiling - 48 || backing[moment] < ceiling - 48
      ? "Low signal"
      : (diff > 0 ? "+" : "") + diff.toFixed(1) + " dB vs backing"
  return (
    <div className="dn-stembalance">
      <div className="dn-row">
        <strong>{label} / backing</strong>
        <small>
          {fmt(moment)} · {relative}
        </small>
      </div>
      <div className="dn-peaks">
        <svg viewBox={"0 0 " + length + " 104"} preserveAspectRatio="none" aria-hidden="true">
          {curves.map((levels, index) =>
            levels.slice(0, length).map((level, i) => {
              const height = Math.max(0.6, clamp((level - ceiling + 42) / 42) * 48)
              return (
                <rect
                  key={i}
                  x={i}
                  y={index === 0 ? 50 - height : 54}
                  width=".83"
                  height={height}
                  fill={index === 0 ? "#bc9aff" : "#60ebc5"}
                  opacity={i < moment ? 0.55 : 1}
                />
              )
            })
          )}
          <rect x={moment} y="0" width=".85" height="104" fill="white" />
        </svg>
        <input
          type="range"
          min="0"
          max={Math.max(0, length - 1)}
          step="1"
          value={moment}
          aria-label="Seek by vocal and backing balance"
          onChange={(e) => seek(Number(e.target.value))}
        />
      </div>
      <div className="dn-axis">
        <span>{fmt(0)}</span>
        <span>{label} above · Backing below</span>
        <span>{fmt(length - 1)}</span>
      </div>
    </div>
  )
}
