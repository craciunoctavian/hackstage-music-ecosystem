import { cookies } from "next/headers"
import { NextResponse, type NextRequest } from "next/server"
import { configuration, Supabase } from "@/lib/supabase"
import { validFile } from "@/lib/cloud"

export async function GET(request: NextRequest, { params }: { params: Promise<{ file: string }> }) {
  const { file } = await params
  const config = configuration()
  const unavailable = () => new Response(null, { status: 404, headers: { "Cache-Control": "no-store" } })
  if (!config || !validFile(file) || request.headers.get("sec-fetch-site") === "cross-site") return unavailable()
  try {
    const api = new Supabase(config, await cookies(), process.env.HACKSTAGE_ORIGIN || request.nextUrl.origin)
    const identity = await api.identity()
    if (!identity) return unavailable()
    const url = await api.signedUrl(identity.user, identity.token, file, false)
    const response = NextResponse.redirect(url, 307)
    response.headers.set("Cache-Control", "private, no-store")
    response.headers.set("Referrer-Policy", "no-referrer")
    return response
  } catch {
    return unavailable()
  }
}
