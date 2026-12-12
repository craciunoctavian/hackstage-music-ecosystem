import type { Track } from "./music"
import type { ReviewProject, ReviewVersion } from "./review"
import { ReviewError } from "./review-client"
import type { ReviewAsset } from "./studio"

/** Calls /api/studio as the signed-in account (same-origin, JSON). */
export async function studioRequest<T>(accountId: string, action: string, values: object = {}, signal?: AbortSignal): Promise<T> {
  const response = await fetch("/api/studio", {
    method: "POST", cache: "no-store", signal,
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ ...values, accountId, action }),
  })
  const data = await response.json().catch(() => null)
  if (!response.ok) {
    if (response.status === 401 && typeof window !== "undefined") window.dispatchEvent(new Event("hub-session"))
    throw new ReviewError(response.status, typeof data?.error === "string" ? data.error : "That didn’t work. Try again.")
  }
  return data as T
}

/** A stem as a track for the shared, members-only review player. */
export function stemTrack(project: ReviewProject, version: ReviewVersion, asset: ReviewAsset): Track {
  return {
    id: "stem:" + asset.id,
    src: "/api/review/stem/" + asset.id,
    title: project.title + " · v" + version.version_no + " · " + (asset.label || asset.name.replace(/\.wav$/i, "")),
    duration: (asset.duration_ms ?? 0) / 1000,
    credits: [], cover: "/art/6.webp",
    reviewProjectId: project.id, reviewVersionId: version.id,
  }
}
