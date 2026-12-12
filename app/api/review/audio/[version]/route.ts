import { cookies } from "next/headers"
import type { NextRequest } from "next/server"
import { isUuid } from "../../../../../lib/review"
import { pluginBucket } from "../../../../../lib/studio"
import { StudioServer } from "../../../../../lib/studio-server"
import { configuration, Supabase } from "../../../../../lib/supabase"

const headers = { "Cache-Control": "private, no-store", "Referrer-Policy": "no-referrer" }
const unavailable = () => new Response(null, { status: 404, headers })

export async function GET(request: NextRequest, { params }: { params: Promise<{ version: string }> }) {
  const { version } = await params
  const config = configuration()
  if (!config || !isUuid(version) || request.headers.get("sec-fetch-site") === "cross-site") return unavailable()
  try {
    const api = new Supabase(config, await cookies(), process.env.HACKSTAGE_ORIGIN || request.nextUrl.origin)
    const identity = await api.identity()
    if (!identity) return unavailable()
    const media = await api.reviewRpc<{ owner_id: string; file: string; bucket?: string }>("hub_review_media", { p_version: version }, identity.token)
    // Mixes sent from the plugin live in their own private bucket (setup-plugin.sql).
    const url = media.bucket === pluginBucket
      ? await StudioServer.create().signPlayback(media.bucket, media.owner_id, media.file)
      : await api.reviewMediaUrl(identity.token, media.owner_id, media.file)
    return new Response(null, { status: 307, headers: { ...headers, Location: url } })
  } catch {
    return unavailable()
  }
}
