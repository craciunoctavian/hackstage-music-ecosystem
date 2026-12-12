import type { NextRequest } from "next/server"
import { deviceHash } from "../../../../../lib/plugin-routes"
import { isUuid } from "../../../../../lib/review"
import { failure, readJson, rejectBrowser, reply, StudioServer } from "../../../../../lib/studio-server"
import { HubError } from "../../../../../lib/supabase"

// The artist auditioned, applied or declined a recommendation in the plugin.
export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  if (rejectBrowser(request)) return reply({ error: "Invalid request." }, 403)
  try {
    const { id } = await params
    if (!isUuid(id)) throw new HubError(404, "That recommendation isn’t available.")
    const hash = deviceHash(request)
    const body = await readJson(request, 1024) as { status?: unknown } | null
    const status = body?.status
    if (status !== "auditioned" && status !== "applied" && status !== "declined") throw new HubError(422, "Invalid status.")
    const server = StudioServer.create()
    await server.service("hub_plugin_recommendation_status", { p_credential_hash: hash, p_recommendation: id, p_status: status })
    return reply({ ok: true })
  } catch (error) {
    return failure(error)
  }
}
