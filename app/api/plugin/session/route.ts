import type { NextRequest } from "next/server"
import { deviceHash } from "../../../../lib/plugin-routes"
import { failure, rejectBrowser, reply, StudioServer } from "../../../../lib/studio-server"

// Who this device belongs to and which project it sends to.
export async function GET(request: NextRequest) {
  if (rejectBrowser(request)) return reply({ error: "Invalid request." }, 403)
  try {
    const hash = deviceHash(request)
    const server = StudioServer.create()
    const origin = process.env.HACKSTAGE_ORIGIN || request.nextUrl.origin
    const session = await server.service<{ project: { id: string } } & Record<string, unknown>>("hub_plugin_session", { p_credential_hash: hash })
    return reply({ ...session, projectUrl: origin + "/projects/" + session.project.id })
  } catch (error) {
    return failure(error)
  }
}
