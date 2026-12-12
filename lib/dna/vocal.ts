import { spectrum, type Span } from "./signal"

// Audio is decoded to mono at 16 kHz in browser.ts. All positions are seconds
// from the start of the recording, including silence before the first phrase.
export const vocalRate = 16000
const hop = 160
const quantile = (values: number[], q: number) => {
  const sorted = [...values].sort((a,b) => a-b)
  if (!sorted.length) return 0
  const position = (sorted.length-1)*q
  const low = Math.floor(position), high = Math.ceil(position)
  return sorted[low]+(sorted[high]-sorted[low])*(position-low)
}
const median = (a: number[]) => quantile(a, .5)
const delta = (a: number[]) => a.slice(1).map((x,i) => x-a[i])
const step = (a: number, b: number) => Math.abs(12*Math.log2(a/b))

function levels(samples: Float32Array, bass = false) {
  const env = []
  let low = 0
  for (let i=0; i+hop <= samples.length; i+=hop) {
    let power = 0
    for (let j=i; j<i+hop; j++) {
      if (bass) low += .075 * (samples[j] - low)
      const x = bass ? low : samples[j]
      power += x*x
    }
    env.push(Math.sqrt(power/hop))
  }
  return env
}

function regions(env: number[], gap: number, minimum: number) {
  const threshold = Math.max(.0003, quantile(env,.95)*.11, quantile(env,.999)*.025)
  const spans: Span[] = []
  let start = -1, last = -1
  for (let i=0; i<=env.length; i++) {
    if (env[i] >= threshold) {
      if (start < 0) start = i
      last = i
    } else if (start >= 0 && (i-last >= gap || i === env.length)) {
      if (last+1-start >= minimum) spans.push({start:start/100, end:(last+1)/100})
      start = -1
    }
  }
  return { spans, threshold }
}

function attacks(env: number[], floor: number) {
  const events: number[] = []
  let last = -10
  // Require a local rise from a trough. Count attacks, never syllables.
  for (let i=0; i<env.length-1; i++) {
    const before = env[i-1] ?? 0
    const peak = Math.max(env[i],env[i+1])
    if (i-last >= 8 && peak > 1.45*floor && peak-before > Math.max(.7*floor,.34*peak)
        && env[i] > before + floor*.13) {
      events.push(i/100)
      last = i
    }
  }
  return events
}

function pitch(samples: Float32Array, offset: number, frame: Float64Array) {
  // 40 ms frames, downsampled to 8 kHz for a normalized lag search.
  let mean = 0
  for (let i=0; i<frame.length; i++) {
    const j = offset+2*i
    frame[i] = (samples[j]+samples[j+1])*.5
    mean += frame[i]/frame.length
  }
  for (let i=0; i<frame.length; i++) frame[i] -= mean
  const corr = new Float64Array(116)
  let best = 0
  for (let lag=14; lag<corr.length; lag++) {
    let cross = 0, power = 0
    for (let i=lag; i<frame.length; i++) {
      const a = frame[i], b = frame[i-lag]
      cross += a*b
      power += a*a + b*b
    }
    corr[lag] = 2*cross/Math.max(1e-10,power)
    best = Math.max(best,corr[lag])
  }
  for (let k=15; k<corr.length-1; k++) {
    const a=corr[k-1], b=corr[k], c=corr[k+1]
    if (b >= Math.max(.58,.93*best) && b >= a && b > c) {
      const lag = k + .5*(a-c)/(a-2*b+c)
      return {hz:8000/lag, periodicity:Math.min(1,b)}
    }
  }
  return null
}

function tone(samples: Float32Array, env: number[], threshold: number) {
  const frame = new Float64Array(320)
  const fft = spectrum(512), real = new Float64Array(512), imag = real.slice()
  const window = Float64Array.from(real, (_,i) => .5-.5*Math.cos(2*Math.PI*i/511))
  const notes: number[] = [], changes: number[] = [], noise: number[] = [], centers: number[] = []
  let run = 0, held = 0, last = 0, active = 0
  function finish() {
    if (run >= 9) held += run
    run = 0
    last = 0
  }
  for (let i=0; i+4<=env.length; i+=2) {
    if (env[i+2] < threshold) { finish(); continue }
    active++
    const f = pitch(samples, i*hop, frame)
    if (!f) { finish(); continue }
    const change = last ? step(f.hz,last) : 0
    if (last && change < 3) changes.push(change)
    if (change > .6) finish()
    run++
    last = f.hz
    notes.push(last)
    noise.push(1-f.periodicity)
    for (let j=0; j<512; j++) real[j] = samples[i*hop+j]*window[j]
    imag.fill(0)
    fft(real,imag)
    let energy = 0, weighted = 0
    for (let k=3; k<256; k++) {
      const power = real[k]**2 + imag[k]**2
      energy += power
      weighted += k*power
    }
    centers.push(weighted*vocalRate/512/Math.max(energy,1e-10))
  }
  finish()
  if (notes.length < 25 || notes.length < active*.12) return null
  return {
    sustained:held/notes.length,
    span:step(quantile(notes,.9),quantile(notes,.1)),
    breathiness:median(noise),
    roughness:changes.length >= 12 ? quantile(changes,.75) : null,
    brightness:Math.round(median(centers)),
  }
}

export function vocalFeatures(lead: Float32Array, backing?: Float32Array, adlibs?: Float32Array) {
  const duration = lead.length/vocalRate
  if (duration < 3 || duration > 600) throw new Error("Choose 3 seconds to 10 minutes of vocals.")
  for (const layer of [lead,backing,adlibs]) {
    if (layer && Math.abs(layer.length-lead.length) > .1*vocalRate)
      throw new Error("Export each stem from the same start and end as the song.")
    if (layer && !layer.every(Number.isFinite)) throw new Error("Invalid audio samples.")
  }
  const env = levels(lead)
  const {spans,threshold} = regions(env, 15, 6)
  const texture = tone(lead,env,threshold)
  if (!texture || !spans.length) throw new Error("Too little voiced audio. Try a clearer, isolated vocal take.")
  const pauses = spans.slice(1).map((s,i) => ({start:spans[i].end,end:s.start}))
  const reference = backing && levels(backing,true)
  const beatEvents = reference ? attacks(reference,Math.max(.0002,quantile(reference,.95)*.17)) : []
  return {
    duration, texture, pauses, beatEvents,
    events:attacks(env,threshold),
    interventions:adlibs ? regions(levels(adlibs),25,6).spans : null,
  }
}

export type VocalFeatures = ReturnType<typeof vocalFeatures>
const offset = (t: number, beat: number) => t-Math.round(t/beat)*beat

// Infer phase only from the backing or mix. A vocal cannot be its own timing reference.
export function beatOrigin(events: number[], beat: number) {
  if (events.length < 6 || !Number.isFinite(beat) || beat <= 0) return null
  if (beat < 60/320 || beat > 2) return null
  const bins = Math.round(beat*100)
  const histogram = Array<number>(bins).fill(0)
  for (const t of events) histogram[Math.round((t%beat)/beat*bins)%bins]++
  const scores = histogram.map((n,i) => n*2+histogram[(i+1)%bins]+histogram[(i+bins-1)%bins])
  const best = Math.max(...scores), index = scores.indexOf(best)
  const rival = Math.max(0,...scores.filter((_,i) => Math.abs(offset(i-index,bins)) > 3))
  const origin = index*beat/bins
  const near = events.filter(t=>Math.abs(offset(t-origin,beat))<=.025)
  if (near.length < Math.max(6,events.length*.3) || rival > .9*best) return null
  return origin + median(near.map(t=>offset(t-origin,beat)))
}

export function rhythmDetail(events: number[], bpm: number | null, origin: number | null) {
  const gaps = delta(events)
  const switches: number[] = []
  for (let i=4; i<=gaps.length-4; i++) {
    const before = gaps.slice(i-4,i), after = gaps.slice(i,i+4)
    const a = median(before), b = median(after)
    if (Math.max(...before,...after) > .8 || Math.max(a,b) < 1.45*Math.min(a,b)) continue
    const steady = (values:number[], center:number) => values.filter(v=>Math.abs(v-center)<center*.28).length >= 3
    if (steady(before,a) && steady(after,b) && Math.abs(before[3]-a)<a*.28 &&
        Math.abs(after[0]-b)<b*.28 && events[i]-(switches.at(-1)??-2) >= 1.5)
      switches.push(events[i])
  }
  const triplets: Span[] = []
  let alignment: {ms:number; hits:number; label:string} | null = null
  if (bpm && bpm >= 30 && bpm <= 320) {
    const beat = 60/bpm
    if (origin !== null) {
      const limit = Math.min(.105,beat*.22)
      const hits = events.map(t=>offset(t-origin,beat)).filter(t=>Math.abs(t)<=limit)
      const middle = median(hits)
      const spread = median(hits.map(t=>Math.abs(t-middle)))
      const side = (t: number) => t < -.025 ? "Ahead" : t > .025 ? "Behind" : "On beat"
      const label = side(middle)
      const support = hits.filter(t=>side(t)===label).length
      if (hits.length >= 5 && hits.length >= events.length*.15 &&
          support >= hits.length*.6 && spread <= Math.min(.03,limit*.42))
        alignment = {ms:Math.round(1000*middle),hits:hits.length,label}
    }
    // Require at least four attacks and a consistent pulse over the entire run.
    for (const spacing of [beat/3,beat*2/3]) {
      let start = 0
      for (let i=0; i<=gaps.length; i++) {
        if (i<gaps.length && Math.abs(gaps[i]-spacing)<=spacing*.16 &&
            Math.abs(events[i+1]-events[start]-(i+1-start)*spacing)<=spacing*.24) continue
        if (i-start >= 3) triplets.push({start:events[start],end:events[i]})
        start = i+1
      }
    }
    triplets.sort((a,b)=>a.start-b.start)
  }
  return {alignment,triplets,switches}
}
