import type { NextRequest } from "next/server"
import { deviceHash, withUploadUrls, type UploadDescriptor } from "../../../../../../lib/plugin-routes"
import { isUuid } from "../../../../../../lib/review"
import { failure, rejectBrowser, reply, StudioServer } from "../../../../../../lib/studio-server"
import { HubError } from "../../../../../../lib/supabase"

// Renew the transfer window (and fresh upload URLs) for an unfinished upload.
export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  if (rejectBrowser(request)) return reply({ error: "Invalid request." }, 403)
  try {
    const { id } = await params
    if (!isUuid(id)) throw new HubError(404, "That upload isn’t available.")
    const hash = deviceHash(request)
    const server = StudioServer.create()
    const granted = await server.service<UploadDescriptor>("hub_plugin_grant", { p_credential_hash: hash, p_upload: id })
    return reply(await withUploadUrls(server, granted))
  } catch (error) {
    return failure(error)
  }
}
