import type { NextRequest } from "next/server"
import { formatPairingCode } from "../../../../lib/studio"
import { failure, newPairingSecrets, pairingCodeHash, readJson, rejectBrowser, reply, sha256Hex, StudioServer } from "../../../../lib/studio-server"
import { HubError } from "../../../../lib/supabase"

// Step 1 of pairing: the plugin asks for a code to show the artist.
export async function POST(request: NextRequest) {
  if (rejectBrowser(request)) return reply({ error: "Invalid request." }, 403)
  try {
    const body = await readJson(request, 4096) as { deviceName?: unknown } | null
    const name = typeof body?.deviceName === "string" ? body.deviceName.trim() : ""
    if (!name || name.length > 80 || /[\u0000-\u001f]/.test(name)) throw new HubError(422, "Give this device a name.")
    const server = StudioServer.create()
    const origin = process.env.HACKSTAGE_ORIGIN || request.nextUrl.origin
    // A fresh random code almost never collides; retry once if it does.
    for (let attempt = 0; ; attempt++) {
      const { code, pollToken } = newPairingSecrets()
      try {
        const result = await server.service<{ pairingId: string; expiresAt: string }>("hub_plugin_pair_start", {
          p_code_hash: pairingCodeHash(code), p_poll_hash: sha256Hex(pollToken), p_name: name,
        })
        const shown = formatPairingCode(code)
        return reply({
          code: shown,
          pollToken,
          expiresAt: result.expiresAt,
          interval: 3,
          verificationUrl: origin + "/plugin?code=" + encodeURIComponent(shown),
        })
      } catch (error) {
        if (attempt === 0 && error instanceof HubError && error.status === 409) continue
        throw error
      }
    }
  } catch (error) {
    return failure(error)
  }
}
