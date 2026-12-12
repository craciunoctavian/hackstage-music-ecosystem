import type { NextRequest } from "next/server"
import { deviceHash } from "../../../../../../lib/plugin-routes"
import { isUuid } from "../../../../../../lib/review"
import { failure, rejectBrowser, reply, StudioServer } from "../../../../../../lib/studio-server"
import { HubError } from "../../../../../../lib/supabase"

export const maxDuration = 300

type Completion =
  | { uploadId: string; completed: true; result: CommitResult }
  | { uploadId: string; completed: false; ownerId: string; bucket: string; files: { id: string; kind: string; file: string; bytes: number; sha256: string }[] }
type CommitResult = { uploadId: string; versionId: string; versionNo: number; projectId: string; stems: number; presets: number }

// Finish an upload: the server reads every stored file itself (hash, size,
// WAV duration), then atomically creates the review version with its stems
// and presets. Calling it again returns the same version.
export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  if (rejectBrowser(request)) return reply({ error: "Invalid request." }, 403)
  try {
    const { id } = await params
    if (!isUuid(id)) throw new HubError(404, "That upload isn’t available.")
    const hash = deviceHash(request)
    const server = StudioServer.create()
    const origin = process.env.HACKSTAGE_ORIGIN || request.nextUrl.origin
    const done = (result: CommitResult) => reply({ ...result, projectUrl: origin + "/projects/" + result.projectId })

    const completion = await server.service<Completion>("hub_plugin_completion", { p_credential_hash: hash, p_upload: id })
    if (completion.completed) return done(completion.result)

    const verified = []
    for (const file of completion.files) {
      const measured = await server.measure(completion.ownerId, file.file, file.bytes)
      if (measured.bytes !== file.bytes || measured.sha256 !== file.sha256)
        throw new HubError(422, "An uploaded file doesn’t match what the plugin announced. Send it again.")
      verified.push({ id: file.id, ...measured })
    }
    return done(await server.service<CommitResult>("hub_plugin_commit", { p_credential_hash: hash, p_upload: id, p_verified: verified }))
  } catch (error) {
    return failure(error)
  }
}
