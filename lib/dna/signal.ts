// The analyzer only receives decoded samples. Titles, file names and tags never affect it.
export type Span = { start: number; end: number }
export type Slice = Span & { rms: number; bass: number; air: number; motion: number; bands: number[] }
export type Dna = {
  duration: number
  channels: number
  sampleRate: number
  peak: number
  peakAt: number
  meters: ReturnType<typeof meter>
  correlation: number | null
  rms: number
  width: number | null
  tempo: number | null
  alternate: number | null
  key: string | null
  runnerUp: string | null
  waveform: number[]
  energy: number[]
  slices: Slice[]
  summary: Slice
  preview: Span
  changes: number[]
  fingerprint: string
}

export const keys = ["C", "C♯", "D", "E♭", "E", "F", "F♯", "G", "A♭", "A", "B♭", "B"]
export const keyNames = keys.flatMap((k) => [k + " major", k + " minor"])
const profiles = [
  [6.35, 2.23, 3.48, 2.33, 4.38, 4.09, 2.52, 5.19, 2.39, 3.66, 2.29, 2.88],
  [6.33, 2.68, 3.52, 5.38, 2.6, 3.53, 2.54, 4.75, 3.98, 2.69, 3.34, 3.17],
]
const db = (v: number) => 20 * Math.log10(Math.max(1e-6, v))
const sum = (a: number[]) => a.reduce((x, y) => x + y, 0)
const zeros = (n: number) => Array<number>(n).fill(0)
const unit = (a: number[]) => {
  const mean = sum(a) / a.length
  const norm = Math.hypot(...a.map((v) => v - mean)) || 1
  return a.map((v) => (v - mean) / norm)
}
export const round = (v: number, precision = 1) => Number(v.toFixed(precision))

function tonality(pitches: number[]) {
  const chroma = unit(pitches)
  const scores = keyNames
    .map((name, i) => {
      const profile = unit(profiles[i % 2])
      return { name, score: sum(chroma.map((v, n) => v * profile[(12 + n - (i >> 1)) % 12])) }
    })
    .sort((a, b) => b.score - a.score)
  if (scores[0].score < 0.38 || sum(pitches) < 1e-4) return { key: null, runnerUp: null }
  return { key: scores[0].name, runnerUp: scores[0].score - scores[1].score < 0.12 ? scores[1].name : null }
}

// Radix-2 Fourier transform, reused for all windows in a job.
export function spectrum(size: number) {
  const c = new Float64Array(size / 2),
    s = c.slice(),
    swaps: number[] = []
  for (let k = 0; k < size / 2; k++) {
    c[k] = Math.cos((2 * Math.PI * k) / size)
    s[k] = Math.sin((2 * Math.PI * k) / size)
  }
  for (let k = 1, j = 0; k < size; k++) {
    let b = size >> 1
    while (j & b) {
      j ^= b
      b >>= 1
    }
    j ^= b
    if (k < j) swaps.push(k, j)
  }
  return (re: Float64Array, im: Float64Array, inverse = false) => {
    for (let k = 0; k < swaps.length; k += 2) {
      const a = swaps[k],
        b = swaps[k + 1],
        r = re[a],
        v = im[a]
      re[a] = re[b]
      re[b] = r
      im[a] = im[b]
      im[b] = v
    }
    for (let h = 1; h < size; h *= 2) {
      const step = size / (2 * h)
      for (let j = 0; j < size; j += 2 * h)
        for (let k = 0; k < h; k++) {
          const a = j + k,
            b = a + h,
            p = k * step,
            cs = c[p],
            sn = inverse ? s[p] : -s[p]
          const r = re[b] * cs - im[b] * sn,
            v = re[b] * sn + im[b] * cs
          re[b] = re[a] - r
          im[b] = im[a] - v
          re[a] += r
          im[a] += v
        }
    }
    if (inverse)
      for (let j = 0; j < size; j++) {
        re[j] /= size
        im[j] /= size
      }
  }
}

// Estimate a pulse from onset periodicity in 10 ms frames. Keep octave ambiguity visible.
function pulse(signal: number[]) {
  const none = { tempo: null, alternate: null }
  if (signal.length < 500) return none
  const mean = sum(signal) / signal.length
  const flux = signal.map((v) => v - mean)
  const power = sum(flux.map((x) => x * x))
  if (power < 1e-6) return none
  const r = zeros(710)
  for (let lag = 29; lag < r.length; lag++) {
    let val = 0
    for (let i = lag; i < flux.length; i++) val += flux[i] * flux[i - lag]
    r[lag] = val / power
  }
  const score = (bpm: number) => {
    let v = 0
    for (let k = 1; k <= 7; k++) {
      const lag = (6000 * k) / bpm,
        i = Math.floor(lag)
      v += ((1 - lag + i) * r[i] + (lag - i) * r[i + 1]) / Math.sqrt(k)
    }
    return v
  }
  let best = 0,
    bpm = 0
  for (let i = 600; i <= 1980; i++) {
    const value = score(i / 10)
    if (value > best) {
      best = value
      bpm = i / 10
    }
  }
  if (best < 0.21) return none
  const other = bpm >= 120 ? bpm / 2 : bpm * 2
  const alternate = other <= 205 && score(other) > best * 0.52 ? round(other) : null
  return { tempo: bpm, alternate }
}

export function summarize(slices: Slice[], span: Span): Slice {
  const weights = slices.map((s) => Math.max(0, Math.min(span.end, s.end) - Math.max(span.start, s.start)))
  const total = sum(weights) || 1
  const average = (f: (s: Slice) => number) => sum(slices.map((s, i) => weights[i] * f(s))) / total
  const bands = slices[0].bands.map((_, j) => average((s) => s.bands[j]))
  return {
    ...span,
    rms: db(Math.sqrt(average((s) => 10 ** (s.rms / 10)))),
    bass: bands[0] + bands[1],
    air: bands[5] + bands[6],
    motion: average((s) => s.motion),
    bands,
  }
}

export function analyze(left: Float32Array, right: Float32Array | undefined, sr: number): Dna {
  const n = left.length,
    duration = n / sr
  if (
    !Number.isFinite(duration) ||
    duration < 3 ||
    duration > 600 ||
    sr < 16000 ||
    sr > 96000 ||
    (right && right.length !== n)
  )
    throw new Error("Choose a mono or stereo recording between 3 seconds and 10 minutes.")
  const mono = new Float32Array(n),
    waveform = zeros(320),
    energy = zeros(180)
  let peak = 0,
    peakAt = 0,
    power = 0,
    side = 0,
    ll = 0,
    rr = 0,
    lr = 0,
    hash = 2166136261
  const step = Math.round(sr / 100),
    frames = Math.floor(n / step),
    onsets = zeros(frames)
  let smooth = 0,
    prevLo = 0,
    prevHi = 0,
    lo = 0,
    hi = 0
  const alpha = 1 - Math.exp((-2 * Math.PI * 180) / sr)
  for (let i = 0; i < n; i++) {
    const l = left[i],
      r = right ? right[i] : l,
      p = Math.max(Math.abs(l), Math.abs(r)),
      a = (l * l + r * r) / 2
    ll += l * l
    rr += r * r
    lr += l * r
    power += a
    side += ((l - r) * (l - r)) / 4
    if (p > peak) {
      peak = p
      peakAt = i / sr
    }
    const w = Math.floor((i * 320) / n)
    waveform[w] = Math.max(waveform[w], p)
    energy[Math.floor((i * 180) / n)] += a
    const v = (l + r) / 2
    mono[i] = v
    smooth += alpha * (v - smooth)
    lo += smooth * smooth
    hi += (v - smooth) * (v - smooth)
    if (i % step === step - 1) {
      const low = Math.log1p((1000 * lo) / step),
        high = Math.log1p((1000 * hi) / step)
      onsets[Math.floor(i / step)] = Math.max(0, low - prevLo) + Math.max(0, high - prevHi)
      lo = hi = 0
      prevLo = low
      prevHi = high
    }
    if ((i & 63) === 0) hash = Math.imul(hash ^ ((l * 32767) | 0) ^ (((r * 32767) | 0) << 16), 16777619)
  }
  if (!Number.isFinite(power) || peak < 1e-5)
    throw new Error("No usable signal. Try a recording with audible sound.")
  const rms = db(Math.sqrt(power / n))
  // For a phase-cancelled mix, retain pitch evidence from the left channel.
  if (side > power * 0.96) mono.set(left)
  const size = sr >= 32000 ? 8192 : 4096,
    fft = spectrum(size),
    re = new Float64Array(size),
    im = re.slice()
  const window = Float64Array.from(re, (_, k) => 0.5 - 0.5 * Math.cos((2 * Math.PI * k) / (size - 1)))
  const mags = new Float64Array(size / 2),
    pitches = zeros(12)
  const edges = [65, 150, 400, 1200, 3500, 7500, Infinity]
  const slices: Slice[] = []
  for (let t = 0; t < duration; t += 5) {
    const start = Math.round(t * sr),
      end = Math.min(start + 5 * sr, n)
    const bands = zeros(edges.length)
    let weight = 0
    for (let offset = start; offset + size <= end; offset += Math.floor(sr * 0.12)) {
      for (let j = 0; j < size; j++) re[j] = mono[offset + j] * window[j]
      im.fill(0)
      fft(re, im)
      let band = 0
      for (let k = 1; k < mags.length; k++) {
        const f = (k * sr) / size
        mags[k] = re[k] * re[k] + im[k] * im[k]
        if (f < 30) continue
        while (f >= edges[band]) band++
        bands[band] += mags[k]
        weight += mags[k]
      }
      for (let k = Math.ceil((48 * size) / sr); k < (1600 * size) / sr; k++) {
        if (mags[k] <= mags[k - 1] || mags[k] < mags[k + 1] || mags[k] < 0.001) continue
        const a = Math.log(mags[k - 1] + 1e-9),
          b = Math.log(mags[k]),
          c = Math.log(mags[k + 1] + 1e-9)
        const f = ((k + (0.5 * (a - c)) / (a - 2 * b + c)) * sr) / size
        const pitch = 69 + 12 * Math.log2(f / 440),
          note = Math.round(pitch)
        pitches[note % 12] += Math.pow(mags[k], 0.38) * (1 - Math.abs(note - pitch))
      }
    }
    for (let k = 0; k < bands.length; k++) bands[k] /= weight || 1
    let level = 0
    for (let j = start; j < end; j++) level += right ? (left[j] ** 2 + right[j] ** 2) / 2 : left[j] ** 2
    const motion = sum(onsets.slice(t * 100, (t + 5) * 100)) / ((end - start) / sr)
    slices.push({
      start: t,
      end: end / sr,
      rms: db(Math.sqrt(level / (end - start))),
      bass: bands[0] + bands[1],
      air: bands[5] + bands[6],
      motion,
      bands,
    })
  }
  const len = Math.min(15, Math.floor(duration)),
    bySecond = zeros(Math.floor(duration))
  for (let i = 0; i < bySecond.length * sr; i++)
    bySecond[Math.floor(i / sr)] += left[i] ** 2 + (right ? right[i] ** 2 : 0)
  let best = -1,
    from = 0
  for (let k = 0; k <= bySecond.length - len; k++) {
    const val = sum(bySecond.slice(k, k + len))
    if (val > best) {
      best = val
      from = k
    }
  }
  const changes: number[] = []
  const novelty = slices.map((s, j) => {
    if (!j || s.start < 10 || duration - s.start < 10) return 0
    const prev = slices[j - 1]
    return (
      sum(s.bands.map((v, h) => Math.abs(v - prev.bands[h]))) + Math.min(1, Math.abs(s.rms - prev.rms) / 8)
    )
  })
  for (const { v, k } of novelty.map((v, k) => ({ v, k })).sort((a, b) => b.v - a.v)) {
    if (v > 0.18 && changes.every((t) => Math.abs(t - k * 5) >= 15)) changes.push(k * 5)
    if (changes.length >= 4) break
  }
  const summary = summarize(slices, { start: 0, end: duration })
  return {
    duration,
    channels: right ? 2 : 1,
    sampleRate: sr,
    peak: db(peak),
    meters: meter(left, right, sr),
    correlation: right && ll * rr > 0 ? Math.max(-1, Math.min(1, lr / Math.sqrt(ll * rr))) : null,
    peakAt,
    rms,
    width: right ? Math.sqrt(side / power) : null,
    ...pulse(onsets),
    ...tonality(pitches),
    waveform: waveform.map((v) => v / peak),
    energy: energy.map((v) => db(Math.sqrt((v * 180) / n))),
    slices,
    summary,
    preview: { start: from, end: from + len },
    changes: changes.sort((a, b) => a - b),
    fingerprint:
      (hash >>> 0).toString(16).padStart(8, "0") + "-" + n.toString(36) + "-" + spectralDigest(slices),
  }
}

// Two K-weighting stages at the decoder's actual sample rate.
function kWeight(sr: number) {
  const shelf = Math.tan((Math.PI * 1681.974450955533) / sr),
    q = 0.7071752369554196,
    gain = 10 ** (3.999843853973347 / 20)
  const a = 1 + shelf / q + shelf * shelf,
    mid = (gain ** 0.4996667741545416 * shelf) / q
  const b0 = (gain + mid + shelf * shelf) / a,
    b1 = (2 * (shelf * shelf - gain)) / a,
    b2 = (gain - mid + shelf * shelf) / a
  const a1 = (2 * (shelf * shelf - 1)) / a,
    a2 = (1 - shelf / q + shelf * shelf) / a
  const k = Math.tan((Math.PI * 38.13547087602444) / sr),
    r = k / 0.5003270373238773,
    den = 1 + r + k * k
  const c1 = (2 * (k * k - 1)) / den,
    c2 = (1 - r + k * k) / den
  let z1 = 0,
    z2 = 0,
    v1 = 0,
    v2 = 0
  return (x: number) => {
    const y = b0 * x + z1
    z1 = b1 * x - a1 * y + z2
    z2 = b2 * x - a2 * y
    const out = y + v1
    v1 = -2 * y - c1 * out + v2
    v2 = y - c2 * out
    return out
  }
}

// Fourfold windowed-sinc reconstruction for an intersample peak estimate.
function phaseTaps(phase: number) {
  const taps = Array.from({ length: 16 }, (_, i) => {
    const t = i - 7 - phase
    return (
      (Math.sin(Math.PI * t) / (Math.PI * t)) *
      (0.42 + 0.5 * Math.cos((Math.PI * t) / 8) + 0.08 * Math.cos((Math.PI * t) / 4))
    )
  })
  const scale = sum(taps)
  return taps.map((v) => v / scale)
}
const quarter = phaseTaps(0.25),
  half = phaseTaps(0.5)
function meter(left: Float32Array, right: Float32Array | undefined, sr: number) {
  const step = Math.round(sr / 10)
  const energy = zeros(Math.floor(left.length / step))
  let high = 0,
    at = 0
  for (const x of right ? [left, right] : [left]) {
    const weight = kWeight(sr)
    for (let block = 0; block < energy.length; block++) {
      let total = 0
      for (let j = block * step; j < (block + 1) * step; j++) {
        const v = weight(x[j])
        total += v * v
      }
      energy[block] += total / step
    }
    for (let i = 0; i < x.length; i++) {
      if (Math.abs(x[i]) > high) {
        high = Math.abs(x[i])
        at = i / sr
      }
      let q1 = 0,
        q2 = 0,
        q3 = 0
      for (let k = 0; k < 8; k++) {
        const l = x[i - 7 + k] ?? 0,
          r = x[i + 8 - k] ?? 0
        q1 += quarter[k] * l + quarter[15 - k] * r
        q2 += half[k] * (l + r)
        q3 += quarter[15 - k] * l + quarter[k] * r
      }
      const peak = Math.max(Math.abs(q1), Math.abs(q2), Math.abs(q3))
      if (peak > high) {
        high = peak
        at = i / sr
      }
    }
  }
  const lu = (p: number) => -0.691 + 10 * Math.log10(Math.max(1e-12, p))
  const blocks = (n: number, hop: number) => {
    const out: number[] = []
    for (let i = 0; i + n <= energy.length; i += hop) out.push(sum(energy.slice(i, i + n)) / n)
    return out
  }
  const gated = blocks(4, 1).filter((p) => lu(p) >= -70)
  const avg = (p: number[]) => sum(p) / p.length
  const threshold = avg(gated) / 10
  const integrated = gated.length ? lu(avg(gated.filter((p) => p >= threshold))) : null
  const short = blocks(30, 10).map(lu)
  const max = Math.max(...short)
  return { integrated, short, shortAt: Math.max(0, short.indexOf(max)), truePeak: db(high), truePeakAt: at }
}

// A regularly sampled waveform hash alone aliases periodic signals whose
// zero crossings line up with the sampling stride. Include every time slice.
export function spectralDigest(slices: Slice[]) {
  let hash = 2166136261
  for (const s of slices)
    for (const value of [...s.bands, s.rms, s.motion]) {
      hash = Math.imul(hash ^ Math.round(value * 100000), 16777619)
    }
  return (hash >>> 0).toString(36)
}
