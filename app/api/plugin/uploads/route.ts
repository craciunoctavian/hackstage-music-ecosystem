import type { NextRequest } from "next/server"
import { deviceHash, withUploadUrls, type UploadDescriptor } from "../../../../lib/plugin-routes"
import { readManifest } from "../../../../lib/studio"
import { failure, readJson, rejectBrowser, reply, StudioServer } from "../../../../lib/studio-server"
import { HubError } from "../../../../lib/supabase"

// Start a bundle upload: one mix, any stems, any presets. Returns one signed
// upload URL per audio file. Retrying with the same requestKey is safe.
export async function POST(request: NextRequest) {
  if (rejectBrowser(request)) return reply({ error: "Invalid request." }, 403)
  try {
    const hash = deviceHash(request)
    const manifest = readManifest(await readJson(request, 1024 * 1024 + 64 * 1024))
    if (!manifest) throw new HubError(422, "The upload list is invalid. Include exactly one mix (WAV), up to 32 stems and up to 16 presets.")
    const server = StudioServer.create()
    const prepared = await server.service<UploadDescriptor>("hub_plugin_prepare", { p_credential_hash: hash, p_manifest: manifest })
    const granted = prepared.versionId
      ? prepared
      : await server.service<UploadDescriptor>("hub_plugin_grant", { p_credential_hash: hash, p_upload: prepared.uploadId })
    return reply(await withUploadUrls(server, granted))
  } catch (error) {
    return failure(error)
  }
}
