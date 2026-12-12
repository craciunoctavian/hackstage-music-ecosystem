import type { NextRequest } from "next/server"
import { pollTokenPattern } from "../../../../../lib/studio"
import { failure, newDeviceToken, readJson, rejectBrowser, reply, sha256Hex, StudioServer } from "../../../../../lib/studio-server"
import { HubError } from "../../../../../lib/supabase"

type Claim =
  | { status: "pending"; expiresAt: string }
  | { status: "approved"; deviceId: string; deviceName: string; projectId: string; projectTitle: string; scope: string; expiresAt: string }

// Step 2: the plugin polls until the owner approves. The device token is
// returned exactly once; only its hash is stored.
export async function POST(request: NextRequest) {
  if (rejectBrowser(request)) return reply({ error: "Invalid request." }, 403)
  try {
    const body = await readJson(request, 1024) as { pollToken?: unknown } | null
    const pollToken = body?.pollToken
    if (typeof pollToken !== "string" || !pollTokenPattern.test(pollToken)) throw new HubError(422, "Invalid pairing request.")
    const server = StudioServer.create()
    const deviceToken = newDeviceToken()
    const claim = await server.service<Claim>("hub_plugin_pair_claim", {
      p_poll_hash: sha256Hex(pollToken), p_credential_hash: sha256Hex(deviceToken),
    })
    if (claim.status === "pending") return reply({ status: "pending", expiresAt: claim.expiresAt })
    return reply({
      status: "approved",
      deviceToken,
      device: { id: claim.deviceId, name: claim.deviceName, scope: claim.scope, expiresAt: claim.expiresAt },
      project: { id: claim.projectId, title: claim.projectTitle },
    })
  } catch (error) {
    return failure(error)
  }
}
