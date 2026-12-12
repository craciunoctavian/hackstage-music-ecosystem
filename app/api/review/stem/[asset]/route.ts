import { cookies } from "next/headers"
import type { NextRequest } from "next/server"
import { isUuid } from "../../../../../lib/review"
import { StudioServer } from "../../../../../lib/studio-server"
import { configuration, Supabase } from "../../../../../lib/supabase"

const headers = { "Cache-Control": "private, no-store", "Referrer-Policy": "no-referrer" }
const unavailable = () => new Response(null, { status: 404, headers })

// A 60-second link to one stem, for project owners, editors and reviewers.
export async function GET(request: NextRequest, { params }: { params: Promise<{ asset: string }> }) {
  const { asset } = await params
  const config = configuration()
  if (!config || !isUuid(asset) || request.headers.get("sec-fetch-site") === "cross-site") return unavailable()
  try {
    const api = new Supabase(config, await cookies(), process.env.HACKSTAGE_ORIGIN || request.nextUrl.origin)
    const identity = await api.identity()
    if (!identity) return unavailable()
    const server = StudioServer.create()
    const media = await server.account<{ bucket: string; owner_id: string; file: string }>("hub_review_asset_media", { p_asset: asset }, identity.token)
    const url = await server.signPlayback(media.bucket, media.owner_id, media.file)
    return new Response(null, { status: 307, headers: { ...headers, Location: url } })
  } catch {
    return unavailable()
  }
}
