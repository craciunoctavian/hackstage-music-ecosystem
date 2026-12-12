import { cookies } from "next/headers"
import type { NextRequest } from "next/server"
import { configuration, Supabase } from "@/lib/supabase"
import { assistant, interpretation, readAnalysis, readAnswer } from "@/lib/dna/ai"

export const runtime = "nodejs"
export const maxDuration = 120
const reply = (value: unknown, status = 200) =>
  Response.json(value, { status, headers: { "Cache-Control": "private, no-store" } })
const key = () => process.env.GEMINI_API_KEY || process.env.GOOGLE_API_KEY
const model = () => process.env.DNA_MODEL || "gemini-3.5-flash-lite"
const local = (req: NextRequest) =>
  (process.env.NODE_ENV === "development" || process.env.DNA_LOCAL_SESSION === "1") &&
  ["localhost", "127.0.0.1", "[::1]"].includes(req.nextUrl.hostname)
const enabled = (req: NextRequest) => !!key() && (local(req) || process.env.DNA_CLOUD_ENABLED === "true")

export function GET(req: NextRequest) {
  return reply({ enabled: enabled(req) })
}

// Per-process limits for the local demo. Deployed instances must also use provider quotas.
let requests = 0,
  reset = 0
async function bounded(req: Request, max: number) {
  const reader = req.body?.getReader()
  if (!reader) return null
  let size = 0
  const chunks: Uint8Array[] = []
  try {
    while (true) {
      const { value, done } = await reader.read()
      if (done) break
      size += value.length
      if (size > max) return null
      chunks.push(value)
    }
    return Buffer.concat(chunks)
  } finally {
    await reader.cancel().catch(() => {})
  }
}

export async function POST(req: NextRequest) {
  const origin = process.env.HACKSTAGE_ORIGIN || req.nextUrl.origin
  if (req.headers.get("origin") !== origin || req.headers.get("sec-fetch-site") === "cross-site")
    return reply({ error: "Invalid origin." }, 403)
  const audio = req.headers.get("content-type") === "audio/wav"
  if (
    (!audio && req.headers.get("content-type") !== "application/json") ||
    req.headers.get("x-dna-consent") !== (audio ? "audio" : "question")
  )
    return reply({ error: "Consent required." }, 403)
  if (!enabled(req)) return reply({ error: "AI is not configured. Local analysis is still available." }, 503)
  if (!local(req)) {
    const cfg = configuration()
    if (!cfg) return reply({ error: "Sign in required." }, 401)
    const api = new Supabase(cfg, await cookies(), origin)
    if (!(await api.identity())) return reply({ error: "Sign in required." }, 401)
  }
  const now = Date.now()
  if (now >= reset) {
    requests = 0
    reset = now + 3600000
  }
  if (requests >= 40) return reply({ error: "Hourly AI limit reached. Use local analysis." }, 429)
  const bytes = await bounded(req, audio ? 14080044 : 24576)
  if (!bytes) return reply({ error: "Input too large or empty." }, 413)
  let duration: number
  const parts: object[] = []
  if (audio) {
    if (
      bytes.length < 96044 ||
      bytes.toString("ascii", 0, 4) !== "RIFF" ||
      bytes.toString("ascii", 8, 12) !== "WAVE" ||
      bytes.readUInt32LE(24) !== 16000 ||
      bytes.readUInt16LE(22) !== 1 ||
      bytes.readUInt16LE(34) !== 16 ||
      bytes.readUInt32LE(40) !== bytes.length - 44
    )
      return reply({ error: "Expected a mono WAV." }, 422)
    duration = (bytes.length - 44) / 32000
    parts.push({ inlineData: { mimeType: "audio/wav", data: bytes.toString("base64") } })
  } else {
    let data
    try {
      data = JSON.parse(bytes.toString("utf8"))
    } catch {
      return reply({ error: "Invalid request." }, 422)
    }
    duration = data?.duration
    if (
      !Number.isFinite(duration) ||
      duration < 3 ||
      duration > 600 ||
      typeof data?.question !== "string" ||
      !data.question.trim() ||
      data.question.length > 600
    )
      return reply({ error: "Invalid question." }, 422)
    parts.push({ text: JSON.stringify(data) })
  }
  requests++
  try {
    const response = await fetch(
      "https://generativelanguage.googleapis.com/v1beta/models/" +
        encodeURIComponent(model()) +
        ":generateContent",
      {
        method: "POST",
        cache: "no-store",
        headers: { "x-goog-api-key": key()!, "Content-Type": "application/json" },
        signal: AbortSignal.any([req.signal, AbortSignal.timeout(105000)]),
        body: JSON.stringify({
          systemInstruction: { parts: [{ text: audio ? interpretation : assistant }] },
          contents: [{ role: "user", parts }],
          generationConfig: {
            responseMimeType: "application/json",
            temperature: 0.2,
            maxOutputTokens: audio ? 4096 : 1600,
          },
        }),
      }
    )
    if (!response.ok)
      return reply(
        { error: "AI provider unavailable (" + response.status + "). Check the model, key and quota." },
        502
      )
    const data = await response.json()
    const result = JSON.parse(
      data.candidates[0].content.parts
        .filter((p: { thought?: boolean }) => !p.thought)
        .map((p: { text: string }) => p.text)
        .join("")
    )
    return reply(audio ? readAnalysis(result, duration) : readAnswer(result, duration))
  } catch {
    return reply({ error: "No usable AI response. Your local results are unchanged." }, 502)
  }
}
