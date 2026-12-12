import { cookies } from "next/headers"
import type { NextRequest } from "next/server"
import {
  emptyConnectFilters, readConnectRequest, searchConnect,
  type ConnectCandidate, type ConnectDirectory,
} from "../../../lib/connect"
import { getDnaCandidates } from "../../../lib/connect-recommendations"
import { configuration, HubError, Supabase } from "../../../lib/supabase"

const maxBodyBytes = 32 * 1024
const reply = (data: unknown, status = 200) => Response.json(data, {
  status, headers: { "Cache-Control": "private, no-store", "Referrer-Policy": "no-referrer" },
})

async function readBody(request: Request): Promise<unknown> {
  const length = request.headers.get("content-length")
  if (length && /^\d+$/.test(length) && Number(length) > maxBodyBytes) {
    void request.body?.cancel().catch(() => {})
    throw new HubError(413, "The Connect request is too large.")
  }
  const reader = request.body?.getReader()
  if (!reader) return null
  const chunks: Uint8Array[] = []
  let size = 0
  try {
    // Bound actual bytes even without Content-Length or when the advertised length lies.
    while (true) {
      const { done, value } = await reader.read()
      if (done) break
      size += value.byteLength
      if (size > maxBodyBytes) {
        void reader.cancel().catch(() => {})
        throw new HubError(413, "The Connect request is too large.")
      }
      chunks.push(value)
    }
    const bytes = new Uint8Array(size)
    let offset = 0
    for (const chunk of chunks) {
      bytes.set(chunk, offset)
      offset += chunk.byteLength
    }
    return JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes))
  } catch (error) {
    if (error instanceof HubError) throw error
    throw new HubError(422, "Enter valid Connect details.")
  } finally {
    reader.releaseLock()
  }
}

export async function POST(request: NextRequest) {
  const origin = process.env.HACKSTAGE_ORIGIN || request.nextUrl.origin
  if (request.headers.get("origin") !== origin || request.headers.get("sec-fetch-site") === "cross-site" ||
    request.headers.get("content-type")?.split(";")[0].trim().toLowerCase() !== "application/json")
    return reply({ error: "Invalid request." }, 403)
  try {
    const data = readConnectRequest(await readBody(request))
    if (!data) return reply({ error: "Enter valid Connect details. Use plain text, not files or links." }, 422)
    const config = configuration()
    if (!config) return reply({ error: "Connect isn’t configured. Configure the Supabase account connection, then run npm run db:connect:setup on the server." }, 503)
    const api = new Supabase(config, await cookies(), origin)
    const identity = await api.identity()
    if (!identity || identity.user.id !== data.accountId)
      return reply({ error: "Your session changed. Sign in again." }, 401)
    // Only action-specific sanitized fields cross the SQL boundary. SQL derives the actor from JWT.
    const { accountId, action, ...fields } = data
    const result = await api.connectRpc<unknown>(action, fields, identity.token)
    if (action !== "directory") return reply(result)

    const directory = result as Omit<ConnectDirectory, "recommendations">
    const listings = searchConnect(directory.listings, emptyConnectFilters, directory.saved, directory.dismissed, directory.blocked)
      .map(result => result.listing)
    // DNA is optional: an unavailable provider must not prevent ordinary directory discovery.
    const candidates = await getDnaCandidates(accountId).catch(() => [] as ConnectCandidate[])
    const visible = new Set(listings.map(listing => listing.id))
    const seen = new Set<string>()
    const recommendations = candidates.filter(candidate => visible.has(candidate.id) && !seen.has(candidate.id) && !!seen.add(candidate.id))
      .map(candidate => ({ id: candidate.id, reasons: candidate.reasons.filter(reason => typeof reason === "string" &&
        reason.trim().length > 0 && reason.length <= 240 && !/\d\s*%|[<>]|\b(?:https?:|www\.|data:|blob:)/i.test(reason)).map(reason => reason.trim()) }))
    return reply({ listings, saved: directory.saved, dismissed: directory.dismissed, blocked: directory.blocked,
      own: directory.own, recommendations } satisfies ConnectDirectory)
  } catch (error) {
    return error instanceof HubError ? reply({ error: error.message }, error.status)
      : reply({ error: "The Connect service is unavailable. Try again shortly." }, 503)
  }
}
