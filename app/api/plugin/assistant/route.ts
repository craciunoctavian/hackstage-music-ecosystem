import type { NextRequest } from "next/server"
import { deviceHash } from "../../../../lib/plugin-routes"
import { askAssistant, assistantConfig, readAssistantRequest } from "../../../../lib/studio-assistant"
import { failure, readJson, rejectBrowser, reply, StudioServer } from "../../../../lib/studio-server"
import { HubError } from "../../../../lib/supabase"

export const maxDuration = 30

// The plugin's voice assistant: what the artist said (text) and the current
// chain in, validated chain changes and a short spoken reply out.
export async function POST(request: NextRequest) {
  if (rejectBrowser(request)) return reply({ error: "Invalid request." }, 403)
  try {
    const hash = deviceHash(request)
    const config = assistantConfig()
    const body = readAssistantRequest(await readJson(request, 64 * 1024))
    const server = StudioServer.create()
    try {
      // Checks the device and counts the request against the owner's fair-use limit.
      await server.service("hub_plugin_assistant_use", { p_credential_hash: hash })
    } catch (error) {
      if (error instanceof HubError && error.status === 503 && error.message.startsWith("The plugin connection isn’t set up"))
        throw new HubError(503, "The voice assistant isn’t set up on this server yet. Run npm run db:plugin:assistant:setup. Simple commands still work.")
      throw error
    }
    return reply(await askAssistant(config, body))
  } catch (error) {
    return failure(error)
  }
}
