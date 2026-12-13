import type { Dna, Slice } from "./signal"

const clamp = (x: number) => Math.max(0, Math.min(1, x))
const round = (x: number, precision = 3) => Number(x.toFixed(precision))
const mean = (values: number[]) => values.reduce((a, b) => a + b, 0) / values.length

// Compare the progression of band energy across separate sections. A single
// repeated kick or a loud transient shouldn't outweigh a sustained passage.
function recurrence(slices: Slice[], from: number, count: number) {
  let best = 0
  for (let other = 0; other + count <= slices.length; other++) {
    if (Math.abs(other - from) < count) continue
    let distance = 0
    for (let i = 0; i < count; i++) {
      const a = slices[from + i], b = slices[other + i]
      distance += a.bands.reduce((sum, v, j) => sum + Math.abs(v - b.bands[j]), 0)
      distance += Math.min(1, Math.abs(a.rms - b.rms) / 10)
    }
    best = Math.max(best, clamp(1 - distance / count))
  }
  return best
}

export function detectHook(dna: Dna) {
  const { duration, slices, tempo } = dna
  if (duration < 15 || !slices.length) throw new Error("Discovery needs at least 15 seconds of audio.")
  // Prefer a whole number of eight-beat groups near 20 s if a pulse is measurable.
  const group = tempo ? 480 / tempo : 20
  const length = Math.min(Math.floor(duration), Math.max(15, Math.min(30, Math.round(20 / group) * group)))
  const seconds = Math.floor(length * 100) / 100
  const count = Math.floor(seconds / 5)
  const loudest = Math.max(...slices.map(s => s.rms))
  const motion = Math.max(1e-6, ...slices.map(s => s.motion))
  let best = -Infinity, start = 0
  for (let i = 0; i < slices.length; i++) {
    const at = slices[i].start
    if (at + seconds > duration) break
    const part = slices.slice(i, i + Math.ceil(seconds / 5))
    const levels = part.map(s => clamp(1 - (loudest - s.rms) / 12))
    const activity = mean(part.map(s => s.motion / motion))
    const lift = i ? clamp((part[0].rms - slices[i - 1].rms) / 6) : 0
    const margin = Math.min(at, duration - at - seconds)
    const score = .32 * mean(levels) + .18 * Math.min(...levels) + .16 * activity
      + .19 * recurrence(slices, i, count) + .07 * lift
      + .04 * Number(dna.changes.includes(at)) + .04 * clamp(margin / 10)
    if (score > best) {
      best = score
      start = at
    }
  }
  return { start, duration: seconds }
}

// Refine the coarse 5 s boundary to a nearby attack. Leave a small lead-in.
function alignStart(levels: number[], start: number, duration: number) {
  let best = 0, offset = start * 100
  const last = Math.min(levels.length - Math.ceil(duration * 100), offset + 120)
  for (let i = Math.max(2, offset - 120); i <= last; i++) {
    const rise = levels[i] - (levels[i - 1] + levels[i - 2]) / 2
    const score = rise * (1 - Math.abs(i - start * 100) / 180)
    if (score > best) {
      best = score
      offset = i - 2
    }
  }
  return offset / 100
}

export function discoveryProfile(dna: Dna, left: Float32Array, right?: Float32Array) {
  const step = Math.round(dna.sampleRate / 100)
  const levels = Array.from({ length: Math.floor(left.length / step) }, (_, i) => {
    let power = 0
    for (let j = i * step; j < (i + 1) * step; j++)
      power += right ? (left[j] ** 2 + right[j] ** 2) / 2 : left[j] ** 2
    return Math.sqrt(power / step)
  })
  const coarse = detectHook(dna)
  const start = alignStart(levels, coarse.start, coarse.duration)
  const segment = levels.slice(Math.round(start * 100), Math.round((start + coarse.duration) * 100))
  const waveform = Array.from({ length: 112 }, (_, i) =>
    mean(segment.slice(Math.floor(i * segment.length / 112), Math.floor((i + 1) * segment.length / 112))))
  const max = Math.max(...waveform)
  if (!(max > 0)) throw new Error("Silent hook")
  // DNA slices contain band *fractions*. Weight by signal power so that
  // silence and quiet intros don't dilute the whole-song distribution.
  const bands = dna.summary.bands.map((_, i) => dna.slices.reduce((sum, slice) =>
    sum + slice.bands[i] * (slice.end - slice.start) * 10 ** (slice.rms / 10), 0))
  const total = bands.reduce((sum, value) => sum + value, 0)
  return {
    hook: { start, duration: coarse.duration },
    waveform: waveform.map(v => Math.round(100 * (v / max) ** 2)),
    tempo: dna.tempo, alternate: dna.alternate, key: dna.key, runnerUp: dna.runnerUp,
    loudness: dna.meters.integrated === null ? null : round(dna.meters.integrated, 1),
    rms: round(dna.rms, 1), motion: round(dna.summary.motion, 2),
    bands: bands.map(v => round(v / (total || 1), 5)),
  }
}

export type DiscoveryProfile = ReturnType<typeof discoveryProfile>

// Total variation between the seven frequency bands, pulse (including
// half/double time), onset strength and average level. Omit unknown tempos.
export function dnaSimilarity(a: DiscoveryProfile, b: DiscoveryProfile) {
  const spectrum = 1 - .5 * a.bands.reduce((sum, v, i) => sum + Math.abs(v - b.bands[i]), 0)
  const motion = 1 - Math.abs(a.motion - b.motion) / Math.max(1, a.motion, b.motion)
  const level = clamp(1 - Math.abs(a.rms - b.rms) / 12)
  const base = .4 * spectrum + .2 * motion + .1 * level
  if (!a.tempo || !b.tempo) return clamp(base / .7)
  const octaves = Math.abs(Math.log2(a.tempo / b.tempo))
  const pulse = clamp(1 - Math.min(octaves, Math.abs(1 - octaves)) * 2.5)
  return clamp(base + .3 * pulse)
}
