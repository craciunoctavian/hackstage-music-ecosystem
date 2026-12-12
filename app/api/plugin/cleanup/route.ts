import { timingSafeEqual } from "node:crypto"
import type { NextRequest } from "next/server"
import { failure, reply, StudioServer } from "../../../../lib/studio-server"

export const maxDuration = 60

// Scheduled job (e.g. Vercel Cron, hourly): deletes files of uploads that were
// never finished. Requires Authorization: Bearer $CRON_SECRET.
export async function GET(request: NextRequest) {
  const secret = process.env.CRON_SECRET
  const given = request.headers.get("authorization") ?? ""
  const expected = "Bearer " + (secret ?? "")
  if (!secret || secret.length < 16 || given.length !== expected.length || !timingSafeEqual(Buffer.from(given), Buffer.from(expected)))
    return reply({ error: "Not found." }, 404)
  try {
    const server = StudioServer.create()
    const batch = await server.service<{ uploadId: string; ownerId: string; files: string[] }[]>("hub_plugin_cleanup_candidates", {})
    for (const item of batch) await server.remove(item.ownerId, item.files)
    return reply({ cleaned: batch.length })
  } catch (error) {
    return failure(error)
  }
}
