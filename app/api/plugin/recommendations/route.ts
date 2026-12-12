import type { NextRequest } from "next/server"
import { deviceHash } from "../../../../lib/plugin-routes"
import { failure, rejectBrowser, reply, StudioServer } from "../../../../lib/studio-server"

// Presets engineers recommended for this device's project, newest first.
export async function GET(request: NextRequest) {
  if (rejectBrowser(request)) return reply({ error: "Invalid request." }, 403)
  try {
    const hash = deviceHash(request)
    const server = StudioServer.create()
    return reply({ recommendations: await server.service<unknown[]>("hub_plugin_recommendations", { p_credential_hash: hash }) })
  } catch (error) {
    return failure(error)
  }
}
