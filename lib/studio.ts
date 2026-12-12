// Shared, dependency-free contract for the Hackstage Studio plugin connection.
// Used by the API routes, the web UI and the offline tests.

import { isUuid } from "./review"

export const pluginBucket = "hub-plugin-uploads"
export const maxPluginFileBytes = 200 * 1024 * 1024
export const maxStems = 32
export const maxPresets = 16
export const maxPresetBytes = 64 * 1024

export type StudioPreset = {
  schema: 1
  plugin?: { id?: string; version?: string }
  meta?: { name?: string; author?: string; notes?: string; projectId?: string; versionId?: string; createdAt?: string }
  global?: { input?: number; output?: number }
  chain: { slot?: number; module: string; moduleVersion?: number; bypass?: boolean; params?: Record<string, number | string | boolean>; note?: string }[]
}

export type ReviewAsset = {
  id: string
  version_id: string
  kind: "stem" | "preset"
  name: string
  label: string | null
  bytes: number | null
  duration_ms: number | null
  preset: StudioPreset | null
  created_at: string
}

export type RecommendationStatus = "proposed" | "auditioned" | "applied" | "declined"
export type Recommendation = {
  id: string
  version_id: string
  author_id: string
  author_name: string
  title: string
  note: string
  preset: StudioPreset
  status: RecommendationStatus
  status_at: string | null
  created_at: string
}

export type PluginDevice = {
  id: string
  name: string
  projectId: string
  projectTitle: string
  createdAt: string
  expiresAt: string
  lastUsedAt: string | null
  active: boolean
}

export type PairingInspection = { deviceName: string; expiresAt: string; projects: { id: string; title: string }[] }

// ---------------------------------------------------------------------------
// Pairing codes and tokens. Only SHA-256 hashes ever reach the database.

const codeAlphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789" // no I, O, 0 or 1

/** Normalizes what a person typed ("abcd efgh", "ABCD-EFGH") to 8 characters, or null. */
export function normalizePairingCode(input: unknown): string | null {
  if (typeof input !== "string" || input.length > 32) return null
  const code = input.toUpperCase().replace(/[\s-]/g, "")
  return /^[A-HJ-NP-Z2-9]{8}$/.test(code) ? code : null
}

export function formatPairingCode(code: string) {
  return code.slice(0, 4) + "-" + code.slice(4)
}

/** Maps 8 random bytes to a code. The alphabet has 32 symbols, so there is no bias. */
export function pairingCodeFromBytes(bytes: Uint8Array) {
  let code = ""
  for (let i = 0; i < 8; i++) code += codeAlphabet[bytes[i] & 31]
  return code
}

export const pollTokenPattern = /^hsp_[A-Za-z0-9_-]{43}$/
export const deviceTokenPattern = /^hsd_[A-Za-z0-9_-]{43}$/

export function bearerToken(header: string | null): string | null {
  if (!header) return null
  const match = /^Bearer (hsd_[A-Za-z0-9_-]{43})$/.exec(header.trim())
  return match ? match[1] : null
}

// ---------------------------------------------------------------------------
// Presets: the platform checks shape and size; the plugin checks values.

export function validPreset(input: unknown): input is StudioPreset {
  if (!input || typeof input !== "object" || Array.isArray(input)) return false
  const preset = input as Record<string, unknown>
  if (preset.schema !== 1 || !Array.isArray(preset.chain) || preset.chain.length > 32) return false
  if (new TextEncoder().encode(JSON.stringify(preset)).byteLength > maxPresetBytes) return false
  return preset.chain.every((entry) => {
    if (!entry || typeof entry !== "object" || Array.isArray(entry)) return false
    const { module, params } = entry as Record<string, unknown>
    if (typeof module !== "string" || !/^[a-z0-9.]{1,40}$/.test(module)) return false
    return params === undefined || (!!params && typeof params === "object" && !Array.isArray(params))
  })
}

/** Reads pasted JSON. Returns the preset or a short reason. */
export function parsePreset(text: string): { preset: StudioPreset } | { error: string } {
  let value: unknown
  try {
    value = JSON.parse(text)
  } catch {
    return { error: "That isn’t valid JSON. In the plugin, click Copy JSON and paste it here." }
  }
  if (!validPreset(value)) return { error: "That JSON isn’t a Hackstage Studio preset (schema 1 with a chain)." }
  return { preset: value }
}

/** Lists what a preset turns on, for display: "Vocal EQ, FET Comp, De-Esser". */
export function presetSummary(preset: StudioPreset) {
  const names: Record<string, string> = {
    eq: "Vocal EQ", "comp.fet": "FET Comp", deess: "De-Esser", "comp.opto": "Opto Leveler", tape: "Tape",
    doubler: "Doubler", delay: "Delay", reverb: "Reverb", limit: "Limiter",
  }
  const active = preset.chain.filter((entry) => !entry.bypass).map((entry) => names[entry.module] ?? entry.module)
  return active.length ? active.join(" → ") : "Everything off"
}

// ---------------------------------------------------------------------------
// Requests from the signed-in web app to /api/studio.

export type StudioAction =
  | { action: "inspect"; code: string }
  | { action: "approve"; code: string; projectId: string }
  | { action: "devices" }
  | { action: "revoke"; deviceId: string }
  | { action: "assets"; versionId: string }
  | { action: "recommendations"; projectId: string }
  | { action: "recommend"; versionId: string; title: string; note: string; preset: StudioPreset }
  | { action: "decide"; recommendationId: string; status: "applied" | "declined" }
export type StudioRequest = StudioAction & { accountId: string }

export function readStudioRequest(input: unknown): StudioRequest | null {
  if (!input || typeof input !== "object" || Array.isArray(input)) return null
  const data = input as Record<string, unknown>
  if (!isUuid(data.accountId)) return null
  const accountId = data.accountId
  switch (data.action) {
    case "inspect": {
      const code = normalizePairingCode(data.code)
      return code ? { accountId, action: "inspect", code } : null
    }
    case "approve": {
      const code = normalizePairingCode(data.code)
      return code && isUuid(data.projectId) ? { accountId, action: "approve", code, projectId: data.projectId } : null
    }
    case "devices":
      return { accountId, action: "devices" }
    case "revoke":
      return isUuid(data.deviceId) ? { accountId, action: "revoke", deviceId: data.deviceId } : null
    case "assets":
      return isUuid(data.versionId) ? { accountId, action: "assets", versionId: data.versionId } : null
    case "recommendations":
      return isUuid(data.projectId) ? { accountId, action: "recommendations", projectId: data.projectId } : null
    case "recommend": {
      const title = typeof data.title === "string" ? data.title.trim() : ""
      const note = data.note === undefined || data.note === null ? "" : data.note
      if (!isUuid(data.versionId) || !title || title.length > 120 || typeof note !== "string" || note.length > 4000 || !validPreset(data.preset))
        return null
      return { accountId, action: "recommend", versionId: data.versionId, title, note: note.trim(), preset: data.preset }
    }
    case "decide":
      return isUuid(data.recommendationId) && (data.status === "applied" || data.status === "declined")
        ? { accountId, action: "decide", recommendationId: data.recommendationId, status: data.status }
        : null
    default:
      return null
  }
}

// ---------------------------------------------------------------------------
// Upload manifests sent by the plugin (validated again, strictly, in SQL).

export type ManifestFile = { kind: "mix" | "stem"; name: string; bytes: number; sha256: string; label?: string }
export type UploadManifest = {
  schema: 1
  requestKey: string
  projectId: string
  parentVersionId: string | null
  summary?: string
  files: ManifestFile[]
  presets?: { name: string; preset: StudioPreset }[]
}

export function readManifest(input: unknown): UploadManifest | null {
  if (!input || typeof input !== "object" || Array.isArray(input)) return null
  const m = input as Record<string, unknown>
  const allowed = new Set(["schema", "requestKey", "projectId", "parentVersionId", "summary", "files", "presets"])
  if (Object.keys(m).some((key) => !allowed.has(key))) return null
  if (m.schema !== 1 || typeof m.requestKey !== "string" || !/^[A-Za-z0-9._:-]{1,100}$/.test(m.requestKey)) return null
  if (!isUuid(m.projectId) || !(m.parentVersionId === null || isUuid(m.parentVersionId))) return null
  if (m.summary !== undefined && (typeof m.summary !== "string" || m.summary.length > 1000)) return null
  if (!Array.isArray(m.files) || m.files.length < 1 || m.files.length > maxStems + 1) return null
  let mixes = 0
  for (const file of m.files) {
    if (!file || typeof file !== "object" || Array.isArray(file)) return null
    const f = file as Record<string, unknown>
    if (Object.keys(f).some((key) => !["kind", "name", "bytes", "sha256", "label"].includes(key))) return null
    if (f.kind !== "mix" && f.kind !== "stem") return null
    if (typeof f.name !== "string" || !/^[^/\\\u0000-\u001f]{1,116}\.wav$/i.test(f.name) || f.name.startsWith(".")) return null
    if (!Number.isInteger(f.bytes) || (f.bytes as number) < 44 || (f.bytes as number) > maxPluginFileBytes) return null
    if (typeof f.sha256 !== "string" || !/^[0-9a-f]{64}$/.test(f.sha256)) return null
    if (f.label !== undefined && (typeof f.label !== "string" || f.label.length < 1 || f.label.length > 60)) return null
    if (f.kind === "mix") mixes++
  }
  if (mixes !== 1) return null
  if (m.presets !== undefined) {
    if (!Array.isArray(m.presets) || m.presets.length > maxPresets) return null
    for (const entry of m.presets) {
      if (!entry || typeof entry !== "object" || Array.isArray(entry)) return null
      const p = entry as Record<string, unknown>
      if (Object.keys(p).some((key) => key !== "name" && key !== "preset")) return null
      if (typeof p.name !== "string" || !p.name.trim() || p.name.trim().length > 120 || !validPreset(p.preset)) return null
    }
  }
  return m as UploadManifest
}

// ---------------------------------------------------------------------------
// Streaming WAV probe: finds the format and data chunks to measure duration.

export class WavProbe {
  private head = new Uint8Array(0)
  private done = false
  private byteRate = 0
  private dataOffset = -1
  private dataSize = 0
  failed = false

  push(chunk: Uint8Array) {
    if (this.done || this.failed) return
    const next = new Uint8Array(this.head.byteLength + chunk.byteLength)
    next.set(this.head)
    next.set(chunk, this.head.byteLength)
    this.head = next
    this.parse()
    if (!this.done && this.head.byteLength > 1024 * 1024) this.failed = true
  }

  private parse() {
    const b = this.head
    if (b.byteLength < 12) return
    const view = new DataView(b.buffer, b.byteOffset, b.byteLength)
    const tag = (at: number) => String.fromCharCode(b[at], b[at + 1], b[at + 2], b[at + 3])
    if (tag(0) !== "RIFF" || tag(8) !== "WAVE") { this.failed = true; return }
    let at = 12
    while (at + 8 <= b.byteLength) {
      const id = tag(at)
      const size = view.getUint32(at + 4, true)
      if (id === "fmt ") {
        if (at + 8 + 16 > b.byteLength) return
        const format = view.getUint16(at + 8, true)
        const channels = view.getUint16(at + 10, true)
        const sampleRate = view.getUint32(at + 12, true)
        const byteRate = view.getUint32(at + 16, true)
        if (![1, 3, 0xfffe].includes(format) || channels < 1 || sampleRate < 8000 || byteRate < 1) { this.failed = true; return }
        this.byteRate = byteRate
      } else if (id === "data") {
        if (!this.byteRate) { this.failed = true; return }
        this.dataOffset = at + 8
        this.dataSize = size
        this.done = true
        this.head = new Uint8Array(0)
        return
      }
      at += 8 + size + (size % 2)
    }
  }

  /** Duration in whole milliseconds (rounded up), or null when this isn't a usable WAV. */
  durationMs(totalBytes: number): number | null {
    if (this.failed || !this.done || this.dataOffset < 0) return null
    const available = Math.max(0, totalBytes - this.dataOffset)
    const data = this.dataSize === 0xffffffff || this.dataSize > available ? available : this.dataSize
    if (data <= 0) return null
    return Math.max(1, Math.ceil((data / this.byteRate) * 1000))
  }
}
