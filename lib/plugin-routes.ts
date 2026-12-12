// Helpers for the /api/plugin/* routes, which the desktop plugin calls with a
// device credential. Kept apart from the cookie-based account routes.

import { HubError } from "./supabase"
import { bearerToken } from "./studio"
import { sha256Hex, StudioServer } from "./studio-server"
import { pluginBucket } from "./studio"

export type UploadDescriptor = {
  uploadId: string
  ownerId: string
  projectId: string
  parentVersionId: string | null
  versionId: string | null
  expiresAt: string
  files: { id: string; kind: "mix" | "stem"; name: string; file: string; bytes: number }[]
}

/** Hash of the caller's device credential, or a 401. */
export function deviceHash(request: Request): string {
  const token = bearerToken(request.headers.get("authorization"))
  if (!token) throw new HubError(401, "Connect this plugin to Hackstage first.")
  return sha256Hex(token)
}

/** Signs one upload URL per file of a granted, unfinished upload. */
export async function withUploadUrls(server: StudioServer, upload: UploadDescriptor) {
  const files = upload.versionId
    ? upload.files.map(({ id, kind, name, bytes }) => ({ id, kind, name, bytes, uploadUrl: null }))
    : await Promise.all(upload.files.map(async ({ id, kind, name, bytes, file }) => ({
        id, kind, name, bytes, uploadUrl: await server.signUpload(upload.ownerId, file),
      })))
  return {
    uploadId: upload.uploadId,
    projectId: upload.projectId,
    versionId: upload.versionId,
    expiresAt: upload.expiresAt,
    bucket: pluginBucket,
    files,
  }
}

