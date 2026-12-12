import { cookies } from "next/headers"
import type { NextRequest } from "next/server"
import { readStudioRequest, type PairingInspection, type PluginDevice, type Recommendation, type ReviewAsset } from "../../../lib/studio"
import { failure, pairingCodeHash, readJson, reply, StudioServer } from "../../../lib/studio-server"
import { configuration, HubError, Supabase } from "../../../lib/supabase"

// Signed-in web actions for the plugin connection: approve a device, manage
// devices, list a version's stems and presets, and send/decide recommendations.
export async function POST(request: NextRequest) {
  const origin = process.env.HACKSTAGE_ORIGIN || request.nextUrl.origin
  if (request.headers.get("origin") !== origin || request.headers.get("content-type")?.split(";")[0].trim().toLowerCase() !== "application/json")
    return reply({ error: "Invalid request." }, 403)
  try {
    const data = readStudioRequest(await readJson(request, 160 * 1024))
    if (!data) return reply({ error: "Check the details and try again." }, 422)
    const config = configuration()
    if (!config) return reply({ error: "Hackstage isn’t configured yet." }, 503)
    const api = new Supabase(config, await cookies(), origin)
    const identity = await api.identity()
    if (!identity || identity.user.id !== data.accountId) return reply({ error: "Your session changed. Sign in again." }, 401)
    const { token } = identity
    const server = StudioServer.create()
    switch (data.action) {
      case "inspect":
        return reply(await server.account<PairingInspection>("hub_plugin_pair_inspect", { p_code_hash: pairingCodeHash(data.code) }, token))
      case "approve":
        await server.account("hub_plugin_pair_approve", { p_code_hash: pairingCodeHash(data.code), p_project: data.projectId }, token)
        return reply({ ok: true })
      case "devices":
        return reply({ devices: await server.account<PluginDevice[]>("hub_plugin_devices", {}, token) })
      case "revoke":
        await server.account("hub_plugin_revoke", { p_device: data.deviceId }, token)
        return reply({ ok: true })
      case "assets":
        return reply({ assets: await server.account<ReviewAsset[]>("hub_review_assets", { p_version: data.versionId }, token) })
      case "recommendations":
        return reply({ recommendations: await server.account<Recommendation[]>("hub_review_recommendations", { p_project: data.projectId }, token) })
      case "recommend":
        return reply({ recommendationId: await server.account<string>("hub_review_recommend", {
          p_version: data.versionId, p_title: data.title, p_note: data.note, p_preset: data.preset,
        }, token) })
      case "decide":
        await server.account("hub_review_recommendation_status", { p_recommendation: data.recommendationId, p_status: data.status }, token)
        return reply({ ok: true })
    }
  } catch (error) {
    if (error instanceof HubError && error.status === 415) return reply({ error: "Invalid request." }, 403)
    return failure(error)
  }
}
