import { spectrum } from "./signal"

// A reversible center-channel mask for listening. Centered instruments will bleed through.
export function centerPreview(l: Float32Array, r: Float32Array, sampleRate: number) {
  const n = 2048,
    hop = n / 4,
    fft = spectrum(n),
    m = new Float64Array(n),
    s = m.slice(),
    mi = m.slice(),
    si = m.slice()
  const win = Float64Array.from(m, (_, i) => 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / n))
  const center = new Float32Array(l.length)
  for (let offset = 0; offset < l.length; offset += hop) {
    for (let i = 0; i < n; i++) {
      const left = l[offset + i] || 0,
        right = r[offset + i] || 0
      m[i] = win[i] * (left + right) * 0.5
      s[i] = win[i] * (left - right) * 0.5
    }
    mi.fill(0)
    si.fill(0)
    fft(m, mi)
    fft(s, si)
    for (let i = 0; i < n; i++) {
      const hz = (Math.min(i, n - i) * sampleRate) / n
      const mid = m[i] ** 2 + mi[i] ** 2,
        side = s[i] ** 2 + si[i] ** 2
      const mask = (mid / (mid + 6 * side + 1e-10)) * Math.min(1, (hz / 155) ** 4, (8000 / (hz || 1)) ** 4)
      m[i] *= mask
      mi[i] *= mask
    }
    fft(m, mi, true)
    for (let i = 0; i < n && i + offset < l.length; i++) center[offset + i] += (win[i] * m[i]) / 1.5
  }
  for (let j = 0; j < l.length; j++) {
    l[j] -= center[j]
    r[j] -= center[j]
  }
  return { center: wav(center, sampleRate), backing: wav(l, sampleRate, r) }
}

export function wav(l: Float32Array, sr: number, r?: Float32Array) {
  const channels = r ? 2 : 1,
    bytes = l.length * channels * 2
  const buffer = new ArrayBuffer(44 + bytes),
    v = new DataView(buffer)
  function write(at: number, s: string) {
    for (let j = 0; j < s.length; j++) v.setUint8(at + j, s.charCodeAt(j))
  }
  write(0, "RIFF")
  v.setUint32(4, bytes + 36, true)
  write(8, "WAVEfmt ")
  v.setUint32(16, 16, true)
  v.setUint16(20, 1, true)
  v.setUint16(22, channels, true)
  v.setUint32(24, sr, true)
  v.setUint32(28, sr * channels * 2, true)
  v.setUint16(32, channels * 2, true)
  v.setUint16(34, 16, true)
  write(36, "data")
  v.setUint32(40, bytes, true)
  const pcm = (x: number) => Math.round(Math.max(-1, Math.min(1, x)) * 32767)
  for (let i = 0; i < l.length; i++) {
    v.setInt16(44 + 2 * i * channels, pcm(l[i]), true)
    if (r) v.setInt16(46 + 4 * i, pcm(r[i]), true)
  }
  return buffer
}
