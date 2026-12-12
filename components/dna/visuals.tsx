import type { Dna, Span } from "@/lib/dna/signal"
import { clamp, fmt } from "@/lib/dna/insights"
import { useEffect, useRef } from "react"

export function drawRing(
  c: CanvasRenderingContext2D,
  d: Dna,
  x: number,
  y: number,
  r: number,
  part?: Span,
  position = 0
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
      : "hsl(" + Math.round(275 - 67 * s.bass + 150 * s.air) + ", 90%, " + (i % 2 ? 70 : 78) + "%)"
    if (i % 5 === 0) ray(112, i % 15 === 0 ? 118 : 114, "#c0aaff88")
    const v = clamp((d.energy[i] - d.rms + 13) / 20)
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
  part,
  time,
  seek,
}: {
  dna: Dna
  part: Span
  time: number
  seek: (s: number) => void
}) {
  const ref = useRef<HTMLCanvasElement>(null)
  useEffect(() => {
    const c = ref.current?.getContext("2d")
    if (!c) return
    c.clearRect(0, 0, 640, 640)
    drawRing(c, dna, 320, 320, 308, part, time)
  }, [dna, part, time])
  return (
    <div className="dn-orbit">
      <canvas
        width="640"
        height="640"
        ref={ref}
        aria-label="Energy clockwise from the start. Inner ring shows bass share."
        role="img"
        onClick={(e) => {
          const { left, top, width, height } = e.currentTarget.getBoundingClientRect()
          const a = Math.atan2(e.clientX - left - width / 2, top + height / 2 - e.clientY)
          seek((((a + 2 * Math.PI) % (Math.PI * 2)) / (2 * Math.PI)) * dna.duration)
        }}
      />
      <div>
        <b>{dna.tempo ?? "—"}</b>
        <span>BPM</span>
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
