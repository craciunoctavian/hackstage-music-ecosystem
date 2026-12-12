import { cookies } from "next/headers"
import type { NextRequest } from "next/server"
import { readReviewRequest, type ReviewProjectSummary, type ReviewWorkspace } from "../../../lib/review"
import { configuration, HubError, Supabase } from "../../../lib/supabase"

const maxBodyBytes = 128 * 1024
const reply = (data: unknown, status = 200) =>
  Response.json(data, { status, headers: { "Cache-Control": "private, no-store" } })

async function readBody(request: Request): Promise<unknown> {
  const length = request.headers.get("content-length")
  if (length && /^\d+$/.test(length) && Number(length) > maxBodyBytes) {
    void request.body?.cancel().catch(() => {})
    throw new HubError(413, "The review request is too large.")
  }
  const reader = request.body?.getReader()
  if (!reader) return null
  const chunks: Uint8Array[] = []
  let size = 0
  try {
    // Count bytes while streaming, including when Content-Length is absent or incorrect.
    while (true) {
      const { done, value } = await reader.read()
      if (done) break
      size += value.byteLength
      if (size > maxBodyBytes) {
        void reader.cancel().catch(() => {})
        throw new HubError(413, "The review request is too large.")
      }
      chunks.push(value)
    }
    const bytes = new Uint8Array(size)
    let offset = 0
    for (const chunk of chunks) {
      bytes.set(chunk, offset)
      offset += chunk.byteLength
    }
    return JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes))
  } catch (error) {
    if (error instanceof HubError) throw error
    throw new HubError(422, "Enter valid review details.")
  } finally {
    reader.releaseLock()
  }
}

export async function POST(request: NextRequest) {
  const origin = process.env.HACKSTAGE_ORIGIN || request.nextUrl.origin
  if (request.headers.get("origin") !== origin || request.headers.get("content-type")?.split(";")[0].trim().toLowerCase() !== "application/json")
    return reply({ error: "Invalid request." }, 403)
  try {
    const data = readReviewRequest(await readBody(request))
    if (!data) return reply({ error: "Enter valid review details." }, 422)
    const config = configuration()
    if (!config) return reply({ error: "Review workspaces aren’t configured yet." }, 503)
    const api = new Supabase(config, await cookies(), origin)
    const identity = await api.identity()
    if (!identity || identity.user.id !== data.accountId)
      return reply({ error: "Your session changed. Sign in again." }, 401)
    const { token } = identity
    switch (data.action) {
      case "list": return reply({ projects: await api.reviewRpc<ReviewProjectSummary[]>("hub_review_list", {}, token) })
      case "create": return reply({ projectId: await api.reviewRpc<string>("hub_review_create", { p_title: data.title }, token) })
      case "workspace": return reply(await api.reviewRpc<ReviewWorkspace>("hub_review_workspace", { p_project: data.projectId }, token))
      case "member":
        await api.reviewRpc("hub_review_member", {
          p_project: data.projectId, p_email: data.email ?? null, p_user: data.userId ?? null,
          p_role: data.role ?? null, p_remove: data.remove,
        }, token)
        return reply({ ok: true })
      case "version": return reply({ versionId: await api.reviewRpc<string>("hub_review_version", {
        p_project: data.projectId, p_file: data.file, p_parent: data.parentVersionId,
        p_summary: data.summary, p_request_key: data.requestKey,
      }, token) })
      case "comment": return reply({ commentId: await api.reviewRpc<string>("hub_review_comment", {
        p_version: data.versionId, p_body: data.body, p_at_ms: data.atMs,
        p_end_ms: data.endMs, p_parent: data.parentId,
      }, token) })
      case "resolve":
        await api.reviewRpc("hub_review_resolve", { p_comment: data.commentId, p_resolved: data.resolved }, token)
        return reply({ ok: true })
      case "decide":
        await api.reviewRpc("hub_review_decide", { p_version: data.versionId, p_decision: data.decision, p_revision: data.revision }, token)
        return reply({ ok: true })
      case "split": return reply({ splitId: await api.reviewRpc<string>("hub_review_split", {
        p_project: data.projectId, p_kind: data.kind, p_entries: data.entries, p_previous: data.previousRevisionId,
      }, token) })
      case "sign":
        await api.reviewRpc("hub_review_sign", { p_revision: data.revisionId }, token)
        return reply({ ok: true })
    }
  } catch (error) {
    return error instanceof HubError ? reply({ error: error.message }, error.status)
      : reply({ error: "The review service is unavailable. Try again shortly." }, 503)
  }
}
