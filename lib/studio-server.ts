// Server-only half of the plugin connection: calls the service-role RPCs from
// prisma/setup-plugin.sql and signs exact Storage objects. Never import this
// from client components; it uses SUPABASE_SECRET_KEY.

import { createHash, randomBytes } from "node:crypto"
import { configuration, HubError } from "./supabase"
import { pairingCodeFromBytes, pluginBucket, WavProbe } from "./studio"

export const serviceRpcs = new Set([
  "hub_plugin_pair_start",
  "hub_plugin_pair_claim",
  "hub_plugin_session",
  "hub_plugin_prepare",
  "hub_plugin_grant",
  "hub_plugin_completion",
  "hub_plugin_commit",
  "hub_plugin_recommendations",
  "hub_plugin_recommendation_status",
  "hub_plugin_cleanup_candidates",
  "hub_plugin_assistant_use",
])

export const accountRpcs = new Set([
  "hub_plugin_pair_inspect",
  "hub_plugin_pair_approve",
  "hub_plugin_devices",
  "hub_plugin_revoke",
  "hub_review_assets",
  "hub_review_asset_media",
  "hub_review_recommend",
  "hub_review_recommendations",
  "hub_review_recommendation_status",
])

const uuidFile = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}\.wav$/
const uuid = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/

export function sha256Hex(value: string) {
  return createHash("sha256").update(value, "utf8").digest("hex")
}

/** The pairing code is hashed with a fixed prefix so its hash never equals a token hash. */
export function pairingCodeHash(code: string) {
  return sha256Hex("hackstage-pair:" + code)
}

export function newPairingSecrets() {
  return {
    code: pairingCodeFromBytes(randomBytes(8)),
    pollToken: "hsp_" + randomBytes(32).toString("base64url"),
  }
}

export function newDeviceToken() {
  return "hsd_" + randomBytes(32).toString("base64url")
}

/** Maps SQL error codes from the plugin RPCs to HTTP errors with plain messages. */
export function pluginError(code: unknown, message?: unknown): HubError | null {
  const detail = typeof message === "string" && message.length < 200 ? message : null
  switch (code) {
    case "PGRST202":
    case "PGRST205":
    case "42P01":
    case "42883":
      return new HubError(503, "The plugin connection isn’t set up yet. Run npm run db:plugin:setup on the server.")
    case "28000":
      return new HubError(401, "This device isn’t connected anymore. Connect it again from the plugin.")
    case "22023":
      return new HubError(422, detail ?? "Check the details and try again.")
    case "P0002":
      return new HubError(404, "That item isn’t available.")
    case "42501":
      return new HubError(403, detail ?? "You don’t have permission to do that.")
    case "40001":
    case "23505":
      return new HubError(409, detail ?? "Something changed. Reload and try again.")
    case "54000":
      return new HubError(429, detail ?? "Too many requests. Try again later.")
    case "55000":
      return new HubError(410, detail ?? "This expired. Start again.")
    default:
      return null
  }
}

type Config = NonNullable<ReturnType<typeof configuration>> & { mediaKey: string }

export class StudioServer {
  private config: Config

  constructor(config: Config) {
    this.config = config
  }

  /** Returns a server client, or throws 503 when the service key isn't configured. */
  static create(): StudioServer {
    const config = configuration()
    if (!config) throw new HubError(503, "Hackstage isn’t configured yet.")
    if (!config.mediaKey)
      throw new HubError(503, "The plugin connection needs server-only SUPABASE_SECRET_KEY (sb_secret_). Never expose it with NEXT_PUBLIC_.")
    return new StudioServer(config as Config)
  }

  private serviceHeaders(extra: Record<string, string> = {}) {
    const key = this.config.mediaKey
    return {
      apikey: key,
      ...(!key.startsWith("sb_secret_") && { Authorization: "Bearer " + key }),
      ...extra,
    }
  }

  private async call<T>(name: string, args: Record<string, unknown>, token?: string): Promise<T> {
    let response: Response
    try {
      response = await fetch(this.config.url + "/rest/v1/rpc/" + name, {
        method: "POST",
        cache: "no-store",
        headers: token
          ? { apikey: this.config.key, Authorization: "Bearer " + token, "Content-Type": "application/json" }
          : this.serviceHeaders({ "Content-Type": "application/json" }),
        body: JSON.stringify(args),
        signal: AbortSignal.timeout(15000),
      })
    } catch {
      throw new HubError(503, "Hackstage is unavailable. Try again shortly.")
    }
    if (!response.ok) {
      const problem = await response.json().catch(() => null)
      const error = pluginError(problem?.code, problem?.message)
      if (error) throw error
      if (response.status === 401 && token) throw new HubError(401, "Please sign in again.")
      if (response.status === 429) throw new HubError(429, "Too many requests. Try again later.")
      throw new HubError(502, "Hackstage couldn’t complete that. Try again.")
    }
    const text = await response.text()
    return JSON.parse(text || "null") as T
  }

  /** Device-credential RPCs, executed with the server-only key. */
  service<T>(name: string, args: Record<string, unknown>): Promise<T> {
    if (!serviceRpcs.has(name)) throw new HubError(422, "Invalid plugin action.")
    return this.call<T>(name, args)
  }

  /** Account RPCs, executed with the signed-in caller's JWT. */
  account<T>(name: string, args: Record<string, unknown>, token: string): Promise<T> {
    if (!accountRpcs.has(name)) throw new HubError(422, "Invalid action.")
    if (!token) throw new HubError(401, "Please sign in again.")
    return this.call<T>(name, args, token)
  }

  private objectPath(ownerId: string, file: string) {
    if (!uuid.test(ownerId) || !uuidFile.test(file)) throw new HubError(404, "That file isn’t available.")
    return pluginBucket + "/" + ownerId + "/" + file
  }

  /** One signed upload URL for an exact, server-named object (valid about two hours). */
  async signUpload(ownerId: string, file: string): Promise<string> {
    const path = "/object/upload/sign/" + this.objectPath(ownerId, file)
    let response: Response
    try {
      response = await fetch(this.config.url + "/storage/v1" + path, {
        method: "POST",
        cache: "no-store",
        headers: this.serviceHeaders({ "Content-Type": "application/json", "x-upsert": "true" }),
        body: "{}",
        signal: AbortSignal.timeout(15000),
      })
    } catch {
      throw new HubError(503, "Storage is unavailable. Try again shortly.")
    }
    const result = await response.json().catch(() => null)
    if (!response.ok || typeof result?.url !== "string" || !result.url.startsWith(path + "?"))
      throw new HubError(502, "Couldn’t prepare the upload.")
    return this.config.url + "/storage/v1" + result.url
  }

  /** A 60-second playback link for an exact object in an allowed bucket. */
  async signPlayback(bucket: string, ownerId: string, file: string): Promise<string> {
    if (bucket !== pluginBucket) throw new HubError(404, "That file isn’t available.")
    const path = "/object/sign/" + this.objectPath(ownerId, file)
    let response: Response
    try {
      response = await fetch(this.config.url + "/storage/v1" + path, {
        method: "POST",
        cache: "no-store",
        headers: this.serviceHeaders({ "Content-Type": "application/json" }),
        body: JSON.stringify({ expiresIn: 60 }),
        signal: AbortSignal.timeout(15000),
      })
    } catch {
      throw new HubError(503, "Storage is unavailable. Try again shortly.")
    }
    const result = await response.json().catch(() => null)
    if (!response.ok || typeof result?.signedURL !== "string" || !result.signedURL.startsWith(path + "?"))
      throw new HubError(502, "Couldn’t authorize this audio.")
    return this.config.url + "/storage/v1" + result.signedURL
  }

  /** Streams a stored object and measures it: SHA-256, byte count and WAV duration. */
  async measure(ownerId: string, file: string, maxBytes: number): Promise<{ sha256: string; bytes: number; durationMs: number }> {
    const path = "/object/authenticated/" + this.objectPath(ownerId, file)
    let response: Response
    try {
      response = await fetch(this.config.url + "/storage/v1" + path, {
        cache: "no-store",
        headers: this.serviceHeaders(),
        signal: AbortSignal.timeout(240000),
      })
    } catch {
      throw new HubError(503, "Storage is unavailable. Try again shortly.")
    }
    if (response.status === 400 || response.status === 404)
      throw new HubError(422, "A file is missing. Send it again.")
    if (!response.ok || !response.body) throw new HubError(502, "Couldn’t read an uploaded file.")
    const hash = createHash("sha256")
    const probe = new WavProbe()
    let bytes = 0
    const reader = response.body.getReader()
    try {
      while (true) {
        const { done, value } = await reader.read()
        if (done) break
        bytes += value.byteLength
        if (bytes > maxBytes) throw new HubError(422, "An uploaded file is larger than announced.")
        hash.update(value)
        probe.push(value)
      }
    } finally {
      reader.releaseLock()
    }
    const durationMs = probe.durationMs(bytes)
    if (durationMs === null) throw new HubError(422, "An uploaded file isn’t a readable WAV.")
    return { sha256: hash.digest("hex"), bytes, durationMs }
  }

  /** Deletes abandoned objects (best effort). */
  async remove(ownerId: string, files: string[]) {
    const prefixes = files.filter((file) => uuidFile.test(file)).map((file) => ownerId + "/" + file)
    if (!uuid.test(ownerId) || !prefixes.length) return
    await fetch(this.config.url + "/storage/v1/object/" + pluginBucket, {
      method: "DELETE",
      cache: "no-store",
      headers: this.serviceHeaders({ "Content-Type": "application/json" }),
      body: JSON.stringify({ prefixes }),
      signal: AbortSignal.timeout(15000),
    }).catch(() => null)
  }
}

// ---------------------------------------------------------------------------
// Small helpers shared by the plugin routes.

export const noStore = { "Cache-Control": "private, no-store" }

export function reply(data: unknown, status = 200) {
  return Response.json(data, { status, headers: noStore })
}

export function failure(error: unknown) {
  if (error instanceof HubError) return reply({ error: error.message }, error.status)
  return reply({ error: "Hackstage is unavailable. Try again shortly." }, 503)
}

/** Reads a JSON body with a hard byte limit, counting while streaming. */
export async function readJson(request: Request, maxBytes: number): Promise<unknown> {
  const type = request.headers.get("content-type")?.split(";")[0].trim().toLowerCase()
  if (type !== "application/json") throw new HubError(415, "Send JSON.")
  const length = request.headers.get("content-length")
  if (length && /^\d+$/.test(length) && Number(length) > maxBytes) {
    void request.body?.cancel().catch(() => {})
    throw new HubError(413, "The request is too large.")
  }
  const reader = request.body?.getReader()
  if (!reader) throw new HubError(422, "Send JSON.")
  const chunks: Uint8Array[] = []
  let size = 0
  try {
    while (true) {
      const { done, value } = await reader.read()
      if (done) break
      size += value.byteLength
      if (size > maxBytes) {
        void reader.cancel().catch(() => {})
        throw new HubError(413, "The request is too large.")
      }
      chunks.push(value)
    }
  } finally {
    reader.releaseLock()
  }
  const bytes = new Uint8Array(size)
  let offset = 0
  for (const chunk of chunks) {
    bytes.set(chunk, offset)
    offset += chunk.byteLength
  }
  try {
    return JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes))
  } catch {
    throw new HubError(422, "Send valid JSON.")
  }
}

/** Plugin requests come from the desktop app, never from a web page. */
export function rejectBrowser(request: Request) {
  return request.headers.has("origin") || request.headers.get("sec-fetch-mode") === "cors"
}
